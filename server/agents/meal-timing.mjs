const morningFoods = new Set(['egg', 'oats', 'fava', 'cottageCheese', 'yogurt', 'bread', 'cornFlakes', 'milk', 'wholeMilk', 'skimMilk'])
const lunchFoods = new Set(['chicken', 'rice', 'salmon', 'pasta', 'beef'])
const slotWords = { breakfast: /فطور|فطار|إفطار|افطار|breakfast/iu, morningSnack: /سناك|خفيفة|snack/iu, eveningSnack: /سناك|خفيفة|snack/iu }

export const mealTimingGuidance = [
  'Respect the provided meal slot. For breakfast prefer eggs, oats, fava beans, cheese, yogurt, cereal or toast. A chicken and rice plate is usually lunch.',
  'For lunch prefer examples such as rice with chicken, fish, beef, pasta, or plant protein. Dinner may vary with preferences. Snacks should be small, such as fruit, yogurt or nuts where permitted.',
  'These are preferences, not prohibitions. When the user explicitly asks for a particular food at a certain meal time, honor it unless excluded or unsafe. When using a confirmed pantry, use the available foods even if the combination is unconventional.',
  'Avoid repeating the same main dish across days. Vary proteins, sides, colors and preparation where possible while respecting exclusions.',
].join(' ')

function explicitForSlot(slot, preferred, ingredients) {
  if (!slotWords[slot]?.test(preferred)) return false
  const text = preferred.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
  return ingredients.some(({ id, name }) => text.includes(id.toLowerCase()) ||
    name.normalize('NFKD').replace(/\p{M}/gu, '').split(/\s+/u).some((word) => word.length > 2 && text.includes(word)))
}

export function mealTimingPenalty(meal, preferred = '') {
  const { slot, ingredients } = meal
  if (!(slot in slotWords) || explicitForSlot(slot, preferred, ingredients)) return 0
  const total = ingredients.reduce((sum, item) => sum + item.grams, 0)
  const lunchWeight = ingredients.filter(({ id }) => lunchFoods.has(id)).reduce((sum, item) => sum + item.grams, 0)
  const breakfastLike = ingredients.some(({ id, grams }) => morningFoods.has(id) && grams >= 25)
  if (slot === 'breakfast') return lunchWeight > total * 0.52 && !breakfastLike ? 3 : 0
  return lunchWeight > total * 0.55 && total > 175 ? 1 : 0
}

export function planTimingPenalty(plan, preferred = '') {
  const occurrences = new Map()
  let penalty = 0
  for (const day of plan.days) {
    for (const meal of day.meals) {
      penalty += mealTimingPenalty(meal, preferred)
      if (meal.slot === 'morningSnack' || meal.slot === 'eveningSnack') continue
      const signature = meal.slot + ':' + meal.ingredients.filter((ingredient) => ingredient.grams >= 20)
        .map((ingredient) => ingredient.id).sort().join(',')
      const count = (occurrences.get(signature) ?? 0) + 1
      occurrences.set(signature, count)
      if (count > 2) penalty++
    }
  }
  return penalty
}
