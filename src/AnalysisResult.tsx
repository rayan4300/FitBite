import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import type { Nutrition, VisionEstimate } from './domain'
import { nutritionKeys, sumIntake, type LoggedComponent } from './intake'
import { arabicNumber } from './numberFormat'

const format = arabicNumber()
const labels = { calories: 'السعرات', protein: 'البروتين', carbs: 'الكربوهيدرات', fat: 'الدهون' }
export type Reviewed = { name: string; components: LoggedComponent[]; manual?: boolean }

export function componentIncomplete({ nutrition, grams }: LoggedComponent) {
  return typeof grams !== 'number' || !Number.isFinite(grams) || grams <= 0 || !nutrition ||
    nutritionKeys.some((key) => !Number.isFinite(nutrition[key]) || nutrition[key] < 0)
}

export function mealTotals(parts: LoggedComponent[]) {
  if (!parts.length || parts.some(componentIncomplete)) return null
  const grams = parts.reduce((sum, part) => sum + part.grams!, 0)
  return grams <= 5000 ? { grams, ...sumIntake(parts.map(({ nutrition }) => nutrition!)) } : null
}

export function initialReview(result: VisionEstimate): Reviewed {
  return { name: result.name, components: result.components }
}

export function componentSource(part: LoggedComponent) {
  if (part.manual) return 'إدخال المستخدم'
  if (part.aiEstimate && part.nutrition) return 'تقدير بالذكاء الاصطناعي'
  if (part.reference && part.nutrition) return 'USDA FoodData Central' + (part.reference.dataset ? ' · ' + part.reference.dataset : '')
  return 'نحتاج إلى توضيح النوع أو التحضير أو الكمية'
}

const show = (value?: number | null) => typeof value === 'number' && Number.isFinite(value) ? format.format(value) : '—'
type ReferenceOption = { label: string; nutrition: Nutrition; reference: NonNullable<LoggedComponent['reference']> }

function Source({ part }: { part: LoggedComponent }) {
  return part.reference && part.nutrition && !part.manual ?
    <a className="text-link" href={'https://fdc.nal.usda.gov/food-details/' + part.reference.fdcId + '/nutrients'}
      target="_blank" rel="noreferrer" title={part.reference.description}>{componentSource(part)}</a> :
    <span>{componentSource(part)}</span>
}

