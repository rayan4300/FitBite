// Per-kg national retail averages for comparable raw items, December 2025.
const sarPerKg = { tomato: 5.3, cucumber: 5.8, carrot: 6, apple: 9.2, orange: 7.4 }
const source = {
  label: 'الهيئة العامة للإحصاء، ديسمبر 2025',
  url: 'https://www.stats.gov.sa/documents/20117/2435267/Average%2BPrices%2Bof%2BGoods%2Band%2BServices%2BDecember%2B2025%2BAR_EN.pdf/20c9b563-1978-2996-61c4-3ae749093c18?t=1768453955663',
}

export function shoppingList(plan) {
  const grouped = new Map()
  for (const day of plan.days ?? []) {
    for (const meal of day.meals ?? []) {
      for (const { id, name, grams } of meal.ingredients ?? []) {
        if (!Number.isFinite(grams) || grams < 1) continue
        const existing = grouped.get(id)
        grouped.set(id, { id, name, grams: grams + (existing?.grams ?? 0) })
      }
    }
  }
  let cents = 0
  let unpricedCount = 0
  const items = [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name, 'ar')).map((item) => {
    const price = Object.hasOwn(sarPerKg, item.id) ? Math.round(sarPerKg[item.id] * item.grams / 10) : null
    if (price === null) unpricedCount++
    else cents += price
    return { ...item, estimatedSar: price === null ? null : price / 100 }
  })
  return { items, estimatedSar: unpricedCount === items.length ? null : cents / 100, unpricedCount, source }
}
