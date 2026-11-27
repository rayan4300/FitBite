import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Meal, Nutrition } from './domain'
import { localDay, sumIntake, mealTypes, nutritionGap, nutritionKeys, type LoggedComponent } from './intake'

import { arabicNumber } from './numberFormat'
const number = arabicNumber()
const labels = { calories: 'السعرات', protein: 'البروتين', carbs: 'الكربوهيدرات', fat: 'الدهون' }
const unit = (key: string) => key === 'calories' ? 'سعرة' : 'غ'

export function NutritionValues({ data }: { data: Nutrition }) {
  return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {nutritionKeys.map((key) => <div key={key}><dt className="text-sm">{labels[key]}</dt>
      <dd className="font-bold">{number.format(data[key])} {unit(key)}</dd></div>)}
  </dl>
}

export function DailyProgress({ target, consumed }: { target: Nutrition; consumed: Nutrition }) {
  return <div className="metrics">
    {nutritionKeys.map((key) => {
      const gap = nutritionGap(target[key], consumed[key])
      return <article className="card metric" key={key}>
        <h2 className="text-xl">{labels[key]}</h2>
        <progress className="w-full accent-fit-green" aria-label={labels[key] + ' المستهلكة'} max={Math.max(1, target[key])} value={Math.min(target[key], consumed[key])} />
        <dl className="grid w-full gap-2 text-sm">
          {([['الهدف اليومي', target[key]], ['المستهلك حتى الآن', consumed[key]],
            [gap < 0 ? 'التجاوز' : 'المتبقي', Math.abs(gap)]] as const).map(([label, value]) =>
            <div key={label} className="flex flex-wrap justify-between gap-x-2"><dt>{label}</dt><dd className="font-bold">{number.format(value)} {unit(key)}</dd></div>)}
        </dl>
      </article>
    })}
  </div>
}

type Details = { components: LoggedComponent[]; photo: string | null; analysis?: unknown }

export function MealLog({ meals, loadDetails, remove, timezone = 'Asia/Riyadh', today }: {
  meals: Meal[]; timezone?: string; today?: string; loadDetails?: (id: string) => Promise<Details>; remove?: (id: string) => Promise<void>
}) {
  const [selection, setSelection] = useState<{ meal: Meal; deleting: boolean } | null>(null)
  const [detail, setDetail] = useState<Details | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const selectedId = selection && !selection.deleting ? selection.meal.id : null
  useEffect(() => {
    if (!selectedId || !loadDetails) return
    let active = true
    setLoading(true)
    void loadDetails(selectedId).then((data) => { if (active) setDetail(data) })
      .catch(() => { if (active) setError('تعذّر تحميل تفاصيل الوجبة.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [selectedId, loadDetails])

  function open(meal: Meal, deleting: boolean) {
    setError(''); setDetail(null); setLoading(false); setSelection({ meal, deleting })
    dialog.current?.showModal()
  }
  function close() { dialog.current?.close(); setSelection(null) }
  async function confirm() {
    if (!selection?.deleting || !remove || busy) return
    setBusy(true)
    setError('')
    try { await remove(selection.meal.id); close(); setNotice('تم حذف الوجبة.') }
    catch { setError('تعذّر حذف الوجبة. حاول مرة أخرى.') }
    finally { setBusy(false) }
  }

  const date = new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', timeStyle: 'short', calendar: 'gregory', timeZone: timezone })
  const dayFormat = new Intl.DateTimeFormat('ar-SA', { dateStyle: 'full', calendar: 'gregory', timeZone: 'UTC' })
  const groups = new Map<string, Meal[]>()
  for (const meal of meals) {
    if (meal.source !== 'verified') continue
    const day = today ? localDay(new Date(meal.date), timezone) : ''
    groups.set(day, [...(groups.get(day) ?? []), meal])
  }
  const renderMeals = (items: Meal[]) => items.map((meal) => <article key={meal.id} className="grid gap-2 border-b border-fit-dark/10 py-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" className="text-link text-start" onClick={() => open(meal, false)}>{meal.name}</button>
      {remove && <button type="button" className="btn btn-outline" aria-label={'حذف ' + meal.name} onClick={() => open(meal, true)}>حذف</button>}
    </div>
    <p>{meal.type ? mealTypes[meal.type] : 'نوع غير محدد'} · {date.format(new Date(meal.date))}</p>
    {today ? <p>{number.format(meal.calories)} سعرة</p> : <NutritionValues data={meal} />}
  </article>)

  return <>
    {notice && <p role="status">{notice}</p>}
    {!groups.size && <div className="card empty"><p>لم تُسجَّل وجبات بعد.</p><Link className="text-link" to="/analysis">أضف وجبة</Link></div>}
    {[...groups].sort(([a], [b]) => b.localeCompare(a)).map(([day, items]) => day ?
      <details key={today + day} open={day === today} className="card p-4">
        <summary className="cursor-pointer font-bold">
          {dayFormat.format(new Date(day + 'T12:00:00Z'))} · {number.format(items.length)} وجبة
          <div className="mt-2"><NutritionValues data={sumIntake(items)} /></div>
        </summary>
        {renderMeals(items)}
      </details> : <div key="meals" className="card grid gap-2 p-4">{renderMeals(items)}</div>)}
    <dialog ref={dialog} className="card m-auto max-h-[85vh] w-[min(92vw,38rem)] overflow-auto p-5 backdrop:bg-black/50"
      aria-labelledby="meal-log-dialog" onCancel={(event) => { event.preventDefault(); if (!busy) close() }}>
      {selection && <div className="grid gap-3">
        <h2 id="meal-log-dialog">{selection.deleting ? 'حذف الوجبة؟' : selection.meal.name}</h2>
        {selection.deleting ? <p>ستُحذف «{selection.meal.name}» من سجل الوجبات.</p> : <>
          <p>{selection.meal.type ? mealTypes[selection.meal.type] : 'نوع غير محدد'} · {date.format(new Date(selection.meal.date))} · {number.format(selection.meal.grams)} غ</p>
          <NutritionValues data={selection.meal} />
          {loading && <p role="status">جارٍ تحميل التفاصيل…</p>}
          {detail?.photo && <img src={detail.photo} alt="الصورة الأصلية للوجبة" className="max-h-72 w-full rounded-xl object-contain" />}
          {detail?.analysis != null && <p>التحليل تقديري. تُعرض القيم التي اعتمدتها عند الحفظ.</p>}
          {detail?.analysis == null && detail?.components.length ? <p>القيم محفوظة من الوجبة المخططة وقت تأكيد الأكل.</p> : null}
          {detail?.components.length ? <section className="grid gap-2"><h3>المكونات</h3><ul className="grid gap-2">
            {detail.components.map((item, index) => <li className="border-t border-fit-dark/10 pt-2" key={item.id + index}>
              <strong>{item.name}{item.grams !== undefined && ' · ' + number.format(item.grams) + ' غ'}</strong>
              {item.aiEstimate && <p>تحليلي الشخصي — تقدير بالذكاء الاصطناعي</p>}
              {item.nutrition ? <NutritionValues data={item.nutrition} /> : <p>القيم الفردية غير متوفرة.</p>}
            </li>)}
          </ul></section> : null}
        </>}
        {error && <p role="alert" className="notice">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline" disabled={busy} onClick={close}>{selection.deleting ? 'إلغاء' : 'إغلاق'}</button>
          {selection.deleting && <button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{busy ? 'جارٍ الحذف…' : 'تأكيد الحذف'}</button>}
        </div>
      </div>}
    </dialog>
  </>
}

