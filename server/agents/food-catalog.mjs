import base from './planner-foods.json' with { type: 'json' }
import records from './usda-sr-legacy.json' with { type: 'json' }

export const normalizeFood = (value) => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/[_-]+/g, ' ').trim()
const canonical = (text) => normalizeFood(text).replace(/^ال(?=\p{Script=Arabic})/u, '')

const recordsById = new Map(records.map((row) => [row[0], row]))
const extras = {
  cornFlakes: [174648, 'رقائق ذرة سادة (مرجع Ralston)', ['gluten']],
  fava: [173753, 'فول مطبوخ', ['legumes']],
  cottageCheese: [172182, 'جبن قريش قليل الدسم', ['dairy']],
  pasta: [169737, 'مكرونة مطبوخة', ['wheat', 'gluten']],
  beef: [171794, 'لحم بقري مفروم مطبوخ', ['meat']],
  wholeMilk: [171265, 'حليب كامل الدسم', ['dairy']],
  skimMilk: [171269, 'حليب خالي الدسم', ['dairy']],
}
const dataTags = {
  dairy: /\b(milk|cheese|yogurt|whey|butter|cream|kefir)\b/i,
  egg: /\beggs?\b/i,
  fish: /\b(fish|salmon|tuna|trout|cod|sardine|tilapia|anchov)/i,
  meat: /\b(chicken|beef|lamb|pork|turkey|veal|sausage|ham|duck|gelatin|bacon)\b/i,
  wheat: /\b(wheat|bread|pasta|couscous|semolina)\b/i,
  gluten: /\b(wheat|bread|pasta|barley|rye|oat|malt|semolina|couscous)/i,
  soy: /\b(soy|soya|soybean|tofu|edamame|tempeh)/i,
  nuts: /\b(almond|walnut|cashew|hazelnut|pistachio|pecan|macadamia|brazilnut)/i,
  peanut: /\bpeanuts?\b/i,
  sesame: /\b(sesame|tahini)\b/i,
  shellfish: /\b(shrimp|prawn|crab|lobster|clam|mussel|oyster|shellfish)/i,
  legumes: /\b(bean|lentil|chickpea|legume|pea|peanut|soy|tofu)/i,
}

function fromRow(row, name = row[1], tags) {
  const [fdcId, description, calories, protein, carbs, fat] = row
  const knownTags = tags ?? Object.keys(dataTags).filter((tag) => dataTags[tag].test(description))
  if (!tags && knownTags.some((tag) => tag === 'fish' || tag === 'shellfish')) knownTags.push('meat')
  return { name, description, fdcId, tags: knownTags, per100g: { calories, protein, carbs, fat } }
}

export const coreFoods = {
  ...base,
  ...Object.fromEntries(Object.entries(extras).map(([id, [fdc, name, tags]]) => [id, fromRow(recordsById.get(fdc), name, tags)])),
}
const coreIdByFdc = new Map(Object.entries(coreFoods).map(([id, food]) => [food.fdcId, id]))

export function catalogFood(id) {
  if (typeof id !== 'string') return null
  if (Object.hasOwn(coreFoods, id)) return coreFoods[id]
  const match = /^fdc:(\d+)$/u.exec(id)
  const record = match && recordsById.get(Number(match[1]))
  // One ID per source record makes shopping aggregation consistent.
  return record && !coreIdByFdc.has(record[0]) ? fromRow(record) : null
}

export const foodAliases = {
  rice: ['أرز', 'رز', 'أرز أبيض', 'white rice', 'cooked rice'], quinoa: ['كينوا'], oats: ['شوفان'],
  bread: ['خبز', 'خبز قمح', 'خبز قمح كامل', 'خبز القمح الكامل', 'توست', 'bread'], chicken: ['دجاج', 'صدر دجاج', 'دجاج مشوي', 'chicken breast'],
  salmon: ['سلمون', 'سمك سلمون'], egg: ['بيض', 'بيضة', 'eggs'],
  yogurt: ['زبادي', 'لبن زبادي', 'yogurt', 'yoghurt'], milk: ['حليب قليل الدسم', '2% milk'],
  lentils: ['عدس'], chickpeas: ['حمص'], beans: ['فاصوليا سوداء', 'black beans'], tofu: ['توفو'],
  banana: ['موز'], apple: ['تفاح'], orange: ['برتقال'], avocado: ['أفوكادو'], almond: ['لوز', 'almonds'],
  olive: ['زيت زيتون', 'olive oil'], potato: ['بطاطس', 'بطاطا'], sweetPotato: ['بطاطا حلوة', 'بطاطس حلوة', 'sweet potato'],
  tomato: ['طماطم', 'بندورة', 'tomatoes'], cucumber: ['خيار'], carrot: ['جزر', 'carrots'], broccoli: ['بروكلي'],
  cornFlakes: ['كورن فليكس', 'كورن فلكس', 'كورن فليكس سادة', 'كورن فليكس بدون سكر', 'رقائق الذرة', 'رقائق ذرة', 'corn flakes', 'cornflakes', 'corn flake'],
  fava: ['فول', 'fava beans', 'broad beans'], cottageCheese: ['جبن قريش', 'cottage cheese'],
  pasta: ['مكرونة', 'معكرونة', 'pasta'], beef: ['لحم بقري', 'لحم مفروم', 'ground beef'],
  wholeMilk: ['حليب كامل الدسم', 'whole milk'], skimMilk: ['حليب خالي الدسم', 'skim milk', 'nonfat milk'],
}
const variation = new Map([
  ['milk', ['milk', 'wholeMilk', 'skimMilk']], ['حليب', ['milk', 'wholeMilk', 'skimMilk']],
  ['chicken', ['chicken']], ['rice', ['rice']],
])
const exact = new Map(Object.entries(coreFoods).flatMap(([id, food]) =>
  [id, food.name, ...(foodAliases[id] ?? [])].map((value) => [canonical(value), id])))
