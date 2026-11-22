import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNutritionAnalyst } from './agents/nutrition-analyst.mjs'
import { mealAllocation, splitTarget } from './agents/meal-allocation.mjs'

const targets = { calories: 2291, protein: 143, carbs: 258, fat: 76 }
const profile = { age: 30, height: 175, weight: 75, sex: 'male', activity: 1.55,
  goal: 'maintain', preferences: 'نباتي', allergies: 'فول سوداني', savedTargets: targets }
const question = (content) => ({ mode: 'chat', messages: [{ role: 'user', content }] })
const completion = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })
const analyst = (draft, review = { allowed: true }) => {
  let turn = 0
  return createNutritionAnalyst({ key: 'fixture', fetcher: async () => completion(turn++ ? review : draft) })
}

test('equal and weighted distributions conserve every saved metric', () => {
  assert.deepEqual(splitTarget(143, [1, 1, 1]), [48, 48, 47])
  assert.deepEqual(splitTarget(143, [5000, 3000, 2000]), [71, 43, 29])
  for (const count of [1, 2, 3, 5, 12]) {
    const allocation = mealAllocation(targets, { count, metrics: Object.keys(targets) })
    for (const metric of Object.keys(targets)) {
      assert.equal(allocation.rows.reduce((sum, meal) => sum + meal.amounts[metric], 0), targets[metric])
    }
  }
  assert.throws(() => mealAllocation(targets, { count: 2, metrics: ['protein'], percentages: [60, 30] }), { status: 422 })
  assert.throws(() => mealAllocation(targets, { count: 2, metrics: ['unknown'] }), { status: 422 })
})

test('explains how the saved protein target was derived and answers the distribution part', async () => {
  const ask = analyst({
    answer: '',
    explainMetrics: ['protein'],
    allocation: { count: 3, metrics: ['protein'] },
    mealExamples: false,
  })
  const result = await ask(profile, question('ليش احتياجي 143 غ بروتين وكيف أوزعه على 3 وجبات؟'))
  assert.match(result.answer, /143 غ.*25٪.*4 سعرات/su)
  assert.doesNotMatch(result.answer, /Mifflin/u)
  assert.match(result.answer, /الفطور: 48 غ\s+• الغداء: 48 غ\s+• العشاء: 47 غ\s+المجموع: 143 غ/u)
  assert.deepEqual(result.allocation.totals, { protein: 143 })
  assert.equal(result.summary.targets.protein, 143)
  await assert.rejects(ask({ ...profile, savedTargets: null }, question('وزع البروتين')), { status: 409 })
})

test('retries rejected meal examples and only displays the reviewed alternative', async () => {
  const replies = [
    { answer: 'جرّب التوست بزبدة الفول السوداني.', mealExamples: true },
    { allowed: false },
    { answer: 'جرّب شوفانًا مع الموز أو خبزًا مع الأفوكادو.', mealExamples: true },
    { allowed: true },
  ]
  const ask = createNutritionAnalyst({ key: 'fixture', fetcher: async () => completion(replies.shift()) })
  const result = await ask(profile, question('اقترح علي أمثلة للفطور.'))
  assert.equal(replies.length, 0)
  assert.doesNotMatch(result.answer, /الفول السوداني/u)
  assert.match(result.answer, /الأفوكادو.*تقديرية/su)
})

test('keeps ordinary replies short, preserves safe examples, and labels their estimates', async () => {
  const long = 'البروتين يساعد في الحفاظ على العضلات. '.repeat(12)
  const rewritten = 'يساعد البروتين في الحفاظ على العضلات. كأمثلة نباتية، يمكنك اختيار شوربة العدس أو سلطة الحمص.'
  const ask = analyst({ answer: long, mealExamples: true }, { allowed: true, conciseAnswer: rewritten })
  const result = await ask(profile, question('اشرح لي أهمية البروتين وأعطني أمثلة نباتية'))
  assert.ok(result.answer.startsWith(rewritten))
  assert.match(result.answer, /تقديرية/u)
  assert.ok(result.answer.length < 180)
  await assert.rejects(analyst({ answer: long })(profile, question('ما فائدة البروتين؟')), { status: 502 })

  const detail = 'البروتين جزء من هدفك اليومي. يساعد على بناء الأنسجة. تختلف المصادر حسب تفضيلاتك. يمكنك تنويع مصادره. القيم تخص يومك بالكامل. يمكنك توزيعها على وجباتك.'
  const detailed = await analyst({ answer: detail })(profile, question('اشرح بالتفصيل'))
  assert.equal(detailed.answer, detail)
})
