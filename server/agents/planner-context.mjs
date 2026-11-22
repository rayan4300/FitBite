import { nutritionSummary } from './nutrition-analyst.mjs'
import { nutritionMetrics } from './meal-allocation.mjs'
import { ServiceError } from '../service-error.mjs'

export function plannerTimezone(value) {
  try {
    if (typeof value !== 'string' || !value || value.length > 80) throw new Error()
    return new Intl.DateTimeFormat('en-CA', { timeZone: value, year: 'numeric', month: '2-digit', day: '2-digit' })
  } catch {
    throw new ServiceError(422, 'تعذّر تحديد منطقتك الزمنية. أعد تحميل الصفحة وحاول مجددًا.')
  }
}

export function localDay(formatter, date) {
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]))
  return [parts.year, parts.month, parts.day].join('-')
}

export function sumNutrition(items) {
  return Object.fromEntries(nutritionMetrics.map((key) => [key, items.reduce((sum, item) => sum + item[key], 0)]))
}

export function plannerContext(profile, meals, timezone, now = new Date()) {
  const nutrition = nutritionSummary(profile)
  const formatter = plannerTimezone(timezone)
  const today = localDay(formatter, now)
  const loggedMeals = meals.filter((meal) => {
    const date = new Date(meal.eaten_at)
    return meal.source === 'verified' && Number.isFinite(date.getTime()) && date <= now &&
      localDay(formatter, date) === today && nutritionMetrics.every((key) => Number.isFinite(meal[key]) && meal[key] >= 0)
  })
  const consumed = sumNutrition(loggedMeals)
  const remaining = Object.fromEntries(nutritionMetrics.map((key) => [key, Math.max(0, nutrition.targets[key] - consumed[key])]))
  return {
    ...nutrition, today, localHour: Number(new Intl.DateTimeFormat('en', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(now)), consumed, remaining, mealCount: loggedMeals.length,
    exceeded: consumed.calories >= nutrition.targets.calories,
    loggedMeals: loggedMeals.slice(0, 30).map(({ name, eaten_at, calories, protein, carbs, fat }) =>
      ({ name, eaten_at, calories, protein, carbs, fat })),
  }
}
