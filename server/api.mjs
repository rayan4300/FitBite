import { createServer } from 'node:http'
import { estimateNutrition, NutritionInputError } from './agents/nutrition.mjs'

import { readPublicAuthConfig } from './auth-config.mjs'
import { localizedFoodName, mealFoodOptions, referenceMealFood } from './agents/meal-food-reference.mjs'
import { analyzeFoodImage, maxImageBytes } from './agents/food-vision.mjs'
import { verifyAccount, loadNutritionProfile, accountRequest } from './account-context.mjs'
import { runNutritionAnalyst } from './agents/nutrition-analyst.mjs'
import { ServiceError } from './service-error.mjs'
import { createPlannerHandlers } from './planner-route.mjs'

const maxNutritionBodyBytes = 4096
const maxVisionBodyBytes = Math.ceil(maxImageBytes / 3) * 4 + 4096

function json(response, status, body, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

export function createApiHandler({ authConfig = readPublicAuthConfig(), analyze = analyzeFoodImage, verifySession = verifyAccount, loadProfile = loadNutritionProfile, assist = runNutritionAnalyst } = {}) {
  const planner = createPlannerHandlers({ verifySession, loadProfile })
  return async (request, response) => {
    const path = request.url?.split('?')[0]
    if (path === '/api/health' && request.method === 'GET') return json(response, 200, { status: 'ok' })
    if (path === '/api/auth/config' && request.method === 'GET') {
      return authConfig
        ? json(response, 200, authConfig)
        : json(response, 503, { error: 'خدمة الحسابات غير متاحة.' })
    }
    const mealDay = path === '/api/meals/validate-day'
    const vision = path === '/api/meals/analyze'
    const assistant = path === '/api/nutrition/assistant'
    const plan = path === '/api/plans'
    const editMeal = path === '/api/plans/meal'
    const planSummary = path === '/api/plans/context'
    if (plan && request.method === 'DELETE') {
      try {
        const id = new URL(request.url, 'http://localhost').searchParams.get('id')
        return json(response, 200, await planner.remove(authConfig, request.headers.authorization, id, true))
      } catch (error) {
        return json(response, error instanceof ServiceError ? error.status : 500, {
          error: error instanceof ServiceError ? error.message : 'تعذّر حذف الخطة. حاول مجددًا.',
        })
      }
    }
    if ((plan || planSummary) && request.method === 'GET') {
      try {
        const params = new URL(request.url, 'http://localhost').searchParams
        const offset = params.get('offset') ?? '0'
        if (!planSummary && (!/^\d{1,6}$/.test(offset))) throw new ServiceError(422, 'صفحة الخطط غير صالحة.')
        const result = planSummary
          ? await planner.summary(authConfig, request.headers.authorization, params.get('timezone'))
          : await planner.list(authConfig, request.headers.authorization, Number(offset))
        return json(response, 200, result)
      } catch (error) {
        return json(response, error instanceof ServiceError ? error.status : 500, {
          error: error instanceof ServiceError ? error.message : 'تعذّر تحميل الخطط الغذائية.',
        })
      }
    }
    if (planSummary) return json(response, 405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'GET' })
    if (!mealDay && !vision && !assistant && !plan && !editMeal && path !== '/api/nutrition/estimate') return json(response, 404, { error: 'المسار غير متاح.' })
    if (request.method !== 'POST') return json(response, 405, { error: 'طريقة الطلب غير مدعومة.' }, { Allow: 'POST' })
    if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return json(response, 415, { error: 'نوع المحتوى المطلوب هو JSON.' })
    }

    const maxBodyBytes = vision ? maxVisionBodyBytes : (plan || editMeal) ? 128 * 1024 : assistant ? 32 * 1024 : maxNutritionBodyBytes
    const chunks = []
    let bytes = 0
    try {
      // Keep the stream open long enough to send a 413 on oversized requests.
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length
        if (bytes > maxBodyBytes) {
          request.resume()
          return json(response, 413, { error: 'حجم الطلب أكبر من الحد المسموح.' }, { Connection: 'close' })
        }
        chunks.push(chunk)
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (mealDay) {
        const authorization = request.headers.authorization
        await verifySession(authConfig, authorization)
        const url = new URL('/rest/v1/rpc/fitbite_account_timezone', authConfig.url)
        const remote = await accountRequest(authConfig, authorization, url, { method: 'POST' })
        if (!remote.ok) throw new ServiceError(503, 'تعذّر التحقق من يوم الحساب. يلزم تفعيل إعداد التسجيل.')
        const timeZone = await remote.json()
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
        if (input?.day !== today) throw new ServiceError(422, 'يمكن تسجيل وجبات الخطة المخصصة لليوم فقط.')
        return json(response, 200, { today })
      }
      if (editMeal) return json(response, 200, await planner.editMeal(authConfig, request.headers.authorization, input))
      if (plan) return json(response, 200, await planner.create(authConfig, request.headers.authorization, { ...input, action: input?.action ?? 'preview' }))
      if (vision) {
        await verifySession(authConfig, request.headers.authorization)
        if (input?.lookup === true) {
          const { name, grams, preparation } = input
          if (typeof name !== 'string' || !name.trim() || name.length > 80 || !Number.isInteger(grams) || grams < 1 || grams > 5000) {
            return json(response, 422, { error: 'أدخل اسم المكوّن والكمية وطريقة الطهي ضمن الاسم عند معرفتها.' })
          }
          const match = referenceMealFood(name, null, grams, typeof preparation === 'string' ? preparation.slice(0, 60) : undefined)
          return json(response, 200, match ? { ...match, label: localizedFoodName(name, '') } : { options: mealFoodOptions(name, grams) })
        }
        return json(response, 200, await analyze(input))
      }
      if (assistant) {
        const owner = await verifySession(authConfig, request.headers.authorization)
        const profile = await loadProfile(authConfig, request.headers.authorization, owner)
        return json(response, 200, await assist(profile, input))
      }
      return json(response, 200, estimateNutrition(input))
    } catch (error) {
      if (request.aborted || response.destroyed) return
      if (error instanceof ServiceError) return json(response, error.status, { error: error.message, retryAfter: error.retryAfter })
      if (error instanceof SyntaxError) return json(response, 400, { error: 'صيغة JSON غير صحيحة.' })
      if (error instanceof NutritionInputError) return json(response, 422, { error: error.message })
      return json(response, 500, { error: vision ? 'تعذّر تحليل الوجبة.' : assistant ? 'تعذّر الاتصال بالمساعد.' : (plan || editMeal) ? 'تعذّر تحديث الخطة الغذائية.' : 'تعذّر حساب الاحتياج الغذائي.' })
    }
  }
}

export function createApiServer(options) {
  return createServer({ requestTimeout: 15000 }, createApiHandler(options))
}
