import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createApiServer } from './api.mjs'
import { mealFoodOptions, referenceMealFood } from './agents/meal-food-reference.mjs'
import { analyzeFoodImage, visionModel } from './agents/food-vision.mjs'

const image = 'data:image/jpeg;base64,' + (await readFile(new URL('../public/hero.jpg', import.meta.url))).toString('base64')
const input = { image, name: '', grams: null, preparation: '' }
const estimate = { status: 'ok', name: 'سلطة', parts: [{ name: 'خس', grams: 90 }, { name: 'طماطم', grams: 100 }] }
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
      assert.match(body.messages[0].content, /\bJSON\b/)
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
    assert.equal(result.components.length, 2)
    assert.equal(result.components[1].nutrition.calories, 18)
    assert.equal(result.components[1].reference.fdcId, 170457)
    assert.equal(result.calories, undefined)
    const lookup = await fetch('http://127.0.0.1:' + authorized.address().port + '/api/meals/analyze', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-token' },
      body: JSON.stringify({ lookup: true, name: 'بيض مقلي', grams: 100 }),
    })
    assert.equal(lookup.status, 200)
    assert.equal((await lookup.json()).reference.fdcId, 173423)
  } finally {
    await new Promise((resolve) => authorized.close(resolve))
  }
})

test('rejects invalid inputs, unclear photos, malformed results and upstream failures', async () => {
  const invoke = (fetcher, data = input) => analyzeFoodImage(data, { key: 'test-only', fetcher })
  await assert.rejects(invoke(async () => assert.fail(), { ...input, image: 'https://example.com/image.jpg' }), { status: 400 })
  await assert.rejects(invoke(async () => reply({ status: 'unclear' })), { status: 422 })
  await assert.rejects(invoke(async () => reply({ ...estimate, parts: [{ grams: '125' }] })), { status: 502 })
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
    assert.equal(result.components[1].nutrition.calories, 18)
  }
  await assert.rejects(analyzeFoodImage({ ...input, image: null }, { key: 'test-only' }), { status: 400 })
})

test('reference matching preserves preparation and declines ambiguous foods', async () => {
  const cases = [
    ['بيض مسلوق',173424,155], ['بيض عيون',173423,196], ['خضار مشكلة مسلوقة بدون ملح',170472,65], ['الخُضروات المُشكّلة مسلوقة بدون ملح',170472,65],
    ['خبز البرغر',172796,279], ['جبنة شيدر',173414,403], ['بصل نيء',170000,40], ['زيت الزيتون',171413,884],
    ['كفتة غنم مشوية',172544,283], ['كباب غنم مفروم مشوي',172544,283], ['fried egg',173423,196], ['بيض نيء',171287,143],
    ['خبز قمح كامل',172688,252], ['برغر لحم سادة',170693,297],
    ['بطاطس مقلية',170698,312], ['بطاطس مسلوقة',170438,87],
    ['حمص بالطحينة',172454,177], ['boiled chickpeas',173757,164],
    ['طماطم',170457,18], ['lettuce',169249,15],
    ['رز مطبوخ',168878,130], ['أرز نيء',168877,365],
    ['صدر دجاج مشوي',171534,151], ['raw chicken breast',171077,120],
    ['كباب مكعبات ضأن مشوي',172510,186], ['شيش كباب بقري مع خضار بدون بطاطس',2706730,122],
  ]
  for (const [name, id, energy] of cases) {
    const match = referenceMealFood(name, null, 100)
    assert.equal(match?.reference.fdcId, id, name)
    assert.equal(match?.nutrition.calories, energy, name)
  }
  assert.equal(referenceMealFood('الدجاج المشوي', null, 100)?.nutrition.carbs, 0)
  assert.deepEqual(mealFoodOptions('الخضار المشكلة', 100).slice(0, 3).map((option) => option.reference.fdcId), [170472,170142,170471])
  assert.ok(mealFoodOptions('كفتة', 100).some(({ reference }) => reference.fdcId === 172544))
  assert.ok(mealFoodOptions('kebab', 100).some(({ reference }) => reference.fdcId === 2706730))
  assert.equal(referenceMealFood('حمص منكه', null, 100)?.reference.dataset, 'FNDDS 2021–2023')
  for (const name of ['حمص', 'برغر', 'خضار', 'خضار مشكلة', 'كباب', 'بيض']) assert.equal(referenceMealFood(name, null, 100), null)
  assert.equal(referenceMealFood('بيض مشوي', 'raw egg', 100), null)
  let calls = 0
  const meal = await analyzeFoodImage({ ...input, grams: 120 }, { key: 'test', fetcher: async () => {
    calls++
    return reply({ status:'ok', name:'برغر', parts:[{name:'برغر', grams:null}], calories:999 })
  } })
  assert.equal(calls, 1)
  assert.equal(meal.components[0].grams, 120)
  assert.equal(meal.components[0].nutrition, undefined)
  assert.equal(meal.calories, undefined)
})

