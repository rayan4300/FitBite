import { useState, type FormEvent } from 'react'
import type { Nutrition, VisionEstimate } from './domain'
import { nutritionKeys, sumIntake, type LoggedComponent } from './intake'
import { arabicNumber } from './numberFormat'

const format = arabicNumber()
const labels = { calories: 'السعرات', protein: 'البروتين', carbs: 'الكربوهيدرات', fat: 'الدهون' }
type Part = LoggedComponent & { manual?: boolean }
export type Reviewed = Nutrition & { name: string; grams: number; components: Part[]; manual?: boolean; manualTotal?: boolean }

export function initialReview(result: VisionEstimate): Reviewed {
  return { ...result, components: result.components?.length ? result.components :
    result.foods.map((name, index) => ({ id: 'detected-' + index, name })) }
}

function componentTotals(parts: Part[]) {
  return parts.length > 0 && parts.every(({ nutrition, grams }) => nutrition && grams && nutritionKeys.every((key) => Number.isFinite(nutrition[key]))) ?
    { ...sumIntake(parts.map(({ nutrition }) => nutrition!)), grams: parts.reduce((sum, part) => sum + part.grams!, 0) } : null
}

export function AnalysisResult({ value, onChange, disabled }: {
  value: Reviewed; onChange: (value: Reviewed) => void; disabled: boolean
}) {
  const [draft, setDraft] = useState<Reviewed | null>(null)
  const [error, setError] = useState('')
  function updatePart(id: string, change: Partial<Part>) {
    if (!draft) return
    const components = draft.components.map((part) => part.id === id ? { ...part, ...change } : part)
    setDraft({ ...draft, components })
  }
  function save(event: FormEvent) {
    event.preventDefault()
    if (!draft) return
    if (!draft.name.trim() || draft.components.some(({ name }) => !name.trim())) {
      setError('أدخل اسم الوجبة وأسماء المكونات.'); return
    }
    if (draft.components.some(({ nutrition }) => nutrition && nutritionKeys.some((key) => !Number.isFinite(nutrition[key])))) {
      setError('أكمل القيم الأربع للمكوّن الذي عدّلته.'); return
    }
    const calculated = componentTotals(draft.components)
    if (!calculated && !draft.manualTotal) {
      setError('أكمل قيم المكونات أو اعتمد إجماليًا يدويًا إذا بقيت بيانات غير متوفرة.'); return
    }
    const amended = draft.manualTotal ? draft : { ...draft, ...calculated }
    if (amended.grams <= 0 || amended.grams > 5000) { setError('يجب أن تكون كمية الوجبة بين ١ و٥٠٠٠ غ.'); return }
    onChange({ ...amended, manual: true })
    setDraft(null)
  }
  const total = componentTotals(value.components)
  return <>
    <div className="overflow-x-auto rounded-xl border border-fit-dark/10" tabIndex={0} aria-label="جدول مكونات الوجبة">
      <table className="w-full min-w-[32rem] text-start">
        <thead><tr>{['المكون', 'الكمية (غ)', ...Object.values(labels)].map((label) => <th key={label} scope="col" className="p-2 text-start">{label}</th>)}</tr></thead>
        <tbody>{value.components.map((part) => <tr key={part.id} className="border-t border-fit-dark/10">
          <th scope="row" className="p-2 text-start">{part.name}{part.manual && <small> · معدّل</small>}</th>
          <td className="p-2">{part.grams === undefined ? '—' : format.format(part.grams)}</td>
          {nutritionKeys.map((key) => <td key={key} className="p-2">{part.nutrition ? format.format(part.nutrition[key]) : '—'}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {value.manualTotal && <p className="notice">الإجمالي معتمد يدويًا{total && nutritionKeys.some((key) => Math.abs(total[key] - value[key]) > 0.05) ? ' ويختلف عن مجموع قيم المكونات.' : '.'}</p>}
    {!value.manualTotal && total && nutritionKeys.some((key) => Math.abs(total[key] - value[key]) > 0.15) && <p className="notice">الإجمالي التقديري يختلف عن مجموع المكونات. يمكنك مراجعته قبل التسجيل.</p>}
    {!value.manualTotal && !total && <p>بعض قيم المكونات غير متوفرة. الإجمالي تقديري.</p>}
    {!draft && <button className="btn btn-outline justify-self-start" type="button" disabled={disabled} onClick={() => { setDraft(value); setError('') }}>تعديل نتيجة التحليل</button>}
    {draft && <form className="card form-card" onSubmit={save}>
      <label>اسم الوجبة<input value={draft.name} maxLength={80} required onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
      {draft.components.map((part, index) => {
        const original = value.components.find(({ id }) => id === part.id)
        return <fieldset className="grid w-full gap-2 border-b border-fit-dark/10 pb-3" key={part.id}>
          <legend>المكون {format.format(index + 1)}</legend>
          <div className="form-grid">
            <label>المكون<input value={part.name} maxLength={80} required onChange={(event) => updatePart(part.id, { name: event.target.value, nutrition: part.manual ? part.nutrition : undefined })} /></label>
            <label>الكمية (غ)<input type="number" min="1" max="5000" value={part.grams ?? ''} onChange={(event) => {
              const grams = event.target.valueAsNumber || undefined
              const basis = original?.name === part.name && original?.grams && original.nutrition ? original : null
              const nutrition = !part.manual && basis && grams && basis.nutrition ? Object.fromEntries(nutritionKeys.map((key) =>
                [key, Math.round(basis.nutrition![key] * grams / basis.grams! * 10) / 10])) as Nutrition : part.nutrition
              updatePart(part.id, { grams, nutrition })
            }} /></label>
            {nutritionKeys.map((key) => <label key={key}>{labels[key]}<input type="number" min="0" max={key === 'calories' ? 45000 : 5000} step=".1" value={part.nutrition?.[key] ?? ''} onChange={(event) => {
              const nutrients = { ...part.nutrition, [key]: event.target.valueAsNumber }
              updatePart(part.id, { manual: true, nutrition: nutrients as Nutrition })
            }} /></label>)}
          </div>
          <button className="btn btn-outline justify-self-start" type="button" onClick={() => setDraft({ ...draft, components: draft.components.filter(({ id }) => id !== part.id) })}>احذف المكون</button>
        </fieldset>
      })}
      <button className="btn btn-outline" type="button" onClick={() => setDraft({ ...draft, components: [...draft.components, { id: 'manual-' + crypto.getRandomValues(new Uint32Array(2)).join('-'), name: '', manual: true }] })}>أضف مكونًا</button>
      <label className="flex gap-2"><input className="w-auto" type="checkbox" checked={!!draft.manualTotal} onChange={(event) => setDraft({ ...draft, manualTotal: event.target.checked })} /> تعديل الإجمالي يدويًا</label>
      {draft.manualTotal && <div className="form-grid">{(['grams', ...nutritionKeys] as const).map((key) =>
        <label key={key}>{key === 'grams' ? 'الكمية الإجمالية (غ)' : labels[key]}<input type="number" required min={key === 'grams' ? 1 : 0}
          max={key === 'calories' ? 45000 : 5000} step={key === 'grams' ? 1 : .1} value={Number.isNaN(draft[key]) ? '' : draft[key]}
          onChange={(event) => setDraft({ ...draft, [key]: event.target.valueAsNumber })} /></label>)}</div>}
      {error && <p className="notice" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2"><button className="btn btn-primary">حفظ التعديلات</button>
        <button className="btn btn-outline" type="button" onClick={() => setDraft(null)}>إلغاء</button></div>
    </form>}
  </>
}
