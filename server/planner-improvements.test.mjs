import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { catalogFood, coreFoods, findCatalogFoods, splitFoodTerms } from './agents/food-catalog.mjs'
import { allowedFoods, balanceDay, compileMeal, replacePlannedMeal } from './agents/meal-planner.mjs'
import { createMealEditor, previewMeal } from './agents/planner-meal-edit.mjs'
import { mealTimingPenalty, planTimingPenalty } from './agents/meal-timing.mjs'
import { shoppingList } from './agents/shopping-list.mjs'
import { createPlannerHandlers } from './planner-route.mjs'

const profile = { allergies: '', preferences: '', goal: 'maintain' }
const constraints = { excluded: '', preferred: '' }
const expected = { calories: 165, protein: 31.02, carbs: 0, fat: 3.57 }
const reply = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })

test('recognizes corn flakes in Arabic and English and asks which milk', async () => {
  const editor = createMealEditor({ key: '' })
  assert.deepEqual(splitFoodTerms('كورن فليكس وحليب'), ['كورن فليكس', 'حليب'])
  assert.deepEqual(findCatalogFoods('Corn Flakes'), ['cornFlakes'])
  const results = await editor.resolve('كورن فليكس وحليب', true, profile, constraints)
  assert.equal(results[0].choices[0].fdcId, 174648)
  assert.deepEqual(results[1].choices.map(({ id }) => id), ['milk', 'wholeMilk', 'skimMilk'])
  assert.equal(results[1].needsChoice, true)
  assert.deepEqual((await editor.resolve('حليب', false, { ...profile, allergies: 'حليب' }, constraints))[0].choices, [])
  assert.deepEqual((await editor.resolve('غير موجود', false, profile, constraints))[0].choices, [])
})

test('uses confirmed external catalog IDs for manual edits and shopping totals', async () => {
  const editor = createMealEditor({ key: '' })
  const [{ choices }] = await editor.resolve('strawberries raw', false, profile, constraints)
  const strawberry = choices.find(({ name }) => name.toLowerCase() === 'strawberries, raw')
  assert.ok(strawberry?.id.startsWith('fdc:'))
  const allowed = await editor.options(profile, constraints, [strawberry.id])
  const old = compileMeal(['دجاج وطماطم', [['chicken', 100], ['tomato', 80]]], 'lunch', allowed)
  assert.deepEqual(catalogFood('chicken').per100g, expected)
  const { meal } = previewMeal({ name: 'دجاج وفراولة', ingredients: [{ id: 'chicken', grams: 125 }, { id: strawberry.id, grams: 50 }] },
    old, allowed, null, 'manual')
  assert.equal(meal.nutrition.calories, 222.3)
  assert.equal(meal.nutrition.protein, 39.1)
  assert.ok(meal.nutrition.carbs > 0 && meal.nutrition.fat > 0)
  const plan = replacePlannedMeal({ mode: 'daily', days: [{ date: '2026-11-20', meals: [old], totals: old.nutrition }] }, '2026-11-20', 'lunch', meal)
  const shopping = shoppingList(plan)
  assert.equal(shopping.items.find(({ id }) => id === 'chicken').grams, 125)
  assert.equal(shopping.items.find(({ id }) => id === strawberry.id).estimatedSar, null)
  assert.ok(!shopping.items.some(({ id }) => id === 'tomato'))
  assert.equal(plan.totals.calories, meal.nutrition.calories)
})

test('the timing score discourages repeated lunch plates at breakfast while honoring an explicit request', () => {
  const lunch = compileMeal(['دجاج وأرز', [['chicken', 120], ['rice', 160]]], 'breakfast', coreFoods)
  const oats = compileMeal(['شوفان وزبادي', [['oats', 50], ['yogurt', 120]]], 'breakfast', coreFoods)
  assert.ok(mealTimingPenalty(lunch) > 0)
  assert.equal(mealTimingPenalty(lunch, 'أريد الدجاج في الفطور'), 0)
  assert.equal(mealTimingPenalty(oats), 0)
  assert.ok(planTimingPenalty({ days: [{ meals: [oats] }, { meals: [oats] }, { meals: [oats] }] }) > 0)
  const target = { calories: 320, protein: 20, carbs: 45, fat: 8 }
  const [balanced] = balanceDay([oats], target)
  assert.ok(Math.abs(balanced.nutrition.calories - target.calories) < 40)
  assert.ok(balanced.ingredients.every(({ grams }) => grams >= 1 && grams <= 600))
})

test('breakfast alternatives use the slot and confirmed pantry IDs are passed to the agent', async () => {
  const breakfast = compileMeal(['بيض وشوفان', [['egg', 100], ['oats', 50]]], 'breakfast', coreFoods)
  const editor = createMealEditor({ key: 'fixture', fetcher: async (_url, { body }) => {
    const payload = JSON.parse(JSON.parse(body).messages[1].content)
    assert.equal(payload.slot, 'breakfast')
    return reply({ meal: payload.pantry
      ? ['رقائق الذرة بالحليب', [['cornFlakes', 55], ['wholeMilk', 200]]]
      : ['رقائق الذرة والزبادي', [['cornFlakes', 55], ['yogurt', 150]]] })
  } })
  const alternative = await editor.propose(profile, constraints, breakfast)
  assert.equal(alternative.meal.slot, 'breakfast')
  assert.equal(mealTimingPenalty(alternative.meal), 0)
  assert.notDeepEqual(alternative.meal.ingredients.map(({ id }) => id), breakfast.ingredients.map(({ id }) => id))
  const pantry = await editor.propose(profile, constraints, breakfast, ['cornFlakes', 'wholeMilk'])
  assert.deepEqual(pantry.meal.ingredients.map(({ id }) => id), ['cornFlakes', 'wholeMilk'])
  assert.deepEqual(pantry.extras, [])
})

test('delete only targets the selected owned plan and returns not found for other rows', async () => {
  const id = '00000000-0000-4000-8000-000000000001'
  let stored = true
  const app = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    assert.equal(url.pathname, '/rest/v1/meal_plans')
    assert.equal(req.method, 'DELETE')
    assert.equal(url.searchParams.get('id'), 'eq.' + id)
    const owned = url.searchParams.get('user_id') === 'eq.owner' && stored
    if (owned) stored = false
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(owned ? [{ id }] : []))
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  try {
    const config = { url: 'http://127.0.0.1:' + app.address().port, publishableKey: 'fixture' }
    const handlers = createPlannerHandlers({ verifySession: async (_config, token) => token })
    await assert.rejects(handlers.remove(config, 'other-user', id), { status: 404 })
    assert.equal(stored, true)
    assert.deepEqual(await handlers.remove(config, 'owner', id), { id })
    assert.equal(stored, false)
  } finally {
    await new Promise((resolve) => app.close(resolve))
  }
})
