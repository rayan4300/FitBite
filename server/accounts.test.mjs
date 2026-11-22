import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'
import { createApiServer } from './api.mjs'
import { readPublicAuthConfig } from './auth-config.mjs'

const first = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'
const mealId = '00000000-0000-4000-8000-000000000003'
const profile = { age: 30, height: 175, weight: 75, sex: 'male', activity: 1.55, goal: 'maintain', preferences: '', allergies: '' }
const target = { calories: 2633, protein: 165, carbs: 296, fat: 88 }

test('account config exposes only a Supabase publishable key and project URL', async () => {
  const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture', GROQ_API_KEY: 'fixture-secret' }
  for (const key of ['sb_secret_fixture', 'legacy.jwt.fixture', '']) {
    assert.equal(readPublicAuthConfig({ ...env, SUPABASE_PUBLISHABLE_KEY: key }), null)
  }
  const server = createApiServer({ authConfig: readPublicAuthConfig(env) })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/auth/config')
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), { url: env.SUPABASE_URL, publishableKey: env.SUPABASE_PUBLISHABLE_KEY })
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('migration persists profile, targets and meals while isolating accounts', async () => {
  const db = new PGlite()
  try {
    // Reproduce the auth roles and the account ID supplied to Postgres by Supabase.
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
    await db.exec('set role anon')
    await assert.rejects(db.query('select * from public.meals'), { code: '42501' })

    await db.exec('set role authenticated')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [first])
    const save = (data, goals) => db.query('select public.save_nutrition_profile($1, $2)', [JSON.stringify(data), JSON.stringify(goals)])
    await save(profile, target)
    await assert.rejects(save({ ...profile, age: 31 }, { ...target, calories: -1 }), { code: '23514' })
    assert.deepEqual((await db.query('select age from public.profiles')).rows, [{ age: 30 }])
    assert.deepEqual((await db.query('select calories, protein, carbs, fat from public.nutrition_targets')).rows, [target])
    const addMeal = (owner) => db.query(`
      insert into public.meals values ($1, $2, 'وجبة', 200, now(), 'demo', 300, 15, 25, 10)
      on conflict (user_id, id) do nothing
    `, [owner, mealId])
    await addMeal(first)
    await addMeal(first)
    assert.deepEqual((await db.query('select id, source from public.meals')).rows, [{ id: mealId, source: 'demo' }])

    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [second])
    for (const table of ['profiles', 'nutrition_targets', 'meals']) {
      assert.deepEqual((await db.query('select * from public.' + table)).rows, [])
      assert.deepEqual((await db.query('update public.' + table + ' set user_id = $1 where user_id = $2 returning user_id', [second, first])).rows, [])
      assert.deepEqual((await db.query('delete from public.' + table + ' where user_id = $1 returning user_id', [first])).rows, [])
    }
    await assert.rejects(addMeal(first), { code: '42501' })
    await assert.rejects(db.query(
      "insert into public.profiles values ($1, 25, 175, 75, 'male', 1.55, 'maintain', '', '')", [first],
    ), { code: '42501' })
    await assert.rejects(db.query(
      'insert into public.nutrition_targets values ($1, 2633, 165, 296, 88)', [first],
    ), { code: '42501' })

    await save({ ...profile, age: 25, user_id: first }, { ...target, user_id: first })
    await db.query("insert into public.meals values ($1, $2, 'سلطة', 215, now(), 'verified', 135, 4, 21, 5)", [second, mealId])
    assert.deepEqual((await db.query('select grams, calories, protein, carbs, fat, source from public.meals')).rows,
      [{ grams: 215, calories: 135, protein: 4, carbs: 21, fat: 5, source: 'verified' }])
    assert.deepEqual((await db.query('select user_id, age from public.profiles')).rows, [{ user_id: second, age: 25 }])
    assert.deepEqual((await db.query('select user_id from public.nutrition_targets')).rows, [{ user_id: second }])

    for (const table of ['meals', 'nutrition_targets', 'profiles']) {
      assert.deepEqual((await db.query('update public.' + table + ' set user_id = user_id returning user_id')).rows, [{ user_id: second }])
      await assert.rejects(db.query('update public.' + table + ' set user_id = $1', [first]), { code: '42501' })
      assert.deepEqual((await db.query('delete from public.' + table + ' returning user_id')).rows, [{ user_id: second }])
    }

    await db.exec('set role anon')
    await assert.rejects(save(profile, target), { code: '42501' })
    await db.exec('set role authenticated')

    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [first])
    assert.deepEqual((await db.query('select age from public.profiles')).rows, [{ age: 30 }])
    assert.deepEqual((await db.query('select user_id from public.meals')).rows, [{ user_id: first }])
  } finally {
    await db.close()
  }
})
