import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { PGlite } from '@electric-sql/pglite'
import { plannerContext } from './agents/planner-context.mjs'
import { allowedFoods, compilePlan, createMealPlanner, validatePlanRequest } from './agents/meal-planner.mjs'
import { createPlannerHandlers } from './planner-route.mjs'

const date = new Date('2026-11-20T12:00:00Z')
const savedTargets = { calories: 2200, protein: 138, carbs: 248, fat: 73 }
const profile = { age: 30, height: 175, weight: 75, sex: 'male', activity: 1.55, goal: 'maintain', preferences: 'نباتي بالكامل', allergies: 'حليب ولوز', savedTargets }
const meal = { name: 'عدس', source: 'verified', eaten_at: '2026-11-19T22:00:00Z', calories: 650, protein: 38, carbs: 270, fat: 20 }
const request = (mode, extra = {}) => validatePlanRequest({ mode, mainMeals: 2, snacks: 1, timezone: 'Asia/Riyadh', excluded: 'الموز', preferred: 'العدس', ...extra })
const day = [
  ['شوفان وتفاح', [['oats', 80], ['apple', 120]], null],
  ['برتقال', [['orange', 150]], null],
  ['عدس مع الأرز والخيار', [['lentils', 220], ['rice', 200], ['cucumber', 90], ['olive', 18]], null],
]
const reply = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })

test('uses only approved meals from the user local day and clamps every remaining target', () => {
  const context = plannerContext(profile, [
    meal, { ...meal, source: 'demo' }, { ...meal, eaten_at: '2026-11-19T20:59:00Z' },
    { ...meal, eaten_at: '2026-11-20T14:00:00Z' }, { ...meal, eaten_at: 'bad' },
  ], 'Asia/Riyadh', date)
  assert.equal(context.today, '2026-11-20')
  assert.equal(context.mealCount, 1)
  assert.deepEqual(context.remaining, { calories: 1550, protein: 100, carbs: 0, fat: 53 })
  assert.equal(context.loggedMeals[0].eaten_at, meal.eaten_at)
})

test('LangGraph uses stored nutrition and real meal totals to generate remaining, daily and weekly plans', async () => {
  const context = plannerContext(profile, [meal], 'Asia/Riyadh', date)
  const calls = []
  const generate = createMealPlanner({ key: 'fixture', fetcher: async (_url, { body }) => {
    const payload = JSON.parse(JSON.parse(body).messages[1].content)
    calls.push(payload)
    if (payload.dayCount) return reply({ days: Array.from({ length: payload.dayCount }, () => day) })
    return reply({ blockedIds: [], needClarification: false })
  } })
  for (const mode of ['remaining', 'daily', 'weekly']) {
    const plan = await generate(context, request(mode))
    const payload = calls.at(-1)
    assert.equal(payload.recentMeals[0].calories, 650)
    assert.equal(payload.recentMeals[0].eaten_at, meal.eaten_at)
    assert.equal(payload.perDayTargets.calories, mode === 'remaining' ? 1550 : savedTargets.calories)
    assert.equal(payload.preferred, 'العدس')
    for (const id of ['milk', 'almond', 'chicken', 'salmon', 'yogurt', 'egg', 'banana']) {
      assert.ok(!payload.catalog.some((item) => item[0] === id))
    }
    assert.equal(plan.days.length, mode === 'weekly' ? 7 : 1)
    assert.equal(plan.days[0].meals.length, 3)
    assert.equal(plan.days[0].meals[2].ingredients[0].fdcId, 172421)
    for (const key of Object.keys(savedTargets)) {
      const summed = plan.days.reduce((sum, day) => sum + day.meals.reduce((subtotal, meal) => subtotal + Math.round(meal.nutrition[key] * 10), 0), 0)
      assert.equal(Math.round(plan.totals[key] * 10), summed)
    }
  }
  assert.equal(calls.length, 7)
  assert.equal(calls.filter(({ dayCount }) => dayCount === 7).length, 2)
})

test('rejects disallowed ingredients, ignores old budgets, and preserves provider failures', async () => {
  const context = plannerContext(profile, [meal], 'Asia/Riyadh', date)
  const options = request('daily', { budget: { amount: 0.01, currency: 'SAR' } })
  const allowed = allowedFoods(context, options)
  await assert.rejects(createMealPlanner({ key: 'fixture', fetcher: async () => reply({ needClarification: true }) })(context, options), { status: 422 })
  assert.throws(() => compilePlan({ days: [[['وجبة', [['milk', 100]], null], ...day.slice(1)]] }, context, options, allowed), { status: 502 })
  const plan = compilePlan({ days: [day.map(([name, portions]) => [name, portions, 900])] }, context, options, allowed)
  assert.ok(!('budget' in plan) && !('estimatedCost' in plan))
  assert.ok(Math.abs(plan.totals.calories - savedTargets.calories) < 50)
  const timeout = createMealPlanner({ key: 'fixture', fetcher: async () => { throw new Error('network') } })
  await assert.rejects(timeout(context, options), { status: 503 })
  const rateLimited = createMealPlanner({ key: 'fixture', fetcher: async () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }) })
  await assert.rejects(rateLimited(context, options), (error) => error.status === 429 && Date.parse(error.retryAfter) > Date.now())
  const noModel = createMealPlanner({ key: '', fetcher: async () => assert.fail('Excess should not trigger a model request') })
  const exceeded = plannerContext(profile, [{ ...meal, calories: 2500 }], 'Asia/Riyadh', date)
  assert.equal((await noModel(exceeded, request('remaining'))).days.length, 0)
})

