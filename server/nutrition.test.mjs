import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { once } from 'node:events'
import { createApiServer } from './api.mjs'
import { estimateNutrition, NutritionInputError } from './agents/nutrition.mjs'

const sample = { age: 30, height: 175, weight: 75, sex: 'male', activity: 1.55, goal: 'maintain' }

test('calculates resting energy and daily macro targets', () => {
  const { targets, method } = estimateNutrition(sample)
  assert.deepEqual(targets, { calories: 2633, protein: 165, carbs: 296, fat: 88 })
  assert.equal(method.restingCalories, 1699)
  assert.equal(estimateNutrition({ ...sample, sex: 'female', goal: 'lose' }).targets.calories, 2138)
  assert.equal(estimateNutrition({ ...sample, goal: 'gain' }).targets.calories, 2896)
})

test('rejects invalid types, unsupported values, and excessively low estimates', () => {
  for (const input of [null, [], ...[
    { age: 17 }, { age: 18.5 }, { height: '175' }, { weight: Infinity },
    { activity: 1.5 }, { sex: 'unknown' }, { goal: '__proto__' },
    { age: 120, weight: 30, height: 100, sex: 'female', activity: 1.2 },
  ].map((changes) => ({ ...sample, ...changes }))]) {
    assert.throws(() => estimateNutrition(input), NutritionInputError)
  }
})

const server = createApiServer()
let base
before(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
})
after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())))

test('serves health and validated JSON estimates over HTTP', async () => {
  assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' })
  const endpoint = base + '/api/nutrition/estimate'
  const post = (body) => fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
  const valid = await post(JSON.stringify(sample))
  assert.equal(valid.status, 200)
  assert.deepEqual(await valid.json(), estimateNutrition(sample))
  assert.equal((await post('{')).status, 400)
  assert.equal((await post('{}')).status, 422)
  assert.equal((await post(' '.repeat(4097))).status, 413)
  assert.equal((await fetch(endpoint)).status, 405)
  assert.equal((await fetch(endpoint, { method: 'POST', body: '{}' })).status, 415)
})
