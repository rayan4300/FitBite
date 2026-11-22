import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import { coreFoods } from './agents/food-catalog.mjs'
import { checkFoodEnergy, ingredientNutrition } from './agents/planner-nutrition.mjs'
import { compileMeal } from './agents/meal-planner.mjs'
import { createMealEditor } from './agents/planner-meal-edit.mjs'
import { createPlannerHandlers } from './planner-route.mjs'

const profile = { allergies: '', preferences: '', goal: 'maintain' }
const constraints = { preferred: '', excluded: '' }
const original = compileMeal(['شوفان وزبادي', [['oats', 60], ['yogurt', 150]]], 'breakfast', coreFoods)
const lunch = compileMeal(['دجاج وأرز', [['chicken', 100], ['rice', 120]]], 'lunch', coreFoods)
const date = '2026-11-20'
const nextDate = '2026-11-21'
const id = '00000000-0000-4000-8000-000000000011'
const reply = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })

test('checks reference energy using the 4/4/9 range, fiber and rounding without inventing replacements', () => {
  assert.equal(checkFoodEnergy({ calories: 170, protein: 10, carbs: 10, fat: 10 }), true)
  assert.equal(checkFoodEnergy({ calories: 116, protein: 9.02, carbs: 20.13, fat: .38 }, 7.9), true)
  assert.equal(checkFoodEnergy({ calories: 500, protein: 10, carbs: 10, fat: 10 }), false)
  assert.equal(checkFoodEnergy({ calories: 10, protein: 10, carbs: 10, fat: 10 }), false)
  assert.deepEqual(ingredientNutrition(coreFoods.chicken, 100), coreFoods.chicken.per100g)
  assert.throws(() => ingredientNutrition({ fdcId: 0, per100g: { calories: 995, protein: 5, carbs: 2, fat: 3 } }, 40), { status: 422 })
})

test('the description uses catalog matches and preserves the displayed ingredients and amounts', async () => {
  const description = 'Corn flakes 60 g with 200 g whole milk'
  const extract = (payload) => {
    assert.equal(payload.description, description)
    return reply({ terms: ['corn flakes', 'whole milk'] })
  }
  const editor = createMealEditor({ key: 'fixture', fetcher: async (_url, options) => {
    const data = JSON.parse(JSON.parse(options.body).messages[1].content)
    if (!data.catalog) return extract(data)
    assert.ok(data.matched.includes('cornFlakes') && data.matched.includes('wholeMilk'))
    return reply({ meal: ['رقائق الذرة بالحليب', [['cornFlakes', 60], ['wholeMilk', 200]]], adapted: false, calories: 17 })
  } })
  const { meal } = await editor.propose(profile, constraints, original, null, { description })
  assert.deepEqual(meal.ingredients.map(({ id, grams }) => [id, grams]), [['cornFlakes', 60], ['wholeMilk', 200]])
  assert.equal(meal.nutrition.calories, Math.round((coreFoods.cornFlakes.per100g.calories * .6 +
    coreFoods.wholeMilk.per100g.calories * 2) * 10) / 10)
  await assert.rejects(createMealEditor({ key: 'fixture', fetcher: async () => reply({ terms: ['not a known food term'] }) })
    .propose(profile, constraints, original, null, { description: 'شيء غير واضح' }), { status: 422 })
})

test('requesting another alternate does not repeat the current candidate', async () => {
  let attempts = 0
  const editor = createMealEditor({ key: 'fixture', fetcher: async () => {
    attempts++
    return reply({ meal: attempts === 1
      ? ['فول وخبز', [['fava', 180], ['bread', 50]]]
      : ['زبادي وفاكهة', [['yogurt', 130], ['banana', 90], ['apple', 60]]] })
  } })
  const { meal } = await editor.propose(profile, constraints, original, null, { avoid: ['fava', 'bread'] })
  assert.equal(attempts, 2)
  assert.notDeepEqual(meal.ingredients.map(({ id }) => id), ['fava', 'bread'])
})

test('the custom save replaces one meal, recomputes totals, and reloads the same saved plan', async () => {
  const custom = compileMeal(['رقائق الذرة بالحليب', [['cornFlakes', 60], ['wholeMilk', 200]]], 'breakfast', coreFoods)
  const secondDay = { date: nextDate, meals: [lunch], totals: lunch.nutrition }
  let row = { id, revision: 2, created_at: date, plan: {
    mode: 'weekly', constraints, days: [{ date, meals: [original, lunch], totals: original.nutrition }, secondDay],
    notes: [], totals: original.nutrition,
  } }
  let writes = 0
  const service = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    assert.equal(url.pathname, '/rest/v1/meal_plans')
    assert.equal(url.searchParams.get('user_id'), 'eq.owner-one')
    assert.equal(req.headers.authorization, 'Bearer owned')
    if (req.method === 'PATCH') {
      assert.equal(url.searchParams.get('revision'), 'eq.2')
      const chunks = []
      for await (const part of req) chunks.push(part)
      row = { ...row, ...JSON.parse(Buffer.concat(chunks).toString()) }
      writes++
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify([row]))
  })
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  try {
    const handler = createPlannerHandlers({ verifySession: async () => 'owner-one', loadProfile: async () => profile,
      generate: async () => assert.fail('Changing one meal must not regenerate the plan'),
      editor: { options: async () => coreFoods, propose: async (_p, _c, _m, _pantry, options) => {
        assert.equal(options.description, 'corn flakes with milk')
        return { meal: custom, extras: [] }
      } },
    })
    const config = { url: 'http://127.0.0.1:' + service.address().port, publishableKey: 'fixture' }
    const where = { planId: id, date, slot: 'breakfast' }
    const preview = await handler.editMeal(config, 'Bearer owned', { ...where, action: 'custom', description: 'corn flakes with milk' })
    assert.equal(writes, 0)
    assert.equal(preview.revision, 2)
    const saved = await handler.editMeal(config, 'Bearer owned', { ...where, action: 'save', origin: 'custom',
      revision: preview.revision, meal: { ...preview.meal, nutrition: { calories: 1, protein: 0, carbs: 0, fat: 0 } } })
    assert.equal(writes, 1)
    assert.deepEqual(saved.plan.days[0].meals, [custom, lunch])
    assert.deepEqual(saved.plan.days[1], secondDay)
    assert.deepEqual(saved.plan.lastEdit, { date, slot: 'breakfast' })
    for (const key of ['calories', 'protein', 'carbs', 'fat']) {
      assert.equal(saved.plan.days[0].totals[key], Math.round((custom.nutrition[key] + lunch.nutrition[key]) * 10) / 10)
      assert.equal(saved.plan.totals[key], Math.round((custom.nutrition[key] + 2 * lunch.nutrition[key]) * 10) / 10)
    }
    assert.ok(saved.shopping.items.some(({ id }) => id === 'cornFlakes'))
    assert.ok(!saved.shopping.items.some(({ id }) => id === 'oats'))
    assert.deepEqual((await handler.list(config, 'Bearer owned'))[0].plan, saved.plan)
  } finally { await new Promise((resolve) => service.close(resolve)) }
})