test('account flow loads the owner’s context and only persists to meal_plans', async () => {
  const requests = []
  const service = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const headers = { 'Content-Type': 'application/json' }
    requests.push(url.pathname)
    assert.equal(req.headers.authorization, 'Bearer fixture-token')
    if (url.pathname.endsWith('/meals')) {
      assert.equal(req.method, 'GET')
      assert.equal(url.searchParams.get('user_id'), 'eq.owner-one')
      res.writeHead(200, headers).end(JSON.stringify([meal]))
    } else {
      assert.equal(url.pathname, '/rest/v1/meal_plans')
      if (req.method === 'GET') {
        assert.equal(url.searchParams.get('user_id'), 'eq.owner-one')
        res.writeHead(200, headers).end('[]')
        return
      }
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const data = JSON.parse(Buffer.concat(chunks).toString())
      assert.equal(data.user_id, 'owner-one')
      res.writeHead(201, headers).end(JSON.stringify([{ id: 'plan-one', plan: data.plan }]))
    }
  })
  service.listen(0, '127.0.0.1')
  await once(service, 'listening')
  try {
    const config = { url: 'http://127.0.0.1:' + service.address().port, publishableKey: 'fixture' }
    const handlers = createPlannerHandlers({
      verifySession: async () => 'owner-one',
      now: () => date,
      loadProfile: async (_config, _auth, owner) => { assert.equal(owner, 'owner-one'); return profile },
      generate: async (context, options) => {
        assert.equal(context.consumed.calories, 650)
        return compilePlan({ days: [day] }, context, options, allowedFoods(context, options))
      },
    })
    const result = await handlers.create(config, 'Bearer fixture-token', { ...request('daily'), user_id: 'owner-two' })
    assert.equal(result.id, 'plan-one')
    assert.equal(result.plan.days[0].meals.length, 3)
    assert.deepEqual(await handlers.list(config, 'Bearer fixture-token'), [])
    assert.deepEqual(requests, ['/rest/v1/meals', '/rest/v1/meal_plans', '/rest/v1/meal_plans'])
  } finally {
    await new Promise((resolve) => service.close(resolve))
  }
})

test('plan migration restricts saved plans to the authenticated owner', async () => {
  const db = new PGlite()
  const first = '00000000-0000-4000-8000-000000000001'
  const second = '00000000-0000-4000-8000-000000000002'
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
      grant execute on function auth.uid() to authenticated;
    `)
    await db.query('insert into auth.users values ($1), ($2)', [first, second])
    await db.exec(await readFile(new URL('../supabase/migrations/202611200001_fitbite_accounts.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/migrations/202611200002_fitbite_meal_plans.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/migrations/202611200003_fitbite_meal_plan_edits.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../supabase/migrations/202611200004_fitbite_meal_plan_delete.sql', import.meta.url), 'utf8'))
    const identity = (owner) => db.query("select set_config('request.jwt.claim.sub', $1, false)", [owner])
    const save = (owner) => db.query('insert into public.meal_plans(user_id, plan) values ($1, $2) returning id', [owner, '{"mode":"daily","days":[{}]}'])
    await db.exec('set role authenticated')
    await identity(first)
    await db.query('select public.save_nutrition_profile($1, $2)', [JSON.stringify(profile), JSON.stringify(savedTargets)])
    await db.query("insert into public.meals (user_id,id,name,grams,eaten_at,source,calories,protein,carbs,fat) values ($1,$2,'وجبة',100,now(),'verified',150,10,15,5)", [first, first])
    const { rows: [saved] } = await save(first)
    assert.equal((await db.query('select id from public.meal_plans')).rows[0].id, saved.id)
    assert.deepEqual((await db.query('update public.meal_plans set revision = 1 where id = $1 returning revision', [saved.id])).rows, [{ revision: 1 }])
    await identity(second)
    assert.deepEqual((await db.query('select id from public.meal_plans where id = $1', [saved.id])).rows, [])
    await assert.rejects(save(first), { code: '42501' })
    assert.deepEqual((await db.query('update public.meal_plans set revision = 2 where id = $1 returning revision', [saved.id])).rows, [])
    assert.deepEqual((await db.query('delete from public.meal_plans where id = $1 returning id', [saved.id])).rows, [])
    await assert.rejects(db.query('update public.meal_plans set user_id = $1 where id = $2', [second, saved.id]), { code: '42501' })
    await save(second)
    assert.equal((await db.query('select id from public.meal_plans')).rows.length, 1)
    await identity(first)
    assert.deepEqual((await db.query('delete from public.meal_plans where id = $1 returning id', [saved.id])).rows, [saved])
    assert.deepEqual((await db.query('select age from public.profiles')).rows, [{ age: profile.age }])
    assert.deepEqual((await db.query('select calories from public.nutrition_targets')).rows, [{ calories: savedTargets.calories }])
    assert.deepEqual((await db.query('select id from public.meals')).rows, [{ id: first }])
    await identity(second)
    assert.equal((await db.query('select id from public.meal_plans')).rows.length, 1)
    await db.exec('set role anon')
    await assert.rejects(db.query('select id from public.meal_plans'), { code: '42501' })
  } finally {
    await db.close()
  }
})
