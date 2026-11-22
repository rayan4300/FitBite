import { type MealSlot } from '../domain'
import type { NutritionAgents } from './contracts'

const dishes = [
  ['شوفان بالتوت', 'دجاج مشوي مع الأرز والخضار', 'سلطة حمص وخيار'],
  ['بيض وخبز الحبوب الكاملة', 'سلمون مع البطاطس', 'شوربة عدس'],
  ['زبادي مع موز وشوفان', 'أرز مع اللحم والخضار', 'سلطة تونة'],
  ['توست بالأفوكادو', 'معكرونة بالدجاج', 'سلطة فاصوليا'],
  ['شوفان بالتفاح والقرفة', 'سمك مشوي مع البرغل', 'شوربة خضار'],
  ['لبنة مع خيار وخبز', 'دجاج بالفرن مع البطاطس', 'سلطة عدس'],
  ['بيض مع طماطم', 'أرز بالحمص والخضار', 'لفائف دجاج وخس'],
]
const snacks = [
  ['زبادي بالتوت', 'تفاح مع زبدة اللوز'],
  ['كمثرى طازجة', 'جزر مع الحمص'],
  ['تمر مع زبادي', 'فشار بقليل من الملح'],
  ['برتقال ولبن', 'حمص محمّص'],
  ['موز مع طحينة', 'خيار مع جبن قريش'],
  ['عنب مع مكعبات الجبن', 'توست بزبدة الفول السوداني'],
  ['كيوي مع لبن', 'مكسرات غير مملّحة'],
]
const slots = ['breakfast', 'morningSnack', 'lunch', 'eveningSnack', 'dinner'] as const
const mainSlots = {
  1: ['lunch'],
  2: ['breakfast', 'lunch'],
  3: ['breakfast', 'lunch', 'dinner'],
} as const
const snackSlots = ['morningSnack', 'eveningSnack'] as const

export const sampleTarget = { calories: 2200, protein: 138, carbs: 248, fat: 73 }

export const demoAgents: NutritionAgents = {
  planning: {
    generate: async ({ preferences }) => {
      const included = new Set<MealSlot>([
        ...mainSlots[preferences.mainMeals], ...snackSlots.slice(0, preferences.snacks),
      ])
      return {
        source: 'demo',
        days: dishes.map(([breakfast, lunch, dinner], index) => {
          const [morningSnack, eveningSnack] = snacks[index]
          const names = { breakfast, morningSnack, lunch, eveningSnack, dinner }
          return {
            weekday: (index + 6) % 7,
            meals: slots.filter((slot) => included.has(slot)).map((slot) => ({ slot, name: names[slot] })),
          }
        }),
      }
    },
  },
}