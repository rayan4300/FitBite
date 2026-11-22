import { localizeDigits } from './numberFormat'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

type Message = { role: 'user' | 'assistant'; content: string }
type AssistantRequest = { mode: 'explain' } | { mode: 'chat'; messages: Message[] }

async function requestAssistant(input: AssistantRequest, token: string, signal: AbortSignal): Promise<string> {
  const response = await fetch('/api/nutrition/assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(input),
    signal: AbortSignal.any([signal, AbortSignal.timeout(75000)]),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || typeof result?.answer !== 'string') {
    const message = typeof result?.error === 'string' ? result.error : 'تعذّر الاتصال بمساعد FitBite الغذائي.'
    const retry = typeof result?.retryAfter === 'string' ? Date.parse(result.retryAfter) : NaN
    const time = Number.isFinite(retry)
      ? new Intl.DateTimeFormat('ar-SA', { dateStyle: 'short', timeStyle: 'medium', calendar: 'gregory' }).format(retry)
      : ''
    throw new Error(time ? message + ' أعد المحاولة بعد ' + time + '.' : message)
  }
  return localizeDigits(result.answer)
}

export function useNutritionAssistant(token?: string) {
  const pending = useRef<AbortController | null>(null)
  const [explanation, setExplanation] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState<'explain' | 'chat' | null>(null)
  const [error, setError] = useState('')

  useEffect(() => () => pending.current?.abort(), [])

  async function send(input: AssistantRequest) {
    if (!token || pending.current) return false
    const controller = new AbortController()
    pending.current = controller
    setLoading(input.mode)
    setError('')
    try {
      const answer = await requestAssistant(input, token, controller.signal)
      if (controller.signal.aborted) return false
      if (input.mode === 'explain') setExplanation(answer)
      else {
        const question = input.messages.at(-1)!
        setMessages((history) => [...history, question, { role: 'assistant', content: answer }])
      }
      return true
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(error instanceof Error && error.name === 'Error'
          ? error.message : 'تعذّر الاتصال بمساعد FitBite الغذائي. حاول مرة أخرى.')
      }
      return false
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setLoading(null)
      }
    }
  }

  function explain(reset = false) {
    if (reset) {
      pending.current?.abort()
      pending.current = null
      setLoading(null)
      setError('')
      setExplanation('')
      setMessages([])
    }
    return send({ mode: 'explain' })
  }

  function ask(question: string) {
    return send({ mode: 'chat', messages: [...messages.slice(-6).map((message) => ({ ...message, content: message.content.slice(0, 2400) })), { role: 'user', content: question }] })
  }

  return { signedIn: Boolean(token), explanation, messages, loading, error, explain, ask }
}

export function NutritionAssistant({ assistant, calculating }: { assistant: ReturnType<typeof useNutritionAssistant>; calculating: boolean }) {
  const [question, setQuestion] = useState('')
  const disabled = calculating || assistant.loading !== null

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled || !question.trim()) return
    if (await assistant.ask(question.trim())) setQuestion('')
  }

  return <section className="card form-card" aria-labelledby="nutrition-assistant-heading">
    <h2 id="nutrition-assistant-heading">مساعد FitBite الغذائي</h2>
    {assistant.signedIn ? <>
      <p>اسأل عن أهدافك المحسوبة وكيف تتصل بهدفك وتفضيلاتك الغذائية.</p>
      {assistant.explanation ? <p role="status" className="max-w-full whitespace-pre-wrap wrap-anywhere">{assistant.explanation}</p>
        : <button type="button" className="btn btn-outline" disabled={disabled} onClick={() => { void assistant.explain() }}>اشرح نتائجي</button>}
      {assistant.messages.length > 0 && <ol className="grid w-full gap-3" aria-label="محادثة المساعد" aria-live="polite">
        {assistant.messages.map(({ role, content }, index) => <li key={index} className="card p-3">
          <strong>{role === 'user' ? 'أنت' : 'مساعد FitBite'}</strong>
          <p className="whitespace-pre-wrap wrap-anywhere">{content}</p>
        </li>)}
      </ol>}
      {assistant.loading && <p role="status">{assistant.loading === 'explain' ? 'جارٍ إعداد شرح نتائجك…' : 'جارٍ إعداد الرد…'}</p>}
      {assistant.error && <p role="alert" className="notice">{assistant.error}</p>}
      <form className="grid w-full gap-3" onSubmit={submit}>
        <label className="field">سؤالك للمساعد
          <textarea rows={2} maxLength={600} value={question} disabled={disabled} required onChange={(event) => setQuestion(event.target.value)} placeholder="كيف ترتبط هذه الأهداف بهدف المحافظة على وزني؟" />
        </label>
        <button className="btn btn-primary justify-self-start" disabled={disabled || !question.trim()}>أرسل السؤال</button>
      </form>
    </> : <Link className="btn btn-outline" to="/login">سجّل الدخول لاستخدام المساعد</Link>}
  </section>
}
