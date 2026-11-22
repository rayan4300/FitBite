import { ServiceError } from './service-error.mjs'

export async function accountRequest(config, authorization, url, init = {}) {
  try {
    return await fetch(url, {
      ...init,
      headers: { ...init.headers, apikey: config.publishableKey, Authorization: authorization },
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    throw new ServiceError(503, 'تعذّر الاتصال بخدمة الحسابات. حاول مرة أخرى.')
  }
}

export async function verifyAccount(config, authorization) {
  if (!config) throw new ServiceError(503, 'خدمة الحسابات غير متاحة مؤقتًا.')
  if (!/^Bearer [\w.-]+$/.test(authorization ?? '')) throw new ServiceError(401, 'سجّل الدخول لاستخدام هذه الخدمة.')
  const response = await accountRequest(config, authorization, new URL('/auth/v1/user', config.url))
  if (response.status === 401 || response.status === 403) throw new ServiceError(401, 'انتهت الجلسة. سجّل الدخول مجددًا.')
  if (!response.ok) throw new ServiceError(503, 'تعذّر التحقق من جلسة الحساب. حاول مرة أخرى.')
  const user = await response.json().catch(() => null)
  if (!user?.id || user.is_anonymous) throw new ServiceError(401, 'سجّل الدخول بحسابك لاستخدام هذه الخدمة.')
  return user.id
}

export async function loadNutritionProfile(config, authorization, owner) {
  const url = new URL('/rest/v1/profiles', config.url)
  url.searchParams.set('select', 'age,height,weight,sex,activity,goal,preferences,allergies,nutrition_targets(calories,protein,carbs,fat)')
  url.searchParams.set('user_id', 'eq.' + owner)
  url.searchParams.set('limit', '1')
  const response = await accountRequest(config, authorization, url)
  if (response.status === 401 || response.status === 403) throw new ServiceError(401, 'انتهت الجلسة. سجّل الدخول مجددًا.')
  if (!response.ok) throw new ServiceError(503, 'تعذّر قراءة بياناتك الغذائية المحفوظة. حاول مرة أخرى.')
  const rows = await response.json().catch(() => null)
  if (!Array.isArray(rows)) throw new ServiceError(503, 'تعذّر قراءة بياناتك الغذائية المحفوظة.')
  if (!rows.length) throw new ServiceError(409, 'احسب احتياجك أولًا ليتمكن المساعد من شرح نتائجك.')
  const { nutrition_targets, ...profile } = rows[0]
  const savedTargets = Array.isArray(nutrition_targets) ? nutrition_targets[0] : nutrition_targets
  return { ...profile, savedTargets }
}
