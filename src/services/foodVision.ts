import type { MealInput, VisionEstimate } from '../domain'

async function prepareImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  try {
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('تعذّر تجهيز الصورة.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.8)
  } finally {
    bitmap.close()
  }
}

export async function requestFoodVision({ image, name, preparation, grams }: MealInput, token: string, signal: AbortSignal): Promise<VisionEstimate> {
  let encoded
  try { encoded = image ? await prepareImage(image) : null }
  catch { throw new Error('تعذّر قراءة الصورة. اختر صورة صالحة وحاول مرة أخرى.') }
  let response
  try {
    response = await fetch('/api/meals/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ image: encoded, name, preparation, grams }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
    })
  } catch {
    throw new Error('تعذّر الاتصال بخدمة التحليل. حاول مرة أخرى.')
  }
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) {
    const message = result?.error ?? 'خدمة تحليل الوجبات غير متاحة مؤقتًا.'
    const retry = Date.parse(result?.retryAfter)
    const time = Number.isFinite(retry)
      ? new Intl.DateTimeFormat('ar-SA', { dateStyle: 'short', timeStyle: 'medium', calendar: 'gregory' }).format(retry)
      : ''
    throw new Error(time ? message + ' أعد المحاولة بعد ' + time + '.' : message)
  }
  return result
}
