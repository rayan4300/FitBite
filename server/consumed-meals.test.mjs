import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

const owner = '00000000-0000-4000-8000-000000000001'
const other = '00000000-0000-4000-8000-000000000002'
const planId = '00000000-0000-4000-8000-000000000003'
const planMeal = '00000000-0000-4000-8000-000000000004'
const photoMeal = '00000000-0000-4000-8000-000000000005'
const repeat = '00000000-0000-4000-8000-000000000006'
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1K0AAAAASUVORK5CYII='
const nutrition = { calories: 121.5, protein: 10, carbs: 12, fat: 4 }

test('consumption is idempotent, replacement is atomic, and images are private', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key, raw_user_meta_data jsonb default '{}');
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      grant usage on schema auth to authenticated;
      grant execute on function auth.uid() to authenticated;
    `)
    const migrations = [
      '202611200001_fitbite_accounts.sql', '202611200002_fitbite_meal_plans.sql',
      '202611200003_fitbite_meal_plan_edits.sql', '202611200004_fitbite_meal_plan_delete.sql',
    ]
    for (const file of migrations) {
      await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'))
    }
    await db.query('insert into auth.users (id) values ($1),($2)', [owner, other])
    const day = (await db.query("select (statement_timestamp() at time zone 'Asia/Tokyo')::date::text as day")).rows[0].day
    const item = { id: 'egg', name: 'بيض', grams: 80 }
    const meal = (slot) => ({ name: 'وجبة', slot, ingredients: [item], nutrition })
    const plan = { mode: 'weekly', days: [
      { date: day, meals: [meal('breakfast'), meal('lunch')], totals: { calories: 243, protein: 20, carbs: 24, fat: 8 } },
      ...Array.from({length: 6}, (_, index) => {
        const date = new Date(day + 'T00:00:00Z')
        date.setUTCDate(date.getUTCDate() + index + 1)
        return { date: date.toISOString().slice(0, 10), meals: [meal('breakfast')], totals: nutrition }
      }),
    ] }
    await db.query('insert into public.meal_plans (id,user_id,plan) values ($1,$2,$3)', [planId,owner,JSON.stringify(plan)])
    const migration = await readFile(new URL('../supabase/migrations/202611200005_fitbite_consumed_meals.sql', import.meta.url), 'utf8')
    await db.query(`insert into public.meals (user_id,id,name,grams,eaten_at,source,calories,protein,carbs,fat)
      values ($1,$2,'legacy',80,now(),'demo',2147483647,20,30,5)`, [other, repeat])
    await db.exec('create policy unexpected_access on public.meals for select to authenticated using (true)')
    await assert.rejects(db.exec(migration), /Unexpected FitBite ownership policies/)
    await db.exec('rollback; drop policy unexpected_access on public.meals')
    await db.exec(migration)
    assert.deepEqual((await db.query('select plan,revision from public.meal_plans')).rows[0], { plan, revision: 0 })
    assert.deepEqual((await db.query('select id,name,calories::int,protein::int,carbs::int,fat::int from public.meals')).rows,
      [{ id: repeat, name: 'legacy', calories: 2147483647, protein: 20, carbs: 30, fat: 5 }])
    await assert.rejects(db.exec(migration), /already applied/)
    await db.exec('rollback')
    const accountDayMigration = await readFile(new URL('../supabase/migrations/202611200006_fitbite_account_day.sql', import.meta.url), 'utf8')
    await db.exec(accountDayMigration)
    await db.query(`update auth.users set raw_user_meta_data = '{"timezone":"Asia/Tokyo"}' where id=$1`, [owner])
    await db.exec('set role authenticated')
    const become = (id) => db.query("select set_config('request.jwt.claim.sub',$1,false)", [id])
    await become(owner)
    const record = (id,type,slot,photo=null,values=null) => db.query(
      'select public.record_consumed_meal($1,$2,$3,$4,$5,$6,$7,$8) as result', [id,type,'Pacific/Honolulu',planId,slot,photo,values && JSON.stringify(values),day])
    const totals = async () => (await db.query('select count(*)::int as count, sum(calories)::float as calories from public.meals')).rows[0]
    assert.equal((await db.query('select public.fitbite_account_timezone() as zone')).rows[0].zone, 'Asia/Tokyo')
    for (const wrongDay of ['2000-01-01','2099-12-31']) {
      await assert.rejects(db.query('select public.record_consumed_meal($1,$2,$3,$4,$5,null,null,$6)',
        [planMeal, 'breakfast', 'Pacific/Honolulu', planId, 'breakfast', wrongDay]), /PLAN_MEAL_UNAVAILABLE/)
    }
    await assert.rejects(db.query(`insert into public.meals
      (user_id,id,name,grams,eaten_at,source,calories,protein,carbs,fat,meal_type,plan_id,plan_day,plan_slot)
      values ($1,$2,'bypass',80,now(),'verified',1,1,1,1,'breakfast',$3,'2099-12-31','breakfast')`,
      [owner, planMeal, planId]), /PLAN_MEAL_UNAVAILABLE/)
    assert.deepEqual(await totals(), { count: 0, calories: null })
    assert.equal((await record(planMeal,'breakfast','breakfast')).rows[0].result, 'recorded')
    assert.equal((await record(repeat,'breakfast','breakfast')).rows[0].result, 'already_recorded')
    await assert.rejects(record(planMeal,'lunch','lunch'), /MEAL_ID_CONFLICT/)
    assert.deepEqual(await totals(), { count: 1, calories: 121.5 })
    const photo = { name: 'وجبة مصوّرة', grams: 160, calories: 200.53, protein: 16.14, carbs: 22.27, fat: 6.04,
      components: [{ ...item, nutrition }], analysis: { test: true } }
    assert.equal((await record(photoMeal,'lunch','lunch',image,photo)).rows[0].result, 'recorded')
    assert.equal((await record(photoMeal,'lunch','lunch',image,photo)).rows[0].result, 'already_recorded')
    await assert.rejects(record(photoMeal,'lunch','lunch',image,{...photo, carbs: 30}), /MEAL_ID_CONFLICT/)
    assert.deepEqual(await totals(), { count: 2, calories: 322 })
    const { plan: updated, revision } = (await db.query('select plan,revision from public.meal_plans')).rows[0]
    assert.equal(revision, 1)
    assert.deepEqual(updated.days[0].meals[0], plan.days[0].meals[0])
    assert.equal(updated.days[0].meals[1].nutrition.calories, 200.5)
    assert.deepEqual(updated.days[0].totals, { calories: 322, protein: 26.1, carbs: 34.3, fat: 10 })
    assert.deepEqual(updated.days.slice(1), plan.days.slice(1))
    assert.deepEqual(updated.totals, { calories: 1051, protein: 86.1, carbs: 106.3, fat: 34 })
    assert.equal((await db.query('select data_url from public.meal_images')).rows[0].data_url, image)
    assert.equal((await db.query('select analysis from public.meals where id=$1',[photoMeal])).rows[0].analysis.test,true)
    await assert.rejects(record(repeat,'lunch','lunch',image,photo), /MEAL_ALREADY_RECORDED/)
    await become(other)
    assert.deepEqual((await db.query('select data_url from public.meal_images')).rows, [])
    await assert.rejects(db.query('insert into public.meal_images values ($1,$2,$3)', [owner, planMeal, image]), /row-level security/)
    assert.deepEqual((await db.query('delete from public.meals where id=$1 returning id',[photoMeal])).rows, [])
    await assert.rejects(record(planMeal,'breakfast','breakfast'), /PLAN_MEAL_UNAVAILABLE/)
    await become(owner)
    await db.query('delete from public.meals where id=$1',[photoMeal])
    assert.deepEqual(await totals(), { count: 1, calories: 121.5 })
    assert.deepEqual((await db.query('select data_url from public.meal_images')).rows, [])
    assert.equal((await record(repeat,'lunch','lunch',null,{ ...photo, carbs: 0 })).rows[0].result, 'recorded')
    assert.equal((await db.query('select carbs::float as carbs from public.meals where id=$1',[repeat])).rows[0].carbs, 0)
    assert.deepEqual((await db.query('select data_url from public.meal_images')).rows, [])
    assert.deepEqual(await totals(), { count: 2, calories: 322 })
    await db.query('delete from public.meal_plans where id=$1',[planId])
    assert.deepEqual(await totals(), { count: 2, calories: 322 })
  } finally { await db.close() }
})
