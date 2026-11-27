import records from './usda-sr-legacy.json' with { type: 'json' }
import surveyFoods from './usda-fndds-meal-foods.json' with { type: 'json' }
import { coreFoods, foodAliases, normalizeFood, findCatalogFoods, catalogFood } from './food-catalog.mjs'
import { ingredientNutrition } from './planner-nutrition.mjs'
import { ServiceError } from '../service-error.mjs'

const rows = new Map([...surveyFoods, ...records].map((row) => [row[0], row]))
const surveyIds = new Set(surveyFoods.map(([id]) => id))
const clean = (name) => normalizeFood(name).replace(/(^|\s)ال(?=\p{Script=Arabic})/gu, '$1').replace(/ة/g, 'ه').replace(/ـ/g, '').replace(/\s+/g, ' ')
const exact = new Map([...surveyFoods, ...records].map(([id, description]) => [clean(description), id]))
for (const [id, food] of Object.entries(coreFoods)) {
  exact.set(clean(food.name), food.fdcId)
  for (const name of foodAliases[id] ?? []) exact.set(clean(name), food.fdcId)
}
const variants = [
  [167746, ['ليمون','ليمون طازج','ليمون نيء','شرائح ليمون','lemon','lemon wedge','raw lemon']],
  [167747, ['عصير ليمون','عصير ليمون طازج','lemon juice','fresh lemon juice']],
  [172455, ['فلافل','طعمية','فلافل مقلية','falafel','fried falafel']],
  [171287, ['بيض نيء','raw egg']], [173424, ['بيض مسلوق','boiled egg','hard boiled egg']],
  [173423, ['بيض مقلي','بيض قلي','بيض عيون','بيض عين','بيض بالعين','fried egg','sunny side up egg','pan fried egg']],
  [170026, ['بطاطس نيئة','raw potato']], [170438, ['بطاطس مسلوقة','boiled potato']],
  [170698, ['بطاطس مقلية','بطاطا مقلية','french fries','fried potatoes']],
  [171077, ['صدر دجاج نيء','raw chicken breast']], [171534, ['صدر دجاج مشوي','دجاج مشوي','grilled chicken breast','grilled skinless chicken breast']],
  [171078, ['صدر دجاج مقلي بدون تغليف','unbreaded fried chicken breast']],
  [171478, ['صدر دجاج مطهو على نار هادئة','stewed chicken breast']],
  [168877, ['أرز أبيض نيء','أرز نيء','رز نيء','raw white rice']],
  [168878, ['أرز أبيض مطبوخ','أرز مطبوخ','رز مطبوخ','cooked white rice']],
  [172454, ['حمص بالطحينة','حمص مهروس','hummus']], [173757, ['حبوب حمص مسلوقة','حمص مسلوق','boiled chickpeas']],
  [170693, ['برغر سادة','ساندويتش برغر لحم سادة','برغر لحم سادة','برجر لحم سادة','plain beef hamburger','plain beef burger']],
  [172796, ['خبز برغر','خبز برجر','خبز هامبرغر','hamburger bun','burger bun','plain hamburger roll']],
  [173414, ['جبن شيدر','جبنة شيدر','cheddar cheese','cheddar']],
  [171413, ['زيت زيتون','olive oil']],
  [170000, ['بصل','بصل نيء','onion','raw onion']],
  [170001, ['بصل مسلوق بدون ملح','boiled onion without salt']],
  [170471, ['خضار مشكلة مجمدة غير مطهوة','mixed frozen vegetables unprepared']],
  [170472, ['خضار مشكلة مسلوقة بدون ملح','خضروات مشكلة مسلوقة بدون ملح','boiled mixed vegetables without salt']],
  [170142, ['خضار مشكلة مسلوقة مع ملح','خضروات مشكلة مسلوقة مع ملح','boiled mixed vegetables with salt']],
  [172544, ['كباب لحم ضأن مفروم مشوي','كباب غنم مفروم مشوي','كفتة غنم مشوية','كفتة ضأن مشوية','grilled ground lamb kebab']],
  [172510, ['كباب مكعبات ضأن مشوي','كباب مكعبات لحم ضأن مشوي','كباب غنم مكعبات مشوي','grilled lean lamb cubes']],
  [2706730, ['شيش كباب بقري مع خضار بدون بطاطس','beef shish kabob with vegetables without potatoes']],
  [2706780, ['شيش كباب ضأن مع خضار بدون بطاطس','lamb shish kabob with vegetables without potatoes']],
  [2707403, ['حمص منكه','flavored hummus']],
  [169249, ['خس','خس أخضر','lettuce','green leaf lettuce']],
  [170457, ['طماطم','بندورة','tomato','tomatoes']],
]
for (const [id, names] of variants) for (const name of names) exact.set(clean(name), id)
// Preparation-dependent or composite generic labels require clarification.
for (const name of ['بيض','بيضه','eggs','egg','دجاج','صدر دجاج','chicken breast','chicken','بطاطس','بطاطا','potato','أرز','أرز أبيض','رز','rice','white rice','حمص','chickpeas','خبز','توست','bread']) exact.delete(clean(name))