export function AnalysisResult({ value, onChange, disabled, onEditing, token }: {
  value: Reviewed; token?: string; onChange: (value: Reviewed) => void; disabled: boolean; onEditing: (active: boolean) => void
}) {
  const [draft, setDraft] = useState<Reviewed | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [looking, setLooking] = useState(false)
  const [options, setOptions] = useState<ReferenceOption[]>([])
  const dialog = useRef<HTMLDialogElement>(null)
  const modalOpen = Boolean(draft || confirm)
  useLayoutEffect(() => {
    const element = dialog.current
    if (!modalOpen || !element) return
    const top = window.scrollY
    element.showModal()
    return () => {
      element.close()
      window.scrollTo({ top, behavior: 'instant' })
    }
  }, [modalOpen])
  const components = value.components
  const active = draft?.components.find(({ id }) => id === selected)
  function edit(id: string) {
    setDraft(draft ?? value); setSelected(id); setConfirm(null); setError(''); setOptions([]); onEditing(true)
  }
  function close() {
    setLookupAttempt(0); setDraft(null); setSelected(null); setConfirm(null); setError(''); setOptions([]); onEditing(false)
  }
  function update(change: Partial<LoggedComponent>) {
    setDraft((previous) => previous && ({ ...previous, components: previous.components.map((part) =>
      part.id === selected ? { ...part, ...change } : part) }))
  }
  const originalName = value.components.find(({ id }) => id === selected)?.name
  const [lookupAttempt, setLookupAttempt] = useState(0)
  const lookupName = active?.name.trim()
  const lookupGrams = active?.grams
  const preparation = active?.preparation
  const manual = active?.manual
  const hasReference = Boolean(active?.reference)
  useEffect(() => {
    if (!selected || !lookupName || !lookupGrams || !token || manual || (!lookupAttempt && (hasReference || lookupName === originalName)) || (lookupAttempt > 0 && hasReference)) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setLooking(true)
      setError('')
      void (async () => {
        try {
          const response = await fetch('/api/meals/analyze', { method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ lookup: true, name: lookupName, grams: lookupGrams, preparation }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) })
          const result = await response.json()
          if (controller.signal.aborted) return
          if (!response.ok) throw new Error(result.error)
          if (Array.isArray(result.options)) {
            setOptions(result.options)
            if (!result.options.length) setError('لم نجد مرجعًا مطابقًا. حدّد النوع وطريقة الطهي أو أدخل القيم يدويًا.')
          } else {
            setDraft((current) => current && ({ ...current, components: current.components.map((part) =>
              part.id === selected && !part.manual && part.name.trim() === lookupName && part.grams === lookupGrams
                ? { ...part, name: result.label || part.name, nutrition: result.nutrition, reference: result.reference, aiEstimate: undefined }
                : part) }))
          }
        } catch {
          if (!controller.signal.aborted) setError('تعذّر البحث في المرجع الغذائي. حاول مرة أخرى.')
        } finally {
          if (!controller.signal.aborted) setLooking(false)
        }
      })()
    }, lookupAttempt ? 0 : 450)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      setLooking(false)
    }
  }, [selected, lookupName, lookupGrams, token, manual, preparation, hasReference, originalName, lookupAttempt])
  function save(event: FormEvent) {
    event.preventDefault()
    if (!draft) return
    if (!draft.name.trim() || !draft.components.length || draft.components.some(({ name }) => !name.trim())) {
      setError('أدخل اسم الوجبة واترك مكونًا واحدًا على الأقل باسم واضح.'); return
    }
    const isArabic = (name: string) => /\p{Script=Arabic}/u.test(name) && !/\p{Script=Latin}/u.test(name)
    if (!isArabic(draft.name) || draft.components.some(({ name }) => !isArabic(name))) {
      setError('اكتب الاسم بالعربية أو اختر مرجعًا غذائيًا باسم عربي.'); return
    }
    if (draft.components.some(({ nutrition }) => nutrition && nutritionKeys.some((key) => !Number.isFinite(nutrition[key])))) {
      setError('أكمل القيم الأربع لأي مكوّن أدخلت قيمه يدويًا.'); return
    }
    onChange({ ...draft, manual: true }); close()
  }

  const controls = (part: LoggedComponent) => <span className="flex flex-wrap gap-2">
    <button type="button" className="text-link" disabled={disabled || looking} aria-label={'تعديل ' + part.name} onClick={() => edit(part.id)}>تعديل</button>
    <button type="button" className="text-link" disabled={disabled || looking} aria-label={'حذف ' + part.name} onClick={() => {
      setConfirm(part.id)
    }}>حذف</button>
  </span>

  return <div className="grid min-w-0 gap-3">
    <div className="meal-component-cards">{components.map((part) => <article className="card grid min-w-0 gap-2 p-4" key={part.id}>
      <h3 className="wrap-anywhere">{part.name || 'مكوّن جديد'}</h3>
      <p>الكمية {show(part.grams)} غ{part.preparation ? ' · ' + part.preparation : ''}</p>
      {componentIncomplete(part) && <small>بيانات المكوّن غير مكتملة</small>}
      <dl className="grid grid-cols-2 gap-2">{nutritionKeys.map((key) => <div key={key}>
        <dt>{labels[key]}</dt><dd>{show(part.nutrition?.[key])}</dd>
      </div>)}</dl>
      <p>المصدر: <Source part={part} /></p>{controls(part)}
    </article>)}</div>
    <table className="meal-component-table w-full table-fixed text-start">
      <thead><tr>{['المكوّن','الكمية (غ)',...Object.values(labels),'المصدر','الإجراءات'].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
      <tbody>{components.map((part) => <tr key={part.id}>
        <th scope="row">{part.name || 'مكوّن جديد'}{part.preparation && <small className="block">{part.preparation}</small>}{componentIncomplete(part) && <small className="block">بيانات غير مكتملة</small>}</th>
        <td>{show(part.grams)}</td>{nutritionKeys.map((key) => <td key={key}>{show(part.nutrition?.[key])}</td>)}
        <td><Source part={part} /></td><td>{controls(part)}</td>
      </tr>)}</tbody>
    </table>

    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn btn-outline" disabled={disabled || looking} onClick={() => {
        const id = 'manual-' + crypto.getRandomValues(new Uint32Array(2)).join('-')
        setDraft({ ...(draft ?? value), components: [...components, { id, name: '' }] }); setSelected(id); setError(''); setOptions([]); onEditing(true)
      }}>أضف مكوّنًا</button>
      {!draft && <button type="button" className="btn btn-outline" disabled={disabled || looking} onClick={() => {
        setDraft(value); setSelected(null); onEditing(true)
      }}>عدّل اسم الوجبة</button>}
    </div>
    <dialog ref={dialog} className="component-dialog card" aria-label={confirm ? 'تأكيد حذف المكوّن' : 'تعديل نتيجة الوجبة'} onCancel={(event) => {
      event.preventDefault(); close()
    }}>
    {confirm && <div className="notice grid gap-2" role="group" aria-label="تأكيد حذف المكوّن">
      <p>هل تريد حذف «{components.find(({ id }) => id === confirm)?.name || 'المكوّن'}» من نتيجة التحليل؟</p>
      <div className="flex gap-2"><button type="button" className="btn btn-outline" onClick={close}>إلغاء</button>
        <button type="button" className="btn btn-primary" onClick={() => {
          const remaining = components.filter(({ id }) => id !== confirm)
          if (!remaining.length) { setError('اترك مكوّنًا واحدًا على الأقل في الوجبة.'); return }
          onChange({ ...value, manual: true, components: remaining }); close()
        }}>تأكيد الحذف</button></div>
      {error && <p role="alert">{error}</p>}
    </div>}
    {draft && <form className="form-card" onSubmit={save}>
      {active ? <fieldset className="grid min-w-0 w-full gap-3">
        <label>اسم المكوّن<input autoFocus value={active.name} maxLength={80} required onChange={(event) => {
          setOptions([])
          setError(''); setLookupAttempt(0)
          const name = event.target.value
          update({ name, preparation: undefined, ...(active.manual ? {} : { nutrition: undefined, reference: undefined, aiEstimate: undefined }) })
        }} /></label>
        <label>الكمية (غ)<input type="number" min="1" max="5000" value={active.grams ?? ''} onChange={(event) => {
          setOptions([])
          const grams = event.target.valueAsNumber || undefined
          const per100g = active.reference?.per100g ?? active.aiEstimate?.per100g
          const nutrition = !active.manual && per100g && grams ? Object.fromEntries(nutritionKeys.map((key) =>
            [key, Math.round(per100g[key] * grams / 10) / 10])) as Nutrition : active.nutrition
          update({ grams, nutrition, quantitySource: grams === active.grams ? active.quantitySource : 'manual' })
        }} /></label>
        <div className="form-grid">{nutritionKeys.map((key) => <label key={key}>{labels[key]}<input type="number" min="0"
          max={key === 'calories' ? 45000 : 5000} step=".1" value={Number.isFinite(active.nutrition?.[key]) ? active.nutrition?.[key] : ''}
          onChange={(event) => {
            setOptions([])
            update({ manual: true, reference: undefined, aiEstimate: undefined, nutrition: { ...active.nutrition, [key]: event.target.valueAsNumber } as Nutrition })
          }} /></label>)}</div>
        {!active.manual && <details><summary>خيارات متقدمة</summary><button type="button" className="btn btn-outline justify-self-start" disabled={!active.grams || !active.name.trim() || !token} onClick={() => setLookupAttempt((attempt) => attempt + 1)}>{looking ? 'جارٍ البحث…' : 'ابحث في المرجع الغذائي'}</button></details>}
        {options.length > 0 && <div className="grid gap-2" aria-label="خيارات المرجع الغذائي">
          <p>اختر المرجع الأقرب لطعامك، أو أدخل القيم يدويًا.</p>
          {options.map(({ label, nutrition, reference }) => <button key={reference.fdcId} type="button" className="btn btn-outline justify-self-start" onClick={() => {
            update({ name: label.length <= 80 ? label : active.name, nutrition, reference, aiEstimate: undefined, preparation: undefined })
            setOptions([])
          }}>{label}</button>)}
        </div>}
      </fieldset> : <label>اسم الوجبة<input value={draft.name} maxLength={80} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>}
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2"><button className="btn btn-primary" disabled={looking}>اعتماد التعديلات</button>
        <button type="button" className="btn btn-outline" disabled={looking} onClick={close}>إلغاء التعديلات</button></div>
    </form>}
    </dialog>
  </div>
}
