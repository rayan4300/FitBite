export type Profile = {
  age: number
  height: number
  weight: number
  sex: 'male' | 'female'
  activity: number
  goal: 'maintain' | 'lose' | 'gain'
  preferences: string
  allergies: string
}

export type Nutrition = { calories: number; protein: number; carbs: number; fat: number }
export type MealInput = { name: string; preparation: string; grams: number | null; image: File | null }
export type VisionEstimate = Nutrition & { id: string; name: string; grams: number; foods: string[]; components?: import('./intake').LoggedComponent[]; referenced?: boolean }
export type Meal = Nutrition & { id: string; name: string; grams: number; date: string; source: 'demo' | 'verified'; type?: import('./intake').MealType; link?: import('./intake').PlanLink }
export const mealSlotLabels = {
  breakfast: 'الفطور',
  morningSnack: 'سناك صباحي',
  lunch: 'الغداء',
  eveningSnack: 'سناك مسائي',
  dinner: 'العشاء',
} as const

export type MealSlot = keyof typeof mealSlotLabels
export type MealPreferences = { mainMeals: 1 | 2 | 3; snacks: 0 | 1 | 2 }
export type DayPlan = { weekday: number; meals: { slot: MealSlot; name: string }[] }
export type MealPlan = { source: 'demo' | 'personalized'; days: DayPlan[] }

export const macroLabels = { protein: 'البروتين', carbs: 'الكربوهيدرات', fat: 'الدهون' } as const
export const goals = { maintain: 'المحافظة على الوزن', lose: 'خفض الوزن', gain: 'زيادة الكتلة' }