test('keeps usable parts when another quantity or component is missing', async () => {
  const value = await analyzeFoodImage({ name: 'فلافل مع ليمون', grams: null, preparation: '' }, {
    key: 'test-only',
    fetcher: async () => reply({ status: 'ok', name: 'Falafel plate', parts: [
      { name: 'fried falafel', preparation: 'fried', grams: 100 },
      { name: 'lemon wedge', grams: 20 },
      { name: 'حمص', grams: null },
      null,
    ] }),
  })
  assert.equal(value.name, 'الوجبة المحلّلة')
  assert.equal(value.components[0].name, 'فلافل')
  assert.equal(value.components[0].reference?.fdcId, 172455)
  assert.equal(value.components[1].reference?.fdcId, 167746)
  assert.equal(value.components[2].nutrition, undefined)
  assert.equal(value.components[3].name, 'مكوّن يحتاج إلى تحديد')
})

test('hybrid uses one model request, prefers USDA, and declines unsupported estimates', async () => {
  let calls = 0
  const result = await analyzeFoodImage({ ...input, preparation:'بيض مقلي وطبق خضار مشكلة مشوية' }, {
    key:'test-only',
    fetcher:async (_url, request) => {
      calls++
      assert.match(JSON.parse(request.body).messages[0].content, /estimate:null/)
      return reply({status:'ok',name:'وجبة اختبار',parts:[
        {name:'بيض مقلي',grams:100,estimate:[400,10,10,35]},
        {name:'خضار مشكلة مشوية',grams:50,estimate:[68,2,6,4]},
        {name:'مكون غير معروف',grams:100,estimate:[100,5,20,0]},
        {name:'كفتة مشوية',grams:100,estimate:[100,5,null,0]},
        {name:'كباب مجهول النوع',grams:100,estimate:null},
        {name:'خبز محمص بالثوم',grams:70,estimate:[0,0,0,0]},
      ]})
    },
  })
  const [egg, vegetables, unknown, invalid, missing, zeroFill] = result.components
  assert.equal(calls,1)
  assert.equal(egg.reference.fdcId,173423)
  assert.equal(egg.nutrition.calories,196)
  assert.equal(egg.aiEstimate,undefined)
  assert.deepEqual(vegetables.nutrition,{calories:34,protein:1,carbs:3,fat:2})
  assert.equal(vegetables.reference,undefined)
  assert.equal(vegetables.aiEstimate.per100g.calories,68)
  for(const part of [unknown, invalid, missing, zeroFill]) assert.equal(part.nutrition,undefined)
})

test('keeps verified weights from the description and flags inferred amounts', async () => {
  const result = await analyzeFoodImage({ ...input, preparation:'بيض مقلي ١٠٠ غ، صدر دجاج مشوي ۰٫۲ كغ، خس' }, {
    key:'test-only',
    fetcher:async () => reply({status:'ok',name:'وجبة اختبار',parts:[
      { name:'بيض مقلي', grams:80, quantityQuote:'بيض مقلي ١٠٠ غ' },
      { name:'صدر دجاج مشوي', grams:180, quantityQuote:'صدر دجاج مشوي ۰٫۲ كغ' },
      { name:'خس', grams:35, quantityQuote:'خس ٦٠ غ' },
    ]}),
  })
  assert.deepEqual(result.components.map(({ grams, quantitySource }) => [grams,quantitySource]),
    [[100,'specified'],[200,'specified'],[35,'estimated']])
  assert.equal(result.components[0].nutrition.calories,196)
  assert.equal(result.components[1].nutrition.calories,302)
})
