import { useEffect, useState } from 'react'
import type { Meal, MealSlot, Nutrition } from './domain'

export const nutritionKeys = ['calories', 'protein', 'carbs', 'fat'] as const
export const mealTypes = { breakfast: 'فطور', lunch: 'غداء', dinner: 'عشاء', snack: 'سناك' } as const
export type MealType = keyof typeof mealTypes
export const slotType = (slot: MealSlot): MealType => slot === 'morningSnack' || slot === 'eveningSnack' ? 'snack' : slot
export const accountTimezone = (value: unknown): string => {
  if (typeof value === 'string') {
    try { return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone }
    catch { /* Use the project default for missing or invalid settings. */ }
  }
  return 'Asia/Riyadh'
}
export const localDay = (date = new Date(), timeZone = accountTimezone(undefined)) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
export function useCalendarDay(timezone: string) {
  const [day, setDay] = useState(() => localDay(new Date(), timezone))
  useEffect(() => {
    const tick = () => setDay(localDay(new Date(), timezone))
    tick()
    const timer = window.setInterval(tick, 1000)
    window.addEventListener('focus', tick)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick) }
  }, [timezone])
  return day
}
export const todaysMeals = (meals: Meal[], timezone: string, today = localDay(new Date(), timezone)) =>
  meals.filter((meal) => meal.source === 'verified' && localDay(new Date(meal.date), timezone) === today)
export function sumIntake(meals: Nutrition[]): Nutrition {
  return Object.fromEntries(nutritionKeys.map((key) => [key, Math.round(meals.reduce((sum, meal) => sum + meal[key], 0) * 10) / 10])) as Nutrition
}
export const nutritionGap = (target: number, consumed: number) => Math.round((target - consumed) * 10) / 10

export type LoggedComponent = { id: string; name: string; lookupName?: string; grams?: number; quantitySource?: 'estimated' | 'specified' | 'manual'; nutrition?: Nutrition; preparation?: string; manual?: boolean; aiEstimate?: { per100g: Nutrition }; reference?: { fdcId: number; description: string; per100g: Nutrition; dataset?: string } }
export type PlanLink = { planId: string; day: string; slot: MealSlot; name?: string }
export type PhotoRecord = Nutrition & { id: string; name: string; grams: number; type: MealType; components: LoggedComponent[]; analysis: unknown }
export async function originalPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('تعذّر قراءة الصورة.'))
    reader.onerror = () => reject(new Error('تعذّر قراءة الصورة.'))
    reader.readAsDataURL(file)
  })
}

