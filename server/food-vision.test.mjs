import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createApiServer } from './api.mjs'
import { analyzeFoodImage, visionModel } from './agents/food-vision.mjs'

const image = 'data:image/jpeg;base64,' + (await readFile(new URL('../public/hero.jpg', import.meta.url))).toString('base64')
const input = { image, name: '', grams: null, preparation: '' }
const estimate = { status: 'ok', name: 'سلطة', foods: ['خس', 'طماطم'], grams: 190, calories: 125, protein: 4, carbs: 20, fat: 4 }
const reply = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })

test('protects the image route and uploads a real image to the vision adapter', async () => {
  const config = { url: 'https://example.supabase.co', publishableKey: 'sb_publishable_fixture' }
  let providerCalls = 0
  const server = createApiServer({ authConfig: config, analyze: (data) => analyzeFoodImage(data, {
    key: 'test-only',
    fetcher: async (url, request) => {
      providerCalls++
      assert.equal(new URL(url).hostname, 'api.groq.com')
      const body = JSON.parse(request.body)
      assert.equal(body.model, visionModel)
      assert.equal(body.messages[1].content[1].image_url.url, image)
      return reply(estimate)
    },
  }) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/api/meals/analyze'
  const post = () => fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
  try {
    assert.equal((await post()).status, 401)
    assert.equal(providerCalls, 0)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }

  const authorized = createApiServer({
    authConfig: config, verifySession: async (_config, authorization) => assert.equal(authorization, 'Bearer test-token'),
    analyze: (data) => analyzeFoodImage(data, { key: 'test-only', fetcher: async () => reply(estimate) }),
  })
  authorized.listen(0, '127.0.0.1')
  await once(authorized, 'listening')
  try {
    const response = await fetch('http://127.0.0.1:' + authorized.address().port + '/api/meals/analyze', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' }, body: JSON.stringify(input),
    })
    assert.equal(response.status, 200)
    const { id, ...result } = await response.json()
    assert.match(id, /^[a-f0-9-]{36}$/)
    const { status, ...expected } = estimate
    assert.deepEqual(result, expected)
  } finally {
    await new Promise((resolve) => authorized.close(resolve))
  }
})

test('rejects invalid inputs, unclear photos, malformed results and upstream failures', async () => {
  const invoke = (fetcher, data = input) => analyzeFoodImage(data, { key: 'test-only', fetcher })
  await assert.rejects(invoke(async () => assert.fail(), { ...input, image: 'https://example.com/image.jpg' }), { status: 400 })
  await assert.rejects(invoke(async () => reply({ status: 'unclear' })), { status: 422 })
  await assert.rejects(invoke(async () => reply({ ...estimate, calories: '125' })), { status: 502 })
  await assert.rejects(invoke(async () => { throw new Error('network') }), { status: 503 })
  await assert.rejects(invoke(async () => new Response(null, { status: 429 })), (error) => error.status === 429 && error.retryAfter === undefined)
  await assert.rejects(invoke(async () => new Response(null, { status: 429, headers: { 'Retry-After': '120' } })), (error) => error.status === 429 && Date.parse(error.retryAfter) > Date.now())
})

test('sends description alone or mixed input and keeps the photo optional', async () => {
  for (const media of [null, image]) {
    const result = await analyzeFoodImage({ ...input, image: media, preparation: 'خس وطماطم' }, {
      key: 'test-only',
      fetcher: async (_url, request) => {
        const parts = JSON.parse(request.body).messages[1].content
        assert.match(parts[0].text, /خس وطماطم/)
        assert.equal(parts.length, media ? 2 : 1)
        return reply(estimate)
      },
    })
    assert.equal(result.calories, estimate.calories)
  }
  await assert.rejects(analyzeFoodImage({ ...input, image: null }, { key: 'test-only' }), { status: 400 })
})
