import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CalendarDays, Utensils } from 'lucide-react'
import { Link } from 'react-router-dom'
import { mealSlotLabels, type Meal, type MealSlot, type Nutrition } from './domain'

import { arabicNumber } from './numberFormat'
import { nutritionKeys, sumIntake, todaysMeals } from './intake'

type Mode = 'remaining' | 'daily' | 'weekly'
type Summary = { today: string; targets: Nutrition; consumed: Nutrition; remaining: Nutrition; mealCount: number; exceeded: boolean }
type Ingredient = { id: string; fdcId: number; name: string; grams: number }
type PlannedMeal = { slot: MealSlot; name: string; ingredients: Ingredient[]; nutrition: Nutrition }
type PlanDay = { date: string; meals: PlannedMeal[]; totals: Nutrition }
type Plan = { mode: Mode; days: PlanDay[]; totals: Nutrition; notes: string[]; planningTarget?: Nutrition; endedAt?: string; superseded?: boolean; lastEdit?: { date: string; slot: MealSlot } }
type SavedPlan = { revision?: number; signature?: string; expires?: number; id: string | null; created_at: string | null; plan: Plan }

const planLabels = { remaining: 'لبقية اليوم', daily: 'يومية', weekly: 'أسبوعية' }
const metrics = [
  ['calories', 'السعرات', 'سعرة'], ['protein', 'البروتين', 'غ'],
  ['carbs', 'الكربوهيدرات', 'غ'], ['fat', 'الدهون', 'غ'],
] as const
const slots = Object.keys(mealSlotLabels) as MealSlot[]
const number = arabicNumber()
const grams = arabicNumber()
const dayFormat = new Intl.DateTimeFormat('ar-SA', { weekday: 'long', month: 'short', day: 'numeric', calendar: 'gregory', timeZone: 'UTC' })
const historyFormat = new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short', calendar: 'gregory' })
const suggestedHours = { breakfast: '٠٨:٠٠', morningSnack: '١١:٠٠', lunch: '١٤:٠٠', eveningSnack: '١٧:٠٠', dinner: '٢٠:٠٠' }
const dayStorageKey = (id: string) => 'fitbite-plan-day-' + id