const words = (s) => normalizeFood(s).match(/[a-z0-9]+/g) ?? []
const indexed = records.map(([fdc, description]) => {
  const tokens = words(description)
  return { id: coreIdByFdc.get(fdc) ?? 'fdc:' + fdc, tokens, tokenSet: new Set(tokens) }
})

export function splitFoodTerms(text) {
  const cleaned = text.trim()
  if (exact.has(canonical(cleaned)) || variation.has(canonical(cleaned))) return [cleaned]
  return cleaned.split(/[,،;؛+\n]+|\s+and\s+|\s+و\s*/iu).map((term) => term.trim()).filter(Boolean)
}

const broadPantry = new Map([
  ['مكسرات', { label: 'مكسرات', examples: 'مثل اللوز أو الجوز', ids: ['almond'] }],
  ['خضار', { label: 'خضار', examples: 'مثل الطماطم أو الخيار أو الجزر', ids: ['tomato', 'cucumber', 'carrot', 'broccoli'] }],
  ['خضروات', { label: 'خضار', examples: 'مثل الطماطم أو الخيار أو الجزر', ids: ['tomato', 'cucumber', 'carrot', 'broccoli'] }],
].map(([key, value]) => [canonical(key), value]))

export function pantryClarification(groups) {
  return 'حدّد نوع ' + groups.map(({ label, examples }) => label + ' (' + examples + ')').join('، ') + ' حتى نستخدم المكونات التي لديك.'
}

export function pantryTerms(text) {
  return [...new Set(String(text ?? '').trim().split(/[,،\n\r]+/u).flatMap((segment) => {
    const parts = segment.trim().split(/[^\S\r\n]{2,}/u)
    return parts.length > 1 && parts.every((part) => exact.has(canonical(part)) || variation.has(canonical(part)) || broadPantry.has(canonical(part))) ? parts : [segment]
  }).map((part) => {
    const key = canonical(part)
    return exact.get(key) ?? (variation.has(key) ? key : part.trim().replace(/\s+/g, ' '))
  }).filter(Boolean))]
}

export function pantryCatalogIds(text, chooseOne = false) {
  const terms = pantryTerms(text)
  const groups = terms.flatMap((term) => broadPantry.has(canonical(term)) ? [broadPantry.get(canonical(term))] : [])
  const ids = terms.flatMap((term) => exact.has(canonical(term)) || variation.has(canonical(term)) ? findCatalogFoods(term).slice(0, chooseOne ? 1 : undefined) : [])
  return {
    ids: [...new Set(ids)],
    unknown: terms.filter((term) => !exact.has(canonical(term)) && !variation.has(canonical(term)) && !broadPantry.has(canonical(term))),
    ...(groups.length && { groups }),
  }
}

export function findCatalogFoods(query) {
  const key = canonical(query)
  if (variation.has(key)) return variation.get(key)
  if (exact.has(key)) return [exact.get(key)]
  if (/\p{Script=Arabic}/u.test(key)) return []
  const tokens = words(key)
  if (!tokens.length || tokens.length > 8 || tokens.every((word) => word.length < 3)) return []
  return indexed.filter((row) => tokens.every((word) => row.tokenSet.has(word)))
    .map(({ id, tokens: candidate }) => ({
      id, score: (tokens.every((word, index) => candidate[index] === word) ? 15 : 0) -
        (candidate.length - tokens.length) - (candidate.includes('babyfood') ? 25 : 0),
    }))
    .sort((a, b) => b.score - a.score).slice(0, 7).map(({ id }) => id)
}

export function allowedSelection(ids, allowed) {
  return Array.isArray(ids) && ids.length >= 1 && ids.length <= 12 && new Set(ids).size === ids.length &&
    ids.every((id) => typeof id === 'string' && Object.hasOwn(allowed, id))
}

export function foodOptions(ids, allowed) {
  return ids.filter((id) => Object.hasOwn(allowed, id)).map((id) => {
    const { name, per100g, fdcId } = allowed[id]
    return { id, name, per100g, fdcId }
  })
}
