import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { test } from 'node:test'

test('Vercel exposes every API route ahead of the SPA fallback and uses the shared HTTP handler', async () => {
  const api = new URL('../api/', import.meta.url)
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'))
  const files = (await readdir(api, { recursive: true })).filter((file) => file.endsWith('.mjs'))
  const endpoints = new Map()
  for (const file of files) {
    const path = file.replaceAll('\\', '/')
    endpoints.set('/api/' + path.slice(0, -4), (await import(new URL(path, api))).default)
  }
  assert.deepEqual([...endpoints.keys()].sort(),
    ['/api/auth/config', '/api/health', '/api/meals/analyze', '/api/meals/validate-day', '/api/nutrition/assistant', '/api/nutrition/estimate', '/api/plans', '/api/plans/context', '/api/plans/meal'])
  const fallback = new RegExp('^' + config.rewrites[0].source + '$')
  assert.ok(fallback.test('/login') && fallback.test('/profile/edit'))
  assert.ok(!fallback.test('/api/health') && !fallback.test('/api/unknown') && !fallback.test('/assets/index.js'))
  const server = createServer((request, response) => endpoints.get(new URL(request.url, 'http://test.invalid').pathname)(request, response))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  try {
    const health = await fetch(url + '/api/health')
    assert.equal(health.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await health.json(), { status: 'ok' })
    const body = { age: 24, height: 177, weight: 70, sex: 'male', activity: 1.55, goal: 'maintain' }
    const post = (path, content) => fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: content })
    const estimate = await post('/api/nutrition/estimate', JSON.stringify(body))
    assert.equal(estimate.status, 200)
    assert.ok(Number.isFinite((await estimate.json()).targets.calories))
    assert.equal((await post('/api/nutrition/estimate', '{')).status, 400)
    assert.equal((await post('/api/nutrition/estimate', 'x'.repeat(5000))).status, 413)
    assert.ok([401, 503].includes((await post('/api/meals/analyze', '{}')).status))
    assert.equal((await fetch(url + '/api/plans?offset=bad')).status, 422)
  } finally { await new Promise((resolve) => server.close(resolve)) }
})
