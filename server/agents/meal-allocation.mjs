import { ServiceError } from '../service-error.mjs'

const metrics = {
  calories: ['السعرات', 'سعرة'],
  protein: ['البروتين', 'غ'],
  carbs: ['الكربوهيدرات', 'غ'],
  fat: ['الدهون', 'غ'],
}
const meals = {
  breakfast: 'الفطور',
  morningSnack: 'السناك الصباحي',
  lunch: 'الغداء',
  eveningSnack: 'السناك المسائي',
  dinner: 'العشاء',
}

export const nutritionMetrics = Object.keys(metrics)

function invalidAllocation() {
  return new ServiceError(422, 'حدّد عدد الوجبات، وتأكد أن نسب التوزيع تساوي مئة بالمئة إذا ذكرتها.')
}

// Largest remainder assigns every whole unit once, including rounding differences.
export function splitTarget(total, weights) {
  const sum = weights.reduce((value, weight) => value + weight, 0)
  const items = weights.map((weight, index) => {
    const units = total * weight
    return { index, whole: Math.floor(units / sum), remainder: units % sum }
  })
  const remaining = total - items.reduce((value, { whole }) => value + whole, 0)
  const ranked = [...items].sort((a, b) => b.remainder - a.remainder || a.index - b.index)
  for (const item of ranked.slice(0, remaining)) item.whole++
  return items.map(({ whole }) => whole)
}

export function mealAllocation(targets, spec) {
  const { count, percentages, slots } = spec ?? {}
  const selected = Array.isArray(spec?.metrics) ? [...new Set(spec.metrics)] : []
  if (!selected.length || !selected.every((key) => nutritionMetrics.includes(key)) ||
      !Number.isInteger(count) || count < 1 || count > 12) throw invalidAllocation()
  if (slots != null && (!Array.isArray(slots) || slots.length !== count ||
      !slots.every((slot) => Object.hasOwn(meals, slot)) || new Set(slots).size !== count)) throw invalidAllocation()

  let weights = Array(count).fill(1)
  if (percentages != null) {
    if (!Array.isArray(percentages) || percentages.length !== count ||
        !percentages.every((value) => Number.isFinite(value) && value > 0 && value <= 100)) throw invalidAllocation()
    weights = percentages.map((value) => Math.round(value * 100))
    if (weights.some((value) => !value) || weights.reduce((sum, value) => sum + value, 0) !== 10000) throw invalidAllocation()
  }

  const columns = selected.map((key) => splitTarget(targets[key], weights))
  const names = slots?.map((slot) => meals[slot]) ?? (count === 3 ? ['الفطور', 'الغداء', 'العشاء']
    : Array.from({ length: count }, (_, index) => 'الوجبة ' + (index + 1)))
  const rows = names.map((meal, index) => ({
    meal, amounts: Object.fromEntries(selected.map((key, column) => [key, columns[column][index]])),
  }))
  const totals = Object.fromEntries(selected.map((key) => [key, targets[key]]))
  return { rows, totals }
}

export function formatAllocation({ rows, totals }) {
  const keys = Object.keys(totals)
  const format = (amounts) => keys.map((key) => {
    const [label, unit] = metrics[key]
    return (keys.length > 1 ? label + ' ' : '') + amounts[key] + ' ' + unit
  }).join(' · ')
  return [...rows.map(({ meal, amounts }) => '• ' + meal + ': ' + format(amounts)), 'المجموع: ' + format(totals)].join('\n')
}

export function explainTargetSources(summary, requested, macroEnergy) {
  const selected = [...new Set(Array.isArray(requested) ? requested : [])].filter((key) => nutritionMetrics.includes(key))
  if (selected.includes('calories')) {
    return 'تقدّر معادلة Mifflin–St Jeor الحرق في الراحة، ثم يعدّل FitBite هذا التقدير حسب نشاطك وهدفك. تُحسب أهداف المغذيات بعد ذلك من حصصها من السعرات اليومية.'
  }
  if (!selected.length) return ''
  if (selected.length > 1) {
    return 'يحسب FitBite البروتين والكربوهيدرات والدهون من حصصها من السعرات اليومية، ثم يحوّلها إلى غرامات. تقدّر معادلة Mifflin–St Jeor الحرق في الراحة.'
  }
  const key = selected[0]
  const { share, caloriesPerGram } = macroEnergy[key]
  return 'هدف ' + metrics[key][0] + ' المحفوظ ' + summary.targets[key] + ' غ. يخصص FitBite له ' +
    Math.round(share * 100) + '٪ من السعرات اليومية ويحوّلها إلى غرامات على أساس ' + caloriesPerGram + ' سعرات لكل غرام.'
}