const weekday = (date: string) => new Intl.DateTimeFormat('ar-SA', { weekday: 'long', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'))

function formatDay(date: string) {
  return dayFormat.format(new Date(date + 'T00:00:00Z'))
}

class PlanRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

async function request<T>(path: string, token: string, signal: AbortSignal, body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  let response
  try {
    response = await fetch(path, {
      method, headers: { Authorization: 'Bearer ' + token, ...(body && { 'Content-Type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.any([signal, AbortSignal.timeout(body ? 120000 : 23000)]),
    })
  } catch {
    throw new PlanRequestError('تعذّر الاتصال بخدمة الخطط. حاول مرة أخرى.', 503)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const message = typeof data?.error === 'string' ? data.error : 'تعذّر الوصول إلى الخطط الغذائية.'
    const retry = typeof data?.retryAfter === 'string' ? Date.parse(data.retryAfter) : NaN
    throw new PlanRequestError(Number.isFinite(retry) ? message + ' أعد المحاولة بعد ' + historyFormat.format(retry) + '.' : message, response.status)
  }
  return data
}

function describePlan(item: SavedPlan) {
  return 'خطة ' + planLabels[item.plan.mode] + (item.plan.days[0] ? ' · ' + formatDay(item.plan.days[0].date) : '') +
    (item.created_at ? ' · حُفظت ' + historyFormat.format(new Date(item.created_at)) : '')
}

function PlanField({ name, children }: { name: string; children: ReactNode }) {
  return <label className="field"><span>{name}</span>{children}</label>
}

function Nutrients({ data }: { data: Nutrition }) {
  return <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
    {metrics.map(([key, label, unit]) => <div key={key}>
      <dt className="text-sm text-fit-dark/75">{label}</dt>
      <dd className="font-bold">{number.format(data[key])} <span className="text-sm font-medium">{unit}</span></dd>
    </div>)}
  </dl>
}

function DaySummary({ day, summary, comparisonTarget, remainingPlan }: {
  day: PlanDay; summary: Summary | null; comparisonTarget?: Nutrition; remainingPlan: boolean
}) {
  return <section aria-label={'ملخص الخطة ليوم ' + weekday(day.date)} className="card grid gap-4 p-4 sm:p-5">
    <div><h2>ملخص الخطة ليوم {weekday(day.date)}</h2>
      <p>القيم هنا مخططة، والاستهلاك الفعلي من سجل الوجبات.</p>
      {remainingPlan && <p>القيم المخططة تخص بقية اليوم. يُعرض الهدف اليومي الكامل للمقارنة.</p>}
    </div>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
      {metrics.map(([key, label, unit]) => {
        const target = summary?.targets[key] ?? (!remainingPlan ? comparisonTarget?.[key] : undefined)
        const diff = target === undefined ? 0 : Math.round(day.totals[key]) - Math.round(target)
        return <div key={key} className={'min-w-0 rounded-xl p-3 ' + (key === 'calories' ? 'bg-fit-cream' : 'bg-fit-green/10')}>
          <h3 className="text-sm">{label}</h3>
          <div className="mt-1 text-xl font-bold">{number.format(day.totals[key])} <span className="text-sm font-medium">{unit}</span></div>
          <small>مخطط</small>
          {target !== undefined && <div className="mt-2 grid gap-1 text-sm">
            <span>الهدف اليومي {number.format(target)} {unit}</span>
            <span>{diff === 0 ? 'مطابق للهدف' : `الفرق ${number.format(Math.abs(diff))} ${unit} ${diff > 0 ? 'أعلى' : 'أقل'}`}</span>
          </div>}
        </div>
      })}
    </div>
    {summary && day.date === summary.today && <details className="border-t border-fit-dark/10 pt-3">
      <summary className="cursor-pointer font-bold">المتناول فعليًا اليوم</summary>
      <div className="mt-2 grid gap-2">
        <p>{summary.mealCount ? 'هذه القيم من سجل الوجبات المستهلكة.' : 'لا توجد وجبات معتمدة في سجل اليوم.'}</p>
        <Nutrients data={summary.consumed} />
        <Link to="/history" className="text-link justify-self-start">عرض سجل الوجبات</Link>
      </div>
    </details>}
  </section>
}

function AdjustmentNotice({ day, target, lastSlot, remainingPlan }: {
  day: PlanDay; target?: Nutrition; lastSlot?: MealSlot; remainingPlan: boolean
}) {
  if (!target) return null
  const difference = metrics.map(([key, label]) => {
    const gap = day.totals[key] - target[key]
    const limit = key === 'calories' ? Math.max(120, target[key] * .1) : Math.max(8, target[key] * .18)
    return { key, label, gap, severity: Math.abs(gap) / limit }
  }).filter((item) => item.severity >= 1).sort((a, b) => b.severity - a.severity)
  if (!difference.length) return null
  const remaining = day.meals.filter((meal) => lastSlot === undefined || slots.indexOf(meal.slot) > slots.indexOf(lastSlot))
  const names = { calories: 'إجمالي الحصة', protein: 'حصة الطعام الغني بالبروتين', carbs: 'حصة النشويات', fat: 'حصة مصادر الدهون' }
  return <aside className="notice">
    <strong>{remainingPlan ? 'فرق ملحوظ عن هدف بقية اليوم' : 'فرق ملحوظ عن الهدف اليومي'}</strong>
    {remaining.length ? <ul className="mt-2 grid gap-1">{difference.slice(0, 2).map(({ key, gap }, index) => {
      const meal = remaining[index] ?? remaining[0]
      return <li key={key}>في {mealSlotLabels[meal.slot]}، يمكنك {gap > 0 ? 'تقليل' : 'زيادة'} {names[key]} عبر «وجبة من عندي».</li>
    })}</ul> : <p>لا توجد وجبات مخططة بعد هذه الوجبة لتعديلها.</p>}
  </aside>
}

function IngredientList({ meal }: { meal: PlannedMeal }) {
  return <ul className="flex flex-wrap gap-2">
    {meal.ingredients.map((item) => <li className="rounded-lg bg-fit-green/10 px-2 py-1 text-sm" key={item.id}>
      {item.name} · {grams.format(item.grams)} غ
    </li>)}
  </ul>
}

type SwapTicket = { meal: PlannedMeal; expires: number; signature: string }

function MealCard({ meal, date, result, token, onSaved, editable, savingPlan }: {
  meal: PlannedMeal; date: string; result: SavedPlan; token: string; editable: boolean; savingPlan: { current: boolean }; onSaved: (plan: SavedPlan) => void
}) {
  const [open, setOpen] = useState(false)
  const [ingredients, setIngredients] = useState('')
  const [lastRequest, setLastRequest] = useState<string | null>(null)
  const [steps, setSteps] = useState<string[] | null>(null)
  const [preview, setPreview] = useState<SwapTicket | null>(null)
  const [undo, setUndo] = useState<{ version: string | number | undefined; ticket: SwapTicket } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const version = result.signature ?? result.revision

  async function perform<T>(payload: { action: string; ingredients?: string; avoid?: string[]; ticket?: SwapTicket }, apply: (value: T) => void) {
    if (pending.current) return
    const updatesPlan = payload.action === 'apply-swap'
    if (updatesPlan && savingPlan.current) { setError('انتظر اكتمال التبديل الجاري.'); return }
    if (updatesPlan) savingPlan.current = true
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const draft = result.id ? undefined : { plan: result.plan, signature: result.signature, expires: result.expires }
      const value = await request<T>('/api/plans/meal', token, controller.signal, { planId: result.id, draft, date, slot: meal.slot, ...payload })
      if (!controller.signal.aborted) apply(value)
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'تعذّر تجهيز الوجبة. حاول مجددًا.')
    } finally {
      if (updatesPlan) savingPlan.current = false
      if (pending.current === controller) { pending.current = null; setBusy(false) }
    }
  }

  function propose(requested: string) {
    setLastRequest(requested)
    void perform<SwapTicket>({ action: 'swap', ingredients: requested, avoid: preview?.meal.ingredients.map(({ id }) => id) }, setPreview)
  }

  function apply(ticket: SwapTicket, restoring = false) {
    void perform<SavedPlan & { undo: SwapTicket }>({ action: 'apply-swap', ticket }, (saved) => {
      setPreview(null)
      setOpen(false)
      setSteps(null)
      setUndo(restoring ? null : { version: saved.signature ?? saved.revision, ticket: saved.undo })
      onSaved(saved)
    })
  }

  return <article className="card grid min-w-0 content-start gap-3 p-4 sm:p-5">
    <div className="flex items-center gap-3">
      <span className="glyph green"><Utensils size={20} aria-hidden="true" /></span>
      <div className="min-w-0 wrap-anywhere"><small>{mealSlotLabels[meal.slot]} · <bdi>{suggestedHours[meal.slot]}</bdi></small><h3>{meal.name}</h3></div>
    </div>
    <IngredientList meal={meal} />
    <Nutrients data={meal.nutrition} />
    <div className="flex flex-wrap gap-2">
      {editable && <button type="button" className="btn btn-outline" disabled={busy} aria-expanded={open} onClick={() => { setOpen(!open); setError(''); setPreview(null); setLastRequest(null) }}>بدّل الوجبة</button>}
      {editable && undo && undo.version === version && <button type="button" className="btn btn-outline" disabled={busy} onClick={() => apply(undo.ticket, true)}>التراجع عن التبديل</button>}
      {result.id && <>
        <Link className="btn btn-outline" to="/analysis" state={{ name: meal.name, description: meal.ingredients.map(({ name }) => name).join('، ').slice(0, 300) }}>حلّل وجبتي</Link>
        <button type="button" className="btn btn-outline" disabled={busy} aria-expanded={Boolean(steps)} onClick={() => {
          if (steps) setSteps(null)
          else void perform<{ steps: string[] }>({ action: 'preparation' }, (value) => setSteps(value.steps))
        }}>طريقة التحضير</button>
      </>}
    </div>
    {open && <div className="grid gap-2 border-t border-fit-dark/10 pt-3">
      <button type="button" className="btn btn-outline justify-self-start" disabled={busy} onClick={() => propose('')}>تبديل عشوائي</button>
      <PlanField name="مكونات الوجبة البديلة"><textarea value={ingredients} onChange={(event) => setIngredients(event.target.value)} maxLength={300} rows={2} placeholder="مثال: أرز، صدر دجاج" /></PlanField>
      <button type="button" className="btn btn-outline justify-self-start" disabled={busy || !ingredients.trim()} onClick={() => propose(ingredients)}>تبديل حسب المكونات</button>
      {lastRequest !== null && <button type="button" className="btn btn-outline justify-self-start" disabled={busy} onClick={() => propose(lastRequest)}>جرّب بديلًا آخر</button>}
      <button type="button" className="text-link justify-self-start" disabled={busy} onClick={() => { setOpen(false); setPreview(null); setError(''); setLastRequest(null) }}>إلغاء</button>
      {preview && <div className="grid gap-2 rounded-xl bg-fit-cream p-3">
        <strong>معاينة · {preview.meal.name}</strong><IngredientList meal={preview.meal} /><Nutrients data={preview.meal.nutrition} />
        <button type="button" className="btn btn-primary justify-self-start" disabled={busy} onClick={() => apply(preview)}>استخدم البديل</button>
      </div>}
    </div>}
    {busy && <p role="status">جارٍ تجهيز الطلب…</p>}
    {error && <p role="alert" className="notice">{error}</p>}
    {steps && <ol className="grid list-decimal gap-1 ps-6">{steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
  </article>
}

function PlanResult({ result, token, summary, onSaved, today, editable, savingPlan }: {
  result: SavedPlan; token: string; summary: Summary | null; onSaved: (plan: SavedPlan) => void;
  today: string; editable: boolean; savingPlan: { current: boolean }
}) {
  const { id, plan } = result
  const [selected, setSelected] = useState(() => {
    const remembered = id ? sessionStorage.getItem(dayStorageKey(id) + today) : null
    return plan.days.find(({ date }) => date === remembered)?.date ??
      undefined
  })
  if (!plan.days.length) return <div className="notice" role="status">{plan.notes.join(' ')}</div>
  const day = plan.days.find(({ date }) => date === selected) ?? plan.days.find(({ date }) => date === today) ?? plan.days[0]
  const remainingPlan = plan.mode === 'remaining'
  const target = remainingPlan ? plan.planningTarget ?? (day.date === summary?.today ? summary.remaining : undefined)
    : summary?.targets ?? plan.planningTarget
  return <section className="grid gap-4" aria-label="الخطة المعروضة">
    <p>خطة {planLabels[plan.mode]} · {formatDay(plan.days[0].date)}{plan.days.length > 1 && ' إلى ' + formatDay(plan.days.at(-1)!.date)}</p>
    <p>اليوم: {formatDay(today)}</p>
    <div className="card grid gap-2 p-4">
      <div className="flex items-center gap-2"><CalendarDays size={20} aria-hidden="true" /><h2>{plan.days.length > 1 ? 'اختر اليوم' : formatDay(day.date)}</h2></div>
      {plan.days.length > 1 && <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="أيام الخطة الأسبوعية">
        {plan.days.map(({ date }) => <button type="button" className={'btn shrink-0 ' + (day.date === date ? 'btn-primary' : 'btn-outline')}
          key={date} aria-pressed={day.date === date} onClick={() => {
            setSelected(date)
            if (id) sessionStorage.setItem(dayStorageKey(id) + today, date)
          }}>{formatDay(date)}</button>)}
      </div>}
    </div>
    <DaySummary day={day} summary={summary} comparisonTarget={target} remainingPlan={remainingPlan} />
    <AdjustmentNotice day={day} target={target} lastSlot={plan.lastEdit?.date === day.date ? plan.lastEdit.slot : undefined} remainingPlan={remainingPlan} />
    <section className="grid gap-3" aria-label={'وجبات ' + weekday(day.date)}>
      <h2>وجبات {weekday(day.date)}</h2>
      <p>{formatDay(day.date)}</p>
      <p>القيم تقديرية ومقرّبة. تؤثر الألياف في العلاقة بين السعرات والمغذيات.</p>
      <div className="grid gap-3 lg:grid-cols-2">
        {[...day.meals].sort((a, b) => slots.indexOf(a.slot) - slots.indexOf(b.slot)).map((meal) =>
          <MealCard key={day.date + meal.slot} meal={meal} date={day.date} result={result} token={token} onSaved={onSaved} savingPlan={savingPlan} editable={editable && day.date >= today} />)}
      </div>
      {plan.days.length > 1 && <div className="card grid gap-2 p-4">
        <strong>إجمالي الخطة الأسبوعية</strong><Nutrients data={plan.totals} />
      </div>}
    </section>
  </section>
}

export function SmartMealPlans({ token, meals, timezone, today, preferences }: { token: string; meals: Meal[]; timezone: string; today: string; preferences: { preferred?: string; excluded?: string; pantry?: string } }) {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [summaryError, setSummaryError] = useState<PlanRequestError | null>(null)
  const [history, setHistory] = useState<SavedPlan[]>([])
  const [result, setResult] = useState<SavedPlan | null>(null)
  const [historyError, setHistoryError] = useState('')
  const [notice, setNotice] = useState('')
  const [createError, setCreateError] = useState('')
  const [deletion, setDeletion] = useState<SavedPlan | null>(null)
  const [ending, setEnding] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const deletingRequest = useRef(false)
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [reload, setReload] = useState(0)
  const generation = useRef<AbortController | null>(null)
  const dialog = useRef<HTMLDialogElement | null>(null)
  const [tab, setTab] = useState<'current' | 'create' | 'history'>('current')
  const [draft, setDraft] = useState<(SavedPlan & { expires?: number; signature?: string }) | null>(null)
  const [mode, setMode] = useState<Mode>('remaining')
  const [approving, setApproving] = useState(false)
  const approval = useRef(false)
  const savingPlan = useRef(false)

  useEffect(() => () => generation.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    setSummaryError(null)
    setHistoryError('')
    setLoadingHistory(true)
    void request<Summary>('/api/plans/context?timezone=' + encodeURIComponent(timezone), token, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setSummary(data) })
      .catch((error) => { if (!controller.signal.aborted) setSummaryError(error) })
    void request<SavedPlan[]>('/api/plans', token, controller.signal).then((data) => {
      if (controller.signal.aborted) return
      setHistory(data)
      setNextOffset(data.length === 10 ? 10 : null)
    }).catch((error) => { if (!controller.signal.aborted) setHistoryError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setLoadingHistory(false) })
    return () => controller.abort()
  }, [token, reload, timezone, today])

  function showPlan(plan: SavedPlan) {
    setResult(plan)
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (generation.current || savingPlan.current || !summary || summaryError) return
    const fields = new FormData(event.currentTarget)
    const controller = new AbortController()
    generation.current = controller
    setCreating(true)
    setCreateError('')
    try {
      const { summary: fresh, ...plan } = await request<SavedPlan & { summary: Summary; expires?: number; signature?: string }>('/api/plans', token, controller.signal, {
        action: 'preview', mode: fields.get('mode'), timezone, mainMeals: Number(fields.get('mainMeals')),
        snacks: Number(fields.get('snacks')), preferred: fields.get('preferred'), excluded: fields.get('excluded'),
        pantry: fields.get('pantry'), pantryOnly: fields.has('pantryOnly'), startTomorrow: fields.get('start') === 'tomorrow',
      })
      if (controller.signal.aborted) return
      setSummary(fresh)
      setDraft(plan)
    } catch (error) {
      if (!controller.signal.aborted) setCreateError(error instanceof Error ? error.message : 'تعذّر إنشاء الخطة.')
    } finally {
      generation.current = null
      if (!controller.signal.aborted) setCreating(false)
    }
  }

  async function approve() {
    if (!draft?.signature || approval.current || savingPlan.current) return
    approval.current = true
    setApproving(true)
    setCreateError('')
    try {
      const saved = await request<SavedPlan>('/api/plans', token, new AbortController().signal, {
        action: 'approve', plan: draft.plan, signature: draft.signature, expires: draft.expires,
      })
      setHistory((previous) => [saved, ...previous.filter(({ id }) => id !== saved.id)])
      setNextOffset((offset) => offset === null ? null : offset + 1)
      setDraft(null)
      setResult(null)
      setTab('current')
      setNotice('اعتُمدت الخطة.')
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'تعذّر اعتماد الخطة.')
    } finally { approval.current = false; setApproving(false) }
  }

  async function morePlans() {
    if (nextOffset === null || loadingHistory) return
    setLoadingHistory(true)
    try {
      const data = await request<SavedPlan[]>('/api/plans?offset=' + nextOffset, token, new AbortController().signal)
      setHistory((previous) => [...previous, ...data.filter((plan) => !previous.some(({ id }) => id === plan.id))])
      setNextOffset(data.length === 10 ? nextOffset + 10 : null)
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : 'تعذّر تحميل الخطط السابقة.')
    } finally { setLoadingHistory(false) }
  }

  function cancelDelete() {
    dialog.current?.close()
    setDeletion(null)
  }

  async function remove() {
    const id = deletion?.id
    if (!id || deletingRequest.current) return
    deletingRequest.current = true
    setDeleting(true)
    setDeleteError('')
    try {
      if (ending) {
        const saved = await request<SavedPlan>('/api/plans', token, new AbortController().signal, { action: 'end', id })
        setHistory((previous) => previous.map((item) => item.id === id ? saved : item))
        setNotice('انتهت الخطة وحُفظت ضمن الخطط السابقة.')
        cancelDelete()
        return
      }
      const { archived } = await request<{ archived?: string }>('/api/plans?id=' + encodeURIComponent(id), token, new AbortController().signal, undefined, 'DELETE')
      setHistory((previous) => previous.filter((item) => item.id !== id).map((item) =>
        item.id === archived ? { ...item, plan: { ...item.plan, superseded: true } } : item))
      setResult((previous) => previous?.id === id ? null : previous)
      setNextOffset((offset) => offset === null ? null : Math.max(0, offset - 1))
      setNotice('حُذفت الخطة. وُحفظ سجل الوجبات كما هو.')
      cancelDelete()
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'تعذّر حذف الخطة. حاول مجددًا.')
    } finally { deletingRequest.current = false; setDeleting(false) }
  }

  const newest = history[0]
  const active = newest && !newest.plan.endedAt && !newest.plan.superseded && (newest.plan.days.at(-1)?.date ?? '') >= today ? newest : undefined
  const older = history.filter(({ id }) => id !== active?.id)
  const consumed = sumIntake(todaysMeals(meals, timezone, today))
  const liveSummary = summary && { ...summary, consumed, today, mealCount: todaysMeals(meals, timezone, today).length,
    remaining: Object.fromEntries(nutritionKeys.map((key) => [key, Math.max(0, summary.targets[key] - consumed[key])])) as Nutrition }
  const renderPlan = (plan: SavedPlan) => <PlanResult key={(plan.id ?? 'result') + today} result={plan} token={token} summary={liveSummary} today={today} savingPlan={savingPlan} editable={tab === 'current' || (tab === 'create' && !!plan.signature)} onSaved={(saved) => {
      if (!saved.id) { setDraft((previous) => previous?.signature === plan.signature ? saved : previous); return }
      showPlan(saved)
      setHistory((previous) => previous.map((item) => item.id === saved.id ? saved : item))
      setNotice('حُفظ تعديل الوجبة.')
    }} />
  return <>
    <nav aria-label="تبويبات الخطط" className="flex flex-wrap gap-2">{([['current','خطتي الحالية'],['create','إنشاء خطة'],['history','الخطط السابقة']] as const).map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key} className={'btn ' + (tab === key ? 'btn-primary' : 'btn-outline')} onClick={() => setTab(key)}>{label}</button>)}</nav>
    {notice && <p role="status">{notice}</p>}
    {historyError && <p role="alert" className="notice">{historyError} <button type="button" onClick={() => setReload((n) => n + 1)}>أعد المحاولة</button></p>}
    <section hidden={tab !== 'current'} className="grid gap-3" aria-label="الخطة الحالية"><h2>خطتي الحالية</h2>
      {active ? renderPlan(active) : !loadingHistory && !historyError && <p>لا توجد خطة حالية. <button type="button" className="text-link" onClick={() => setTab('create')}>أنشئ خطة</button></p>}
      {active && <button type="button" className="btn btn-outline justify-self-start" onClick={() => {
        setEnding(false); setDeletion(active); setDeleteError(''); setNotice(''); dialog.current?.showModal()
      }}>حذف الخطة</button>}
      {active && <button type="button" className="text-link justify-self-start" onClick={() => {
        setEnding(true); setDeletion(active); setDeleteError(''); setNotice(''); dialog.current?.showModal()
      }}>إنهاء الخطة والاحتفاظ بها</button>}
    </section>
    <section hidden={tab !== 'create'} className="card grid gap-4 p-4 sm:p-5" aria-label="إنشاء خطة">
    {!summary && !summaryError && <p role="status">جارٍ تحميل بيانات الخطة…</p>}
    {summaryError && <div className="notice" role="alert">
      <p>{summaryError.message}</p>{summaryError.status === 409
        ? <Link to="/profile" className="text-link">احسب احتياجك من الملف الشخصي</Link>
        : <button type="button" className="text-link" onClick={() => setReload((value) => value + 1)}>أعد المحاولة</button>}
    </div>}
      <h2>إنشاء خطة</h2>
      <form className="mt-4 grid gap-3" onSubmit={generate}>
        <div className="form-grid">
          <PlanField name="مدة الخطة"><select name="mode" value={mode} onChange={(event) => setMode(event.target.value as Mode)} disabled={creating || approving}>
            <option value="weekly">أسبوع كامل</option><option value="daily">يوم كامل</option><option value="remaining">بقية اليوم</option>
          </select></PlanField>
          {mode === 'weekly' && <PlanField name="بداية الأسبوع"><select name="start"><option value="today">اليوم</option><option value="tomorrow">غدًا</option></select></PlanField>}
          <PlanField name="عدد الوجبات الرئيسية"><select name="mainMeals" defaultValue={3} disabled={creating}>
            <option value="1">وجبة واحدة</option><option value="2">وجبتان</option><option value="3">ثلاث وجبات</option>
          </select></PlanField>
          <PlanField name="عدد السناكات"><select name="snacks" defaultValue={1} disabled={creating}>
            <option value="0">بدون سناكات</option><option value="1">سناك واحد</option><option value="2">سناكان</option>
          </select></PlanField>
          <PlanField name="أطعمة مفضلة (اختياري)"><input name="preferred" defaultValue={preferences.preferred} maxLength={220} disabled={creating} /></PlanField>
          <PlanField name="أطعمة غير مرغوبة"><input name="excluded" defaultValue={preferences.excluded} maxLength={220} /></PlanField>
          <PlanField name="المكونات المتوفرة"><textarea name="pantry" defaultValue={preferences.pantry} maxLength={300} rows={3} placeholder="مثال: أرز، دجاج، بيض، شوفان، عدس" /></PlanField>
          <label className="flex items-center gap-2"><input type="checkbox" name="pantryOnly" /> اعتمد على مكوناتي فقط</label>
        </div>
        <button className="btn btn-primary justify-self-start" disabled={creating || approving || !summary || Boolean(summaryError) || loadingHistory || Boolean(historyError)}>
          {creating ? 'جارٍ إنشاء الخطة…' : draft ? 'اقترح خطة مختلفة' : 'اقترح خطتي الغذائية'}
        </button>
        {createError && <p className="notice" role="alert">{createError}</p>}
      </form>
      {draft && <div className="grid gap-3"><h2>معاينة الاقتراح</h2>{renderPlan(draft)}
        {draft.signature && draft.plan.days.at(-1)!.date >= today && <button type="button" className="btn btn-primary justify-self-start" disabled={creating || approving} onClick={approve}>{approving ? 'جارٍ الاعتماد…' : 'اعتمد الخطة'}</button>}</div>}
    </section>
    <section hidden={tab !== 'history'} className="card grid gap-3 p-4 sm:p-5" aria-label="الخطط السابقة">
      <h2>الخطط السابقة</h2>
        <ul className="grid gap-2">{older.map((item) =>
        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-fit-dark/10 py-2">
          <button type="button" className="text-link text-start" onClick={() => showPlan(item)}>{describePlan(item)}</button>
          <button type="button" className="btn btn-outline" aria-label={'حذف ' + describePlan(item)} onClick={() => {
            setEnding(false); setDeletion(item); setDeleteError(''); setNotice(''); dialog.current?.showModal()
          }}>حذف الخطة</button>

        </li>)}</ul>
      {result?.id && result.id !== active?.id && renderPlan(result)}
      {loadingHistory && <p role="status">جارٍ تحميل الخطط…</p>}
      {!loadingHistory && !historyError && !older.length && <p>لا توجد خطط سابقة.</p>}
      {nextOffset !== null && <button type="button" className="btn btn-outline justify-self-start" onClick={morePlans} disabled={loadingHistory || creating}>عرض المزيد</button>}
    </section>
    <dialog ref={dialog} dir="rtl" aria-labelledby="delete-plan-title" className="card m-auto w-[min(90vw,28rem)] p-5 backdrop:bg-black/40"
      onCancel={(event) => { event.preventDefault(); if (!deleting) cancelDelete() }}>
      <div className="grid gap-3">
        <h2 id="delete-plan-title">{ending ? 'هل تريد إنهاء هذه الخطة؟' : 'هل تريد حذف هذه الخطة؟'}</h2>
        {deletion && <strong>{describePlan(deletion)}</strong>}
        <p>{ending ? 'ستنتقل الخطة إلى الخطط السابقة.' : 'لن يتم حذف الوجبات التي سجلتها بالفعل.'}</p>
        {deleteError && <p role="alert" className="notice">{deleteError}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline" autoFocus disabled={deleting} onClick={cancelDelete}>إلغاء</button>
          <button type="button" className="btn btn-primary" disabled={deleting || !deletion} onClick={remove}>{ending ? deleting ? 'جارٍ الإنهاء…' : 'إنهاء الخطة' : deleting ? 'جارٍ الحذف…' : 'حذف الخطة'}</button>
        </div>
      </div>
    </dialog>
  </>
}

