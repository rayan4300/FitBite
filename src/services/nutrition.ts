import type { Nutrition, Profile } from '../domain'

export async function fetchNutritionTargets(profile: Profile): Promise<Nutrition> {
  const { age, height, weight, sex, activity, goal } = profile
  const response = await fetch('/api/nutrition/estimate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ age, height, weight, sex, activity, goal }),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    if (response.status === 422) {
      const result = await response.json()
      if (typeof result.error === 'string') throw new Error(result.error)
    }
    throw new Error('خدمة حساب الاحتياج غير متاحة الآن. حاول مرة أخرى.')
  }
  const { targets } = await response.json()
  if (!targets || !['calories', 'protein', 'carbs', 'fat'].every((key) => Number.isFinite(targets[key]))) {
    throw new Error('تعذّر قراءة نتيجة حساب الاحتياج. حاول مرة أخرى.')
  }
  return targets
}
