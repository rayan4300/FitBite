const activityFactors = [1.2, 1.375, 1.55, 1.725, 1.9]
const goalFactors = { maintain: 1, lose: 0.9, gain: 1.1 }

export const macroEnergy = {
  protein: { share: 0.25, caloriesPerGram: 4 },
  carbs: { share: 0.45, caloriesPerGram: 4 },
  fat: { share: 0.30, caloriesPerGram: 9 },
}

export class NutritionInputError extends Error {}

function range(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max
}

export function estimateNutrition(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new NutritionInputError('أرسل بيانات الاحتياج الغذائي بصيغة صحيحة.')
  }
  const { age, height, weight, sex, activity, goal } = input
  if (!Number.isInteger(age) || !range(age, 18, 120)) throw new NutritionInputError('أدخل عمرًا صحيحًا بين ١٨ و١٢٠ سنة.')
  if (!range(height, 100, 250)) throw new NutritionInputError('أدخل طولًا بين ١٠٠ و٢٥٠ سم.')
  if (!range(weight, 30, 350)) throw new NutritionInputError('أدخل وزنًا بين ٣٠ و٣٥٠ كغ.')
  if (sex !== 'male' && sex !== 'female') throw new NutritionInputError('اختر الجنس من الخيارات المتاحة.')
  if (!activityFactors.includes(activity)) throw new NutritionInputError('اختر مستوى النشاط من الخيارات المتاحة.')
  if (typeof goal !== 'string' || !Object.hasOwn(goalFactors, goal)) throw new NutritionInputError('اختر هدفًا غذائيًا من الخيارات المتاحة.')

  // Mifflin–St Jeor estimates resting energy expenditure in kcal/day.
  const restingEnergy = 10 * weight + 6.25 * height - 5 * age + (sex === 'male' ? 5 : -161)
  const maintenanceEnergy = restingEnergy * activity
  const calories = Math.round(maintenanceEnergy * goalFactors[goal])

  // Guard against very low estimates from combinations at the input boundaries.
  if (calories < 1000) throw new NutritionInputError('التقدير الناتج منخفض جدًا. راجع المدخلات أو استشر اختصاصي تغذية.')

  return {
    targets: {
      calories,
      ...Object.fromEntries(Object.entries(macroEnergy).map(([name, { share, caloriesPerGram }]) =>
        [name, Math.round(calories * share / caloriesPerGram)])),
    },
    method: {
      equation: 'mifflin-st-jeor',
      restingCalories: Math.round(restingEnergy),
      maintenanceCalories: Math.round(maintenanceEnergy),
      activityFactor: activity,
      goalFactor: goalFactors[goal],
    },
  }
}
