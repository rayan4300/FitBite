import type { Meal, MealPlan, MealPreferences, Nutrition, Profile } from '../domain'

export interface NutritionRepository {
  loadProfile(): Promise<{ profile: Profile | null; target: Nutrition | null }>
  saveProfile(profile: Profile, target: Nutrition): Promise<void>
  listMeals(): Promise<Meal[]>
  removeMeal(id: string): Promise<void>
}

export interface MealPlanner {
  generate(request: { profile: Profile | null; preferences: MealPreferences }): Promise<MealPlan>
}

export interface NutritionAgents {
  planning: MealPlanner
}