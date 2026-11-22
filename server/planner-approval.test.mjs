import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createPlannerHandlers } from './planner-route.mjs'
import { allowedFoods, compilePlan, validatePlanRequest } from './agents/meal-planner.mjs'

const targets = { calories: 2000, protein: 120, carbs: 230, fat: 62 }
const profile = { age: 30, weight: 70, height: 175, sex: 'male', goal: 'maintain', activity: 1.55, preferences: '', allergies: '', savedTargets: targets }
const day = [['بيض وأرز', [['egg',100], ['rice',160]]]]
const date = new Date('2026-11-22T16:10:00Z')

test('preview is read-only; only the owner can approve it and retries persist once', async () => {
  const items = new Map()
  const remote = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const respond = (data) => res.end(JSON.stringify(data))
    if (url.pathname.endsWith('fitbite_account_timezone')) return respond('Asia/Riyadh')
    if (url.pathname.endsWith('/meals')) return respond([])
    if (req.method === 'GET') {
      const id = url.searchParams.get('id')?.slice(3)
      return respond(id && items.has(id) ? [items.get(id)] : [...items.values()])
    }
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const row = JSON.parse(Buffer.concat(chunks).toString())
    if (items.has(row.id)) return respond([])
    items.set(row.id, row)
    return respond([row])
  })
  remote.listen(0, '127.0.0.1')
  await once(remote, 'listening')
  const config = { url: 'http://127.0.0.1:' + remote.address().port, publishableKey: 'fixture' }
  try {
    const planner = createPlannerHandlers({ verifySession: async (_, token) => token, now: () => date,
      draftSecret: 'fixture-only', loadProfile: async () => profile,
      generate: async (context, options) => compilePlan({ days: [day] }, context, options, allowedFoods(context, options)),
    })
    const draft = await planner.create(config, 'alice', { action: 'preview', mode: 'remaining', mainMeals: 1, snacks: 0, timezone: 'Pacific/Honolulu' })
    assert.equal(items.size, 0)
    assert.equal(draft.plan.days[0].meals[0].slot, 'dinner')
    assert.equal(draft.plan.days[0].date, '2026-11-22')
    const approval = { action: 'approve', plan: draft.plan, signature: draft.signature, expires: draft.expires }
    await assert.rejects(planner.create(config, 'bob', approval), { status: 422 })
    await assert.rejects(planner.create(config, 'alice', { ...approval, plan: { ...draft.plan, notes: ['tampered'] } }), { status: 422 })
    const saved = await planner.create(config, 'alice', approval)
    assert.equal((await planner.create(config, 'alice', approval)).id, saved.id)
    assert.equal(items.size, 1)
  } finally { await new Promise((resolve) => remote.close(resolve)) }
})

test('weekly dates begin at the requested boundary; a full day keeps earlier meals', () => {
  const context = { today: '2026-11-22', localHour: 22, targets, remaining: targets }
  const weekly = validatePlanRequest({ mode:'weekly', mainMeals:1, snacks:0, timezone:'Asia/Riyadh', startTomorrow:true })
  const plan = compilePlan({ days: Array.from({ length: 7 }, () => day) }, context, weekly, allowedFoods({ allergies:'', preferences:'' }, weekly))
  assert.equal(plan.days[0].date, '2026-11-23')
  assert.equal(plan.days.at(-1).date, '2026-11-29')
  assert.equal(plan.days[0].meals[0].slot, 'lunch')
})
