import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createApiServer } from './api.mjs'

test('server checks the account timezone and rejects other days', async () => {
  const timezone = 'Pacific/Kiritimati'
  const auth = 'Bearer test-token'
  const db = createServer((req, res) => {
    assert.equal(req.headers.authorization, auth)
    assert.equal(req.url, '/rest/v1/rpc/fitbite_account_timezone')
    res.end(JSON.stringify(timezone))
  })
  db.listen(0, '127.0.0.1')
  await once(db, 'listening')
  const api = createApiServer({
    authConfig: { url: 'http://127.0.0.1:' + db.address().port, publishableKey: 'fixture' },
    verifySession: async (_, authorization) => assert.equal(authorization, auth),
  })
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  try {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(new Date())
    const request = (day) => fetch('http://127.0.0.1:' + api.address().port + '/api/meals/validate-day', {
      method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ day, timezone: 'Pacific/Honolulu' }),
    })
    assert.equal((await request('2000-01-01')).status, 422)
    assert.equal((await request('2099-12-31')).status, 422)
    assert.deepEqual(await (await request(today)).json(), { today })
  } finally {
    await Promise.all([api, db].map((server) => new Promise((resolve) => server.close(resolve))))
  }
})
