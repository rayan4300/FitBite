import fiberPer100g from './usda-sr-fiber.json' with { type: 'json' }
import { macroEnergy } from './nutrition.mjs'
import { ServiceError } from '../service-error.mjs'

export function checkFoodEnergy(nutrition, fiber = 0) {
  const { calories, protein, carbs, fat } = nutrition
  if (![calories, protein, carbs, fat, fiber].every((value) => Number.isFinite(value) && value >= 0)) return false
  const full = protein * macroEnergy.protein.caloriesPerGram +
    carbs * macroEnergy.carbs.caloriesPerGram + fat * macroEnergy.fat.caloriesPerGram
  // Total carbohydrate often includes fiber. USDA may also use food-specific energy factors.
  const lower = full - Math.min(fiber, carbs) * macroEnergy.carbs.caloriesPerGram
  const tolerance = Math.max(8, full * 0.14)
  return calories >= lower - tolerance && calories <= full + tolerance
}

export function ingredientNutrition(food, grams) {
  const values = food.per100g
  if (!checkFoodEnergy(values, fiberPer100g[food.fdcId] ?? 0)) {
    throw new ServiceError(422, 'تعذّر التحقق من سعرات أحد المكونات. جرّب وصفًا أدق أو مكوّنًا آخر.')
  }
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value * grams / 100]))
}
