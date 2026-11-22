import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { allowedFoods, compileMeal, replacePlannedMeal } from './agents/meal-planner.mjs'
import { createMealEditor, pantryFoods, previewMeal } from './agents/planner-meal-edit.mjs'
import { shoppingList } from './agents/shopping-list.mjs'
import { createPlannerHandlers } from './planner-route.mjs'

const profile = { goal: 'maintain', allergies: 'حليب', preferences: '' }
const restrictions = { preferred: 'الأرز', excluded: 'الموز' }
const catalog = allowedFoods(profile, restrictions)
const original = compileMeal(['دجاج وطماطم', [['chicken', 150], ['tomato', 100]]], 'lunch', catalog)
const other = compileMeal(['تفاح وطماطم', [['apple', 100], ['tomato', 100]]], 'breakfast', catalog)
const plan = replacePlannedMeal({ mode: 'weekly', constraints: restrictions, notes: [],
  days: Array.from({ length: 7 }, (_, index) => ({ date: '2026-11-' + (20 + index), meals: [other], totals: other.nutrition })),
}, '', '', original)
plan.days[0] = { ...plan.days[0], meals: [other, original] }
const start = replacePlannedMeal(plan, '2026-11-20', 'lunch', original)
const reply = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })

test('aggregates equal ingredients and omits missing prices from the SAR subtotal', () => {
  const shopping = shoppingList(start)
  assert.deepEqual(shopping.items.find(({ id }) => id === 'tomato'), { id: 'tomato', name: 'طماطم', grams: 800, estimatedSar: 4.24 })
  assert.equal(shopping.items.find(({ id }) => id === 'chicken').estimatedSar, null)
  assert.equal(shopping.estimatedSar, 10.68)
  assert.equal(shopping.unpricedCount, 1)
})

test('alternative and pantry use the agent and keep proposed ingredients separate until approval', async () => {
  let alternativeAttempts = 0
  const editor = createMealEditor({ key: 'fixture', fetcher: async (_url, { body }) => {
    const input = JSON.parse(JSON.parse(body).messages[1].content)
    if (input.allergies) return reply({ blockedIds: [], needClarification: false })
    assert.equal(input.target.calories, original.nutrition.calories)
    assert.ok(!input.catalog.some(([id]) => id === 'milk' || id === 'banana'))
    if (input.pantry) {
      assert.deepEqual(input.pantry, ['chicken', 'rice', 'tomato'])
      return reply({ meal: ['دجاج وأرز مع خيار', [['chicken', 90], ['rice', 80], ['tomato', 95], ['cucumber', 100]]] })
    }
    if (++alternativeAttempts === 1) return reply({ meal: ['عدس بالأرز', [['foodId', 180]]] })
    return reply({ meal: ['عدس بالأرز', [['lentils', 180], ['rice', 70]]] })
  } })
  const alternative = await editor.propose(profile, restrictions, original)
  assert.equal(alternativeAttempts, 2)
  assert.notDeepEqual(alternative.meal.ingredients, original.ingredients)
  assert.ok(Math.abs(alternative.meal.nutrition.calories - original.nutrition.calories) < 30)
  const pantry = await editor.propose(profile, restrictions, original, 'دجاج، أرز، طماطم')
  assert.deepEqual(pantry.extras.map(({ id }) => id), ['cucumber'])
  assert.deepEqual(start.days[0].meals[1], original)
  assert.throws(() => pantryFoods('حليب', catalog), { status: 422 })
  assert.throws(() => pantryFoods('مكوّن مجهول', catalog), { status: 422 })
  assert.throws(() => previewMeal(original, original, catalog, null, 'alternative'), { status: 422 })
})

test('manual edits recompute nutrients and the shopping list without changing other meals', () => {
  const { meal } = previewMeal({ name: 'دجاج وأرز', ingredients: [{ id: 'chicken', grams: 180 }, { id: 'rice', grams: 100 }] },
    original, catalog, null, 'manual')
  assert.equal(meal.nutrition.calories, 427)
  const updated = replacePlannedMeal(start, '2026-11-20', 'lunch', meal)
  assert.deepEqual(updated.days.slice(1), start.days.slice(1))
  assert.deepEqual(updated.days[0].meals[0], other)
  assert.equal(updated.totals.calories, Math.round((start.totals.calories - original.nutrition.calories + meal.nutrition.calories) * 10) / 10)
  assert.equal(shoppingList(updated).items.find(({ id }) => id === 'tomato').grams, 700)
  assert.equal(shoppingList(updated).estimatedSar, 10.15)
})

test('save requires extras consent, scopes by owner and prevents stale plan updates', async () => {
  const planId = '00000000-0000-4000-8000-000000000001'
  let row = { id: planId, revision: 0, plan: start }
  let writes = 0
  const app = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    assert.equal(url.pathname, '/rest/v1/meal_plans')
    assert.equal(req.headers.authorization, 'Bearer own-token')
    assert.equal(url.searchParams.get('user_id'), 'eq.owner-one')
    assert.equal(url.searchParams.get('id'), 'eq.' + planId)
    if (req.method === 'PATCH') {
      assert.equal(url.searchParams.get('revision'), 'eq.' + row.revision)
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      row = { ...row, ...JSON.parse(Buffer.concat(chunks).toString()) }
      writes++
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([row]))
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  try {
    const config = { url: 'http://127.0.0.1:' + app.address().port, publishableKey: 'fixture' }
    const handler = createPlannerHandlers({ verifySession: async () => 'owner-one', loadProfile: async () => profile,
      editor: { options: async () => catalog } })
    const input = { action: 'save', date: '2026-11-20', slot: 'lunch', planId, revision: 0, origin: 'pantry', pantry: 'دجاج',
      meal: { name: 'دجاج وأرز', ingredients: [{ id: 'chicken', grams: 180 }, { id: 'rice', grams: 100 }] } }
    await assert.rejects(handler.editMeal(config, 'Bearer own-token', input), { status: 422 })
    assert.equal(writes, 0)
    const saved = await handler.editMeal(config, 'Bearer own-token', { ...input, allowExtras: true })
    assert.equal(saved.revision, 1)
    assert.equal(saved.shopping.items.find(({ id }) => id === 'tomato').grams, 700)
    await assert.rejects(handler.editMeal(config, 'Bearer own-token', { ...input, allowExtras: true }), { status: 409 })
    assert.equal(writes, 1)
  } finally {
    await new Promise((resolve) => app.close(resolve))
  }
})
