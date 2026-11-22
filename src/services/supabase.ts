import type { SupabaseClient } from '@supabase/supabase-js'
import type { Meal, MealSlot, Nutrition, Profile } from '../domain'
import { localDay, slotType, type LoggedComponent, type MealType, type PhotoRecord, type PlanLink } from '../intake'
import type { NutritionRepository } from './contracts'

export async function connectSupabase(signal: AbortSignal) {
  const response = await fetch('/api/auth/config', { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
  if (!response.ok) throw new Error('إعدادات الحسابات غير متاحة.')
  const { url, publishableKey } = await response.json()
  if (typeof url !== 'string' || typeof publishableKey !== 'string') {
    throw new Error('إعدادات الحسابات غير صالحة.')
  }
  const { createClient } = await import('@supabase/supabase-js')
  if (signal.aborted) throw signal.reason
  return createClient(url, publishableKey)
}

export function createNutritionRepository(client: SupabaseClient, owner: string, timezone: string) {
  async function record(id: string, type: MealType, link?: PlanLink, photo?: string, values?: PhotoRecord) {
    const { error } = await client.rpc('record_consumed_meal', {
      p_id: id, p_type: type, p_timezone: timezone,
      p_day: link?.day ?? null, p_plan_id: link?.planId ?? null, p_slot: link?.slot ?? null, p_photo: photo ?? null, p_values: values ?? null,
    })
    if (error) throw new Error(error.message.includes('MEAL_ALREADY_RECORDED') ? 'هذه الوجبة المخططة مسجّلة بالفعل.'
      : error.code === 'PGRST202' ? 'يلزم تهيئة تسجيل الوجبات في قاعدة البيانات.'
      : error.message.includes('PLAN_MEAL_UNAVAILABLE') ? 'الوجبة المخططة غير متاحة اليوم.' : 'تعذّر تسجيل الوجبة.')
  }
  const repository = {
    async loadProfile() {
      const { data, error } = await client.from('profiles')
        .select('age,height,weight,sex,activity,goal,preferences,allergies,nutrition_targets(calories,protein,carbs,fat)')
        .eq('user_id', owner).maybeSingle()
      if (error) throw error
      if (!data) return { profile: null, target: null }
      const { nutrition_targets, ...profile } = data
      const target = Array.isArray(nutrition_targets) ? nutrition_targets[0] : nutrition_targets
      return { profile: profile as Profile, target: (target ?? null) as Nutrition | null }
    },
    async saveProfile(profile, target) {
      const { error } = await client.rpc('save_nutrition_profile', { p_profile: profile, p_target: target })
      if (error) throw error
    },
    async listMeals() {
      const meals: Meal[] = []
      const pageSize = 250
      for (let offset = 0; ; offset += pageSize) {
        const columns = 'id,name,grams,eaten_at,source,calories,protein,carbs,fat'
        const current = await client.from('meals')
          .select('id,name,grams,eaten_at,source,calories,protein,carbs,fat,meal_type,plan_id,plan_day,plan_slot')
          .eq('user_id', owner).order('eaten_at', { ascending: false }).order('id', { ascending: false })
          .range(offset, offset + pageSize - 1)
        const { data, error } = current.error?.code === '42703'
          ? await client.from('meals').select(columns)
            .eq('user_id', owner).order('eaten_at', { ascending: false }).order('id', { ascending: false })
            .range(offset, offset + pageSize - 1)
          : current
        if (error) throw error
        const rows = data as unknown as (Meal & { eaten_at: string; meal_type?: MealType; plan_id?: string; plan_day?: string; plan_slot?: MealSlot })[]
        meals.push(...rows.map(({ eaten_at, meal_type, plan_id, plan_day, plan_slot, ...meal }) => ({
          ...meal, date: eaten_at, type: meal_type, link: plan_id && plan_day && plan_slot ? { planId: plan_id, day: plan_day, slot: plan_slot } : undefined,
        })))
        if (rows.length < pageSize) return meals
      }
    },
    async removeMeal(id: string) {
      const { error } = await client.from('meals').delete().eq('user_id', owner).eq('id', id)
      if (error) throw error
    },
    recordPhoto(meal: PhotoRecord, photo: string | undefined, link?: PlanLink) {
      return record(meal.id, meal.type, link, photo, meal)
    },
    recordPlanned(id: string, link: PlanLink) {
      return record(id, slotType(link.slot), link)
    },
    async matchingPlans(type: MealType): Promise<PlanLink[]> {
      const day = localDay(new Date(), timezone)
      const { data, error } = await client.from('meal_plans').select('id,plan')
        .eq('user_id', owner).contains('plan', { days: [{ date: day }] }).order('created_at', { ascending: false })
      if (error) throw error
      return data.flatMap(({ id, plan }) => (plan.days?.find((item: { date: string }) => item.date === day)?.meals ?? [])
        .filter(({ slot }: { slot: MealSlot }) => slotType(slot) === type)
        .map(({ slot, name }: { slot: MealSlot; name: string }) => ({ planId: id, day, slot, name })))
    },
    async mealDetails(id: string) {
      const meal = await client.from('meals').select('components,analysis').eq('user_id', owner).eq('id', id).maybeSingle()
      if (meal.error?.code === '42703') return { components: [], analysis: null, photo: null }
      if (meal.error) throw meal.error
      const image = await client.from('meal_images').select('data_url').eq('user_id', owner).eq('meal_id', id).maybeSingle()
      if (image.error) throw image.error
      const photo = image.data?.data_url
      return { components: (meal.data?.components ?? []) as LoggedComponent[], analysis: meal.data?.analysis,
        photo: typeof photo === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(photo) ? photo : null }
    },
  } satisfies NutritionRepository & Record<string, unknown>
  return repository
}