const arabicLabels = new Map([...Object.values(coreFoods).map((food) => [food.fdcId, food.name]), ...variants.map(([id, names]) => [id, names[0]])])
export function localizedFoodName(name, fallback = 'مكوّن يحتاج إلى تسمية') {
  if (typeof name !== 'string') return fallback
  const candidate = name.trim()
  if (/\p{Script=Arabic}/u.test(candidate) && !/[A-Za-z]/.test(candidate)) return candidate.slice(0, 80)
  return arabicLabels.get(exact.get(clean(candidate))) ?? fallback
}

const suggestionGroups = [
  { name: /ليمون|lemon/u, choices: [[167746,'ليمون طازج بدون قشر'],[167747,'عصير ليمون طازج']] },
  { name: /خضار|خضروات|mixed vegetables/u, choices: [[170472,'خضار مشكلة مسلوقة بدون ملح'],[170142,'خضار مشكلة مسلوقة مع ملح'],[170471,'خضار مشكلة مجمدة غير مطهوة']] },
  { name: /كباب|كفته|kebab|kabob|kofta/u, choices: [[172544,'لحم ضأن مفروم مشوي'],[172510,'مكعبات ضأن مشوية'],[2706730,'شيش كباب بقري مع خضار بدون بطاطس'],[2706780,'شيش كباب ضأن مع خضار بدون بطاطس']] },
  { name: /^(بيض|egg|eggs)/u, choices: [[173423,'بيض مقلي'],[173424,'بيض مسلوق'],[171287,'بيض نيء']] },
  { name: /دجاج|chicken/u, choices: [[171534,'صدر دجاج مشوي'],[171077,'صدر دجاج نيء'],[171078,'صدر دجاج مقلي بدون تغليف']] },
  { name: /^(حمص|chickpeas|hummus)/u, choices: [[172454,'حمص مهروس بالطحينة'],[173757,'حبوب حمص مسلوقة']] },
]

export function mealFoodOptions(name, grams) {
  const key = clean(name)
  if (!key) return []
  const group = suggestionGroups.find(({ name }) => name.test(key))
  const terms = key.match(/[\p{L}\p{N}]+/gu) ?? []
  const matchingAliases = terms.length ? [...exact].filter(([alias]) =>
    terms.every((term) => alias.split(/[^\p{L}\p{N}]+/u).includes(term))).map(([, id]) => [id, variants.find(([fdc]) => fdc === id)?.[1][0]]) : []
  const english = findCatalogFoods(name).flatMap((id) => {
    const food = catalogFood(id)
    return food ? [[food.fdcId, food.name]] : []
  })
  const candidates = [...(group?.choices ?? []), ...matchingAliases, ...english]
  const seen = new Set()
  return candidates.filter(([id]) => !seen.has(id) && seen.add(id))
    .flatMap(([id, label]) => {
      const row = rows.get(id)
      const values = row && referenceValues(row, grams)
      const display = localizedFoodName(label, '') || arabicLabels.get(id)
      return values && display ? [{ ...values, label: display }] : []
    }).slice(0, 6)
}

export function referenceMealFood(name, lookupName, grams, preparation) {
  const named = clean(name)
  const prep = typeof preparation === 'string' ? clean(preparation) : ''
  const explicit = prep && !named.includes(prep) ? [clean(name + ' ' + prep), clean(prep + ' ' + name)] : []
  const id = [...explicit, named].map((key) => exact.get(key)).find(Boolean)
  // Only use an English equivalent supplied by the model when the Arabic label is
  // not a known ambiguous form and the reported preparation is compatible.
  const lookup = typeof lookupName === 'string' ? exact.get(clean(lookupName)) : undefined
  if (!id && (!lookup || /^(بيض|دجاج|صدر دجاج|بطاطس|بطاطا|ارز|رز|حمص|خبز|برغر|برجر|كباب|كفته|خضار|خضار مشكله|خضروات مشكله|mixed vegetables|kebab|kofta)$/u.test(named))) return null
  const row = rows.get(id ?? lookup)
  if (!row) return null
  const [, description] = row
  if (/(مقل|fried)/u.test(named+' '+prep) && !/fried|falafel/i.test(description)) return null
  if (/(مشو|grill)/u.test(named+' '+prep) && !/grilled|broiled|shish kabob/i.test(description)) return null
  if (/(ني[ءئ]|raw)/u.test(named+' '+prep) && !/raw/i.test(description)) return null
  if (/(مسلوق|boiled)/u.test(named+' '+prep) && !/boiled/i.test(description)) return null
  if (/(مطبوخ|مطهو|cooked)/u.test(named+' '+prep) && /raw/i.test(description)) return null
  return referenceValues(row, grams)
}

function referenceValues([fdcId, description, calories, protein, carbs, fat], grams) {
  const per100g = { calories, protein, carbs, fat }
  try {
    const nutrition = Object.fromEntries(Object.entries(ingredientNutrition({ fdcId, per100g }, grams))
      .map(([key, value]) => [key, Math.round(value * 10) / 10]))
    return { nutrition, reference: { fdcId, description, per100g, dataset: surveyIds.has(fdcId) ? 'FNDDS 2021–2023' : 'SR Legacy' } }
  } catch (error) { if (!(error instanceof ServiceError)) throw error; return null }
}
