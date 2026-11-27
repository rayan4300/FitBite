import { StrictMode, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Activity, CalendarDays, Camera, ChartNoAxesColumnIncreasing, CircleUserRound, ClipboardList, CookingPot, Flame, ImagePlus, Leaf, Menu, House, PencilLine, ArrowLeft, LoaderCircle, CircleCheck, Info, Utensils, X, Moon, Sun, Eye, EyeOff } from 'lucide-react'
import '@fontsource-variable/tajawal/400.css'
import '@fontsource-variable/tajawal/500.css'
import '@fontsource-variable/tajawal/700.css'
import '@fontsource-variable/tajawal/800.css'
import '@fontsource-variable/tajawal/900.css'
import './styles.css'
import { goals, macroLabels, mealSlotLabels, type Meal, type MealPlan, type MealPreferences, type Nutrition, type Profile, type VisionEstimate } from './domain'
import { DailyProgress, MealLog } from './MealLog'
import { AnalysisResult, componentIncomplete, initialReview, mealTotals, type Reviewed } from './AnalysisResult'
import { arabicNumber } from './numberFormat'
import { useCalendarDay, accountTimezone, mealTypes, originalPhoto, sumIntake, todaysMeals, type MealType, type PhotoRecord } from './intake'
import { createNutritionRepository } from './services/supabase'
import { useAccount } from './services/useAccount'
import type { MealPlanner } from './services/contracts'
import { SmartMealPlans } from './SmartMealPlans'
import { NutritionAssistant, useNutritionAssistant } from './NutritionAssistant'
import { requestFoodVision } from './services/foodVision'
import { fetchNutritionTargets } from './services/nutrition'
import { demoAgents, sampleTarget } from './services/demo'

const routes = [
  { path: '/', title: 'الرئيسية', icon: House },
  { path: '/dashboard', title: 'لوحة التحكم', icon: ChartNoAxesColumnIncreasing },
  { path: '/analysis', title: 'تحليل الوجبة', icon: Camera },
  { path: '/plans', title: 'الخطط الغذائية', icon: CalendarDays },
  { path: '/history', title: 'سجل الوجبات', icon: ClipboardList },
  { path: '/profile', title: 'الملف الشخصي', icon: CircleUserRound },
]
const number = arabicNumber(3)
const date = new Intl.DateTimeFormat('ar-SA', { dateStyle: 'medium', calendar: 'gregory' })

function Brand() {
  return <Link className="brand" to="/" aria-label="FitBite الرئيسية"><span className="brand-mark"><Leaf size={22} /></span><b dir="ltr">Fit<span>Bite</span></b></Link>
}

function Header({ signedIn }: { signedIn: boolean }) {
  const [open, setOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const [dark, setDark] = useState(() => localStorage.getItem('fitbite-theme') === 'dark')
  function toggleTheme() {
    const next = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    localStorage.setItem('fitbite-theme', next)
    setDark(!dark)
  }

  return <header className="topbar" onKeyDown={(event) => {
    if (event.key === 'Escape' && open) { setOpen(false); menuButton.current?.focus() }
  }}><div className="shell nav-wrap">
    <Brand />
    <button ref={menuButton} className="menu-toggle" type="button" aria-controls="main-navigation"
      aria-expanded={open} aria-label={open ? 'إغلاق القائمة' : 'فتح القائمة'} onClick={() => setOpen(!open)}>
      {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
    </button>
    <nav id="main-navigation" aria-label="القائمة الرئيسية" className={open ? 'navigation open' : 'navigation'}>
      {routes.map(({ path, title, icon: Icon }) => <NavLink end={path !== '/profile'} key={path} to={path} onClick={() => setOpen(false)}>
        <Icon size={18} aria-hidden="true" />{title}
      </NavLink>)}
    </nav>
    <div className="nav-actions">
      <button type="button" className="theme-toggle" aria-label={dark ? 'الوضع الفاتح' : 'الوضع الداكن'} onClick={toggleTheme}>{dark ? <Sun size={20} aria-hidden="true" /> : <Moon size={20} aria-hidden="true" />}</button>
      <Link className="btn btn-outline nav-action" to={signedIn ? '/profile' : '/login'} onClick={() => setOpen(false)}>{signedIn ? 'حسابي' : 'تسجيل الدخول'}</Link>
    </div>
  </div></header>
}

function Landing({ signedIn }: { signedIn: boolean }) {
  const profilePath = signedIn ? '/profile' : '/setup'
  const features = [
    { icon: Camera, color: 'orange', title: 'تحليل الوجبة', text: 'أضف صورة أو وصفًا لوجبتك وشاهد تقدير مكوناتها وقيمها الغذائية.', path: '/analysis', action: 'حلّل وجبة' },
    { icon: ClipboardList, color: 'green', title: 'سجل الوجبات', text: 'راجع الوجبات التي حفظتها حسب اليوم، مع تفاصيل كل وجبة وصورتها إن أضفتها.', path: '/history', action: 'افتح السجل' },
    { icon: CalendarDays, color: 'green', title: 'خطط غذائية اختيارية', text: 'استكشف اقتراحات لبقية اليوم أو لأسبوع. لا تُضاف الوجبات المقترحة تلقائيًا إلى سجل ما أكلته.', path: '/plans', action: 'استكشف الخطط' },
  ]
  const steps = [
    { icon: CircleUserRound, title: 'أكمل بياناتك الشخصية', text: 'أضف بياناتك وتفضيلاتك لتظهر في ملفك الشخصي.' },
    { icon: Camera, title: 'حلّل وجبتك', text: 'أضف صورة، أو اكتب وصفًا لما أكلت، أو استخدمهما معًا.' },
    { icon: PencilLine, title: 'راجع النتيجة واحفظها', text: 'القيم تقديرية. صحّح المكونات أو الكميات إذا لزم الأمر، ثم أكّد الحفظ.' },
    { icon: ClipboardList, title: 'تابع وجباتك المسجّلة', text: 'ارجع إلى سجل الوجبات أو لوحة التحكم لمراجعة ما حفظته.' },
    { icon: CalendarDays, title: 'استكشف الخطط عند الحاجة', text: 'استخدم اقتراحات الخطط إذا أردت أفكارًا لوجبات قادمة.' },
  ]
  return <>
    <section className="hero shell">
      <div className="hero-copy">
        <h1>كُل بذكاء،<br /><em>تمرّن بقوة.</em></h1>
        <p>حلّل وجبتك بالذكاء الاصطناعي باستخدام صورة أو وصف أو كليهما. راجع المكونات والقيم الغذائية المقدّرة قبل حفظ الوجبة في سجلك.</p>
        <div className="flex flex-wrap gap-3">
          <Link className="btn btn-primary" to="/analysis"><Camera size={19} aria-hidden="true" /> ابدأ تحليل وجبتك</Link>
          <a className="btn btn-outline" href="#how-it-works">كيف يعمل الموقع؟</a>
        </div>
        <Link className="text-link" to={signedIn ? '/dashboard' : profilePath}>{signedIn ? 'لوحة التحكم' : 'ابدأ كزائر'}</Link>
      </div>
      <div className="hero-visual">
        <img src="/hero.jpg" alt="طبق خضار طازجة ومكونات متنوعة" />
      </div>
    </section>
    <section id="how-it-works" className="shell home-guide" aria-labelledby="guide-title">
      <h2 id="guide-title">كيف يعمل FitBite؟</h2>
      <ol className="guide-steps">{steps.map(({ icon: Icon, title, text }, index) => <li key={title}>
        <span className={index === 1 ? 'glyph orange' : 'glyph green'}><Icon size={20} aria-hidden="true" /></span>
        <h3>{title}</h3><p>{text}</p>
      </li>)}</ol>
    </section>
    <section className="features" aria-labelledby="features-title"><div className="shell">
      <h2 id="features-title">أدوات FitBite</h2>
      <div className="feature-grid">{features.map(({ icon: Icon, color, title, text, path, action }) => <Link to={path} className="card feature" key={path}>
        <span className={'glyph ' + color}><Icon size={23} aria-hidden="true" /></span>
        <h3>{title}</h3><p>{text}</p>
        <span className="btn btn-outline feature-action">{action}<ArrowLeft size={17} aria-hidden="true" /></span>
      </Link>)}</div>
    </div></section>
  </>
}

function Footer() {
  return <footer><div className="shell footer-content">
    <Brand />
    <nav aria-label="روابط التذييل" className="footer-links">{routes.map(({ path, title }) =>
      <Link key={path} to={path}>{title}</Link>)}</nav>
  </div></footer>
}

function Page({ title, description, children, action }: { title: string; description?: string; children: ReactNode; action?: ReactNode }) {
  return <section className="shell page"><div className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{action}</div>{children}</section>
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}

function Account({ signup, account }: { signup: boolean; account: ReturnType<typeof useAccount> }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const { client, session, status } = account
  const [showPassword, setShowPassword] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client || busy) return
    const fields = new FormData(event.currentTarget)
    const credentials = { email: String(fields.get('email')).trim(), password: String(fields.get('password')) }
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const result = signup
        ? await client.auth.signUp({ ...credentials, options: { emailRedirectTo: window.location.origin + '/login' } })
        : await client.auth.signInWithPassword(credentials)
      if (result.error) {
        const messages: Record<string, string> = {
          invalid_credentials: 'تحقق من البريد الإلكتروني وكلمة المرور.',
          email_not_confirmed: 'أكّد بريدك الإلكتروني قبل تسجيل الدخول.',
          over_email_send_rate_limit: 'تعذّر إرسال رسالة الآن. حاول مجددًا لاحقًا.',
          weak_password: 'اختر كلمة مرور أقوى.',
          email_address_not_authorized: 'إرسال رسائل التأكيد لهذا العنوان غير متاح حاليًا.',
        }
        setError(messages[result.error.code ?? ''] ?? 'تعذّر إكمال العملية. تحقق من البيانات وحاول مجددًا.')
      } else if (result.data.session) {
        navigate('/dashboard', { replace: true })
      } else {
        setMessage('إذا كان البريد مؤهلًا للتسجيل، ستصلك رسالة لتأكيد الحساب قبل تسجيل الدخول.')
      }
    } catch {
      setError('تعذّر الاتصال بخدمة الحسابات. حاول مجددًا.')
    } finally {
      setBusy(false)
    }
  }

  return <Page title={signup ? 'إنشاء حساب' : 'تسجيل الدخول'}>
    <div className="card form-card account">
      <span className="glyph green"><CircleUserRound /></span>
      <h2>{signup ? 'حساب جديد' : 'مرحبًا بك في FitBite'}</h2>
      {status === 'loading' && <p role="status">جارٍ الاتصال بخدمة الحسابات…</p>}
      {status === 'error' && <p role="alert" className="notice">خدمة الحسابات غير متاحة حاليًا. يمكنك المتابعة كزائر.</p>}
      {session ? <Link className="btn btn-primary" to="/profile">انتقل إلى حسابك</Link> : <>
        {status === 'ready' && <form className="grid w-full gap-4" onSubmit={submit}>
          <Field label="البريد الإلكتروني"><input dir="ltr" name="email" type="email" autoComplete="email" required /></Field>
          <Field label="كلمة المرور"><span className="flex items-center gap-2"><input className="min-w-0 flex-1" dir="ltr" name="password" type={showPassword ? 'text' : 'password'} autoComplete={signup ? 'new-password' : 'current-password'} minLength={signup ? 8 : undefined} required />
            <button type="button" className="theme-toggle" aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={20} /> : <Eye size={20} />}</button></span></Field>
          {error && <p role="alert" className="notice">{error}</p>}
          {message && <p role="status" className="notice">{message}</p>}
          <button className="btn btn-primary justify-self-start" disabled={busy}>{busy ? 'جارٍ الإرسال…' : signup ? 'إنشاء الحساب' : 'تسجيل الدخول'}</button>
        </form>}
        <Link className="btn btn-outline" to="/setup">المتابعة كزائر</Link>
        <Link className="text-link" to={signup ? '/login' : '/signup'}>{signup ? 'تسجيل الدخول' : 'إنشاء حساب'}</Link>
      </>}
    </div>
  </Page>
}

function Setup({ profile, target, token, onSave }: {
  profile: Profile | null; target: Nutrition | null; token?: string; onSave: (profile: Profile) => Promise<void>
}) {
  const assistant = useNutritionAssistant(token)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    const data = new FormData(event.currentTarget)
    setLoading(true)
    setError('')
    try {
      await onSave({
        age: Number(data.get('age')), height: Number(data.get('height')), weight: Number(data.get('weight')),
        sex: data.get('sex') as Profile['sex'], activity: Number(data.get('activity')), goal: data.get('goal') as Profile['goal'],
        preferences: String(data.get('preferences')).trim(), allergies: String(data.get('allergies')).trim(),
      })
      void assistant.explain(true)
    } catch (error) {
      setError(error instanceof Error && error.name === 'Error'
        ? error.message
        : 'تعذّر الاتصال بخدمة حساب الاحتياج. حاول مرة أخرى.')
    } finally {
      setLoading(false)
    }
  }
  return <Page title="بياناتك الغذائية" description="أدخل بياناتك لحساب تقدير يومي للسعرات والمغذيات. الحاسبة مخصصة للبالغين.">
    <form className="card form-card" onSubmit={submit}>
      <div className="form-grid">
        <Field label="العمر (سنة)"><input name="age" type="number" min="18" max="120" defaultValue={profile?.age} required /></Field>
        <Field label="الطول (سم)"><input name="height" type="number" min="100" max="250" step="0.1" defaultValue={profile?.height} required /></Field>
        <Field label="الوزن (كغ)"><input name="weight" type="number" min="30" max="350" step="0.1" defaultValue={profile?.weight} required /></Field>
        <Field label="الجنس"><select name="sex" defaultValue={profile?.sex ?? ''} required><option value="" disabled>اختر الجنس</option><option value="male">ذكر</option><option value="female">أنثى</option></select></Field>
        <Field label="مستوى النشاط"><select name="activity" defaultValue={profile?.activity ?? '1.55'}><option value="1.2">قليل الحركة</option><option value="1.375">خفيف</option><option value="1.55">متوسط</option><option value="1.725">مرتفع</option><option value="1.9">مرتفع جدًا</option></select></Field>
        <Field label="الهدف الغذائي"><select name="goal" defaultValue={profile?.goal ?? 'maintain'}>{Object.entries(goals).map(([key, value]) => <option key={key} value={key}>{value}</option>)}</select></Field>
        <Field label="التفضيلات الغذائية"><input name="preferences" defaultValue={profile?.preferences} placeholder="مثال، وجبات نباتية" maxLength={200} /></Field>
        <Field label="الحساسية الغذائية"><input name="allergies" defaultValue={profile?.allergies} placeholder="مثال، حساسية المكسرات" maxLength={200} /></Field>
      </div>
      {error && <p role="alert" className="notice">{error}</p>}
      {token && <p>بعد الحفظ تُرسل الأهداف الغذائية والتفضيلات والحساسية إلى Groq لتوليد الشرح.</p>}
      <button className="btn btn-primary" disabled={loading}>{loading ? 'جارٍ حساب الاحتياج…' : 'احسب احتياجي'}</button>
    </form>
    {target && <>
      <section className="results" aria-labelledby="nutrition-results-heading">
        <div className="section-heading">
          <h2 id="nutrition-results-heading">احتياجك اليومي التقديري</h2>
          <Link className="text-link" to="/dashboard">عرض لوحة التحكم</Link>
        </div>
        <Metrics values={target} />
      </section>
      <NutritionAssistant assistant={assistant} calculating={loading} />
    </>}
  </Page>
}

function Metrics({ values, consumed }: { values: Nutrition | null; consumed?: Nutrition }) {
  return <div className="metrics">
    <div className="card metric calorie"><span className="glyph orange"><Flame size={21} /></span><span>السعرات الحرارية</span><strong>{values ? number.format(values.calories) : 'غير متاح'}</strong>{consumed && <small>المسجّل {number.format(consumed.calories)} سعرة</small>}</div>
    {(Object.keys(macroLabels) as (keyof typeof macroLabels)[]).map((key) => <div className="card metric" key={key}><span className="glyph green"><Activity size={21} /></span><span>{macroLabels[key]}</span><strong>{values ? <>{number.format(values[key])} <small>غ</small></> : 'غير متاح'}</strong>{consumed && <small>المسجّل {number.format(consumed[key])} غ</small>}</div>)}
  </div>
}

function Dashboard({ target, meals, timezone, day }: { target: Nutrition | null; meals: Meal[]; timezone: string; day: string }) {
  const today = todaysMeals(meals, timezone, day)
  return <Page title="لوحة التحكم" description="تابع احتياجك والوجبات التي سجلت تناولها اليوم.">
    <p>{new Intl.DateTimeFormat('ar-SA', { dateStyle: 'full', calendar: 'gregory', timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'))}</p>
    <Link className="btn btn-primary justify-self-start" to="/analysis">أضف وجبة</Link>
    {target ? <DailyProgress target={target} consumed={sumIntake(today)} />
      : <p className="notice">أدخل بياناتك الغذائية لحساب الهدف اليومي. <Link className="text-link" to="/profile">الملف الشخصي</Link></p>}
    <div className="section-heading"><h2>الوجبات المتناولة اليوم</h2><Link className="text-link" to="/history">عرض السجل</Link></div>
    <MealLog meals={today} timezone={timezone} />
  </Page>
}

function Analysis({ onSave, token }: {
  onSave: (meal: PhotoRecord, file: File | null) => Promise<void>; token?: string
}) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [result, setResult] = useState<VisionEstimate | null>(null)
  const [reviewed, setReviewed] = useState<Reviewed | null>(null)
  const [editing, setEditing] = useState(false)
  const totals = reviewed ? mealTotals(reviewed.components) : null
  const estimatedQuantities = reviewed?.components.some(({ quantitySource }) => quantitySource === 'estimated')
  const savingRequest = useRef(false)
  const [recordType, setRecordType] = useState<MealType>('breakfast')
  const suggested = useLocation().state as { name?: string; description?: string } | null
  const [checkEnergy, setCheckEnergy] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [showSuccess, setShowSuccess] = useState(false)
  const resultsSection = useRef<HTMLElement>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  const navigate = useNavigate()

  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!result) return
    const frame = window.requestAnimationFrame(() => {
      const section = resultsSection.current
      if (!section) return
      const navHeight = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0
      section.style.scrollMarginTop = (navHeight + 12) + 'px'
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      section.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'instant' : 'smooth' })
    })
    const timer = window.setTimeout(() => setShowSuccess(false), 4500)
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer) }
  }, [result])
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || pending.current || saving) return
    const data = new FormData(event.currentTarget)
    if (!file && !String(data.get('name')).trim() && !String(data.get('preparation')).trim()) {
      setError('أضف صورة أو اكتب وصف الوجبة.'); return
    }
    const grams = String(data.get('grams')).trim()
    const controller = new AbortController()
    pending.current = controller
    setResult(null)
    setShowSuccess(false)
    setEditing(false)
    setError('')
    setSaveError('')
    setAnalyzing(true)
    try {
      const estimate = await requestFoodVision({
        image: file, name: String(data.get('name')).trim(),
        preparation: String(data.get('preparation')).trim(), grams: grams ? Number(grams) : null,
      }, token, controller.signal)
      if (controller.signal.aborted) return
      setReviewed(initialReview(estimate))
      setShowSuccess(true)
      setResult(estimate)
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'تعذّر تحليل الوجبة.')
    } finally {
      pending.current = null
      setAnalyzing(false)
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!result || !reviewed || !totals || editing || savingRequest.current || !token) return
    const { name, components } = reviewed
    const { calories, protein, carbs, fat, grams } = totals
    const estimatedEnergy = 4 * (protein + carbs) + 9 * fat
    if (Math.abs(calories - estimatedEnergy) > Math.max(45, estimatedEnergy * .22) && !checkEnergy) {
      setCheckEnergy(true)
      return
    }
    savingRequest.current = true
    setSaving(true)
    setSaveError('')
    try {
      await onSave({ id: result.id, name, type: recordType, components,
        analysis: { manual: reviewed.manual, estimated: true }, grams, calories, protein, carbs, fat }, file)
      navigate('/history')
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'تعذّر حفظ الوجبة. حاول مرة أخرى.')
    } finally {
      savingRequest.current = false
      setSaving(false)
    }
  }

  return <Page title="تحليل الوجبة" description="أضف صورة أو وصفًا للوجبة أو استخدمهما معًا لتقدير الكميات والقيم الغذائية.">
    <p className="notice">تُرسل الصورة أو الوصف إلى خدمة التحليل. يمكنك مراجعة تقديرات الوزن والمغذيات وتعديلها قبل الحفظ.</p>
    <form className="card form-card" onSubmit={submit} onChange={() => { setResult(null); setShowSuccess(false); setSaveError(''); setCheckEnergy(false) }} aria-busy={analyzing}>
      <label className="upload">{file && preview ? <img src={preview} alt="معاينة صورة الوجبة" /> : <ImagePlus size={32} />}<span>{file ? 'تغيير صورة الوجبة' : 'اختر صورة الوجبة'}</span><small>JPEG أو PNG أو WebP حتى ١٠ ميغابايت</small>
        <input aria-label="صورة الوجبة" type="file" accept="image/jpeg,image/png,image/webp" disabled={analyzing || saving} onChange={(event) => {
          const selected = event.target.files?.[0]
          if (selected && (!['image/jpeg', 'image/png', 'image/webp'].includes(selected.type) || selected.size > 10 * 1024 * 1024)) {
            event.target.value = ''
            setFile(null)
            setPreview('')
            setError('اختر صورة بإحدى الصيغ المدعومة وبحجم لا يتجاوز 10 ميغابايت.')
            return
          }
          setFile(selected ?? null)
          setPreview('')
          setError('')
        }} />
      </label>
      <div className="form-grid">
        <Field label="اسم الوجبة (اختياري)"><input name="name" defaultValue={suggested?.name ?? ''} maxLength={80} disabled={analyzing || saving} placeholder="مثال، دجاج وأرز" /></Field>
        <Field label="الكمية المعروفة (غ، اختياري)"><input name="grams" type="number" min="1" max="5000" disabled={analyzing || saving} /></Field>
      </div>
      <Field label="وصف الوجبة وطريقة الطهي"><textarea name="preparation" defaultValue={suggested?.description ?? ''} rows={3} maxLength={300} disabled={analyzing || saving} placeholder="مثال، دجاج مشوي بقليل من الزيت" /></Field>
      {error && <p role="alert" className="notice">{error}</p>}
      {token ? <button className="btn btn-primary" disabled={analyzing || saving}>{analyzing ? <><LoaderCircle className="analysis-spinner" size={20} aria-hidden="true" /> جارٍ تحليل الوجبة…</> : 'حلّل الوجبة'}</button> : <Link className="btn btn-primary" to="/login">سجّل الدخول لتحليل الوجبة</Link>}
    </form>
    {analyzing && <p role="status" className="sr-only">جارٍ تحليل الوجبة…</p>}
    <div role="status" className={showSuccess ? 'analysis-success card' : 'sr-only'}>
      {showSuccess && <><CircleCheck size={21} aria-hidden="true" />تم تحليل الوجبة بنجاح</>}
    </div>
    {result && reviewed && <section ref={resultsSection} className="results">
      <div className="section-heading"><h2>{reviewed.name} · {reviewed.manual ? 'نتيجة مراجعة' : 'النتيجة التقديرية'}</h2></div>
      <Metrics values={totals ?? (reviewed.components.some((part) => !componentIncomplete(part)) ? sumIntake(reviewed.components.filter((part) => !componentIncomplete(part)).map((part) => part.nutrition!)) : null)} />
      {estimatedQuantities && <aside className="analysis-info" aria-label="ملاحظة عن الكميات">
        <Info size={20} aria-hidden="true" />
        <p>الكميات التي لم تحددها في الوصف تقديرية بناءً على تحليل الذكاء الاصطناعي، ويمكنك تعديلها من قائمة المكونات لتحسين دقة النتيجة.</p>
      </aside>}
      {!totals && <p className="notice" role="status"><strong>النتيجة غير مكتملة. الأرقام الظاهرة تخص المكونات المكتملة فقط.</strong> {reviewed.components.some(componentIncomplete) ? ' أكمل بيانات: ' + reviewed.components.filter(componentIncomplete).map(({ name }) => name).join('، ') + '.' : ' راجع مجموع الكميات.'}</p>}
      {reviewed.components.some(({ aiEstimate }) => aiEstimate) && <p>يتضمن الإجمالي قيمًا غذائية تقديرية بالذكاء الاصطناعي لبعض المكونات.</p>}
      <AnalysisResult key={result.id} value={reviewed} token={token} onEditing={setEditing} disabled={saving} onChange={(value) => {
        setReviewed(value); setCheckEnergy(false)
      }} />
      <form className="card form-card" onSubmit={save}>
        {checkEnergy && <p className="notice" role="status">هناك فرق ملحوظ بين السعرات والطاقة المقدّرة من الماكروز. راجع الأرقام أو تابع لاعتماد تقديرك.</p>}
        <Field label="نوع الوجبة"><select value={recordType} disabled={saving} onChange={(event) => {
          setRecordType(event.target.value as MealType)
        }}>{Object.entries(mealTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        {saveError && <p role="alert" className="notice">{saveError}</p>}
        <button className="btn btn-primary" disabled={saving || editing || !totals}>{saving ? 'جارٍ التنفيذ…' : 'أضف إلى وجبات اليوم'}</button>
      </form>
    </section>}
  </Page>
}

const weekdays = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']

function Plans({ profile, planner }: { profile: Profile | null; planner: MealPlanner }) {
  const [weekly, setWeekly] = useState(false)
  const [day, setDay] = useState(() => new Date().getDay())
  const [preferences, setPreferences] = useState<MealPreferences>({ mainMeals: 3, snacks: 2 })
  const [plan, setPlan] = useState<MealPlan | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    let active = true
    void planner.generate({ profile, preferences }).then(
      (result) => { if (active) { setPlan(result); setStatus('ready') } },
      () => { if (active) setStatus('error') },
    )
    return () => { active = false }
  }, [planner, profile, preferences])

  const days = plan?.days ?? []
  const selectedDays = weekly ? days : days.filter(({ weekday }) => weekday === day)

  return <Page title="الخطط الغذائية" description="اختر عدد الوجبات الرئيسية والسناكات لكل يوم، واعرض يومًا واحدًا أو الأسبوع كاملًا.">
    <div className="card plan-controls">
      <div className="segments" role="group" aria-label="مدة الخطة">
        <button type="button" aria-pressed={!weekly} onClick={() => setWeekly(false)}>يومية</button>
        <button type="button" aria-pressed={weekly} onClick={() => setWeekly(true)}>أسبوعية</button>
      </div>
      {!weekly && <Field label="اليوم"><select value={day} onChange={(event) => setDay(Number(event.target.value))}>
        {[6, 0, 1, 2, 3, 4, 5].map((weekday) => <option key={weekday} value={weekday}>{weekdays[weekday]}</option>)}
      </select></Field>}
      <Field label="الوجبات الرئيسية يوميًا"><select value={preferences.mainMeals} onChange={(event) => {
        setStatus('loading')
        setPreferences({ ...preferences, mainMeals: Number(event.target.value) as MealPreferences['mainMeals'] })
      }}>
        <option value={1}>وجبة واحدة</option><option value={2}>وجبتان</option><option value={3}>ثلاث وجبات</option>
      </select></Field>
      <Field label="السناكات يوميًا"><select value={preferences.snacks} onChange={(event) => {
        setStatus('loading')
        setPreferences({ ...preferences, snacks: Number(event.target.value) as MealPreferences['snacks'] })
      }}>
        <option value={0}>بدون سناكات</option><option value={1}>سناك واحد</option><option value={2}>سناكان</option>
      </select></Field>
    </div>
    <div aria-live="polite" className="plan-results">
      {status === 'loading' && <p>جارٍ تحميل الخطة…</p>}
      {status === 'error' && <p className="notice">تعذّر تحميل الخطة. غيّر عدد الوجبات أو السناكات للمحاولة مجددًا.</p>}
      {status === 'ready' && <>
        {plan?.source === 'demo' && <p className="notice">هذه أمثلة ثابتة للزائر. عدد الوجبات والسناكات يغيّر ما يظهر منها فقط. سجّل الدخول لإنشاء خطة تراعي بياناتك الغذائية.</p>}
        {selectedDays.length ? <div className={weekly ? 'plan-grid' : 'plan-grid single'}>
          {selectedDays.map(({ weekday, meals }) => <article className="card plan" key={weekday}>
            <h2><CalendarDays size={22} aria-hidden="true" /> {weekdays[weekday]}</h2>
            <ol>{meals.map(({ slot, name }) => {
              const snack = slot === 'morningSnack' || slot === 'eveningSnack'
              return <li key={slot}><span className={snack ? 'glyph orange' : 'glyph green'}>
                {snack ? <Leaf size={18} aria-hidden="true" /> : <Utensils size={18} aria-hidden="true" />}
              </span><div><small>{mealSlotLabels[slot]}</small><strong>{name}</strong></div></li>
            })}</ol>
          </article>)}
        </div> : <p>لا توجد وجبات متاحة لهذا العرض.</p>}
      </>}
    </div>
  </Page>
}

function ProfilePage({ profile, target, account, loadError, loading, onSave }: { profile: Profile | null; target: Nutrition | null; onSave: (profile: Profile) => Promise<void>; account: ReturnType<typeof useAccount>; loadError: boolean; loading: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [foodNotice, setFoodNotice] = useState('')
  const savedFood = (account.session?.user.user_metadata?.foodSettings ?? {}) as { excluded?: string; pantry?: string }
  async function saveFood(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile || !account.client || busy) return
    const form = new FormData(event.currentTarget)
    setBusy(true); setError(''); setFoodNotice('')
    try {
      const { error } = await account.client.auth.updateUser({ data: { foodSettings: {
        excluded: String(form.get('excluded')).trim(), pantry: String(form.get('pantry')).trim(),
      } } })
      if (error) throw error
      await onSave({ ...profile, preferences: String(form.get('preferred')).trim(), allergies: String(form.get('allergies')).trim() })
      setFoodNotice('تم حفظ التفضيلات الغذائية.')
    } catch { setError('تعذّر إكمال حفظ التفضيلات. راجع الحقول وحاول مجددًا.') }
    finally { setBusy(false) }
  }
  async function saveTimezone() {
    if (!account.client || busy) return
    setBusy(true); setError('')
    try {
      const { error } = await account.client.auth.updateUser({ data: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } })
      if (error) throw error
    } catch { setError('تعذّر حفظ المنطقة الزمنية.') }
    finally { setBusy(false) }
  }
  async function signOut() {
    if (!account.client || busy) return
    setBusy(true)
    setError('')
    try {
      const { error } = await account.client.auth.signOut({ scope: 'local' })
      if (error) throw error
    } catch {
      setError('تعذّر تسجيل الخروج. حاول مجددًا.')
    } finally {
      setBusy(false)
    }
  }
  const details = profile && [
    ['العمر', number.format(profile.age) + ' سنة'], ['الطول', number.format(profile.height) + ' سم'], ['الوزن', number.format(profile.weight) + ' كغ'],
    ['الجنس', profile.sex === 'male' ? 'ذكر' : 'أنثى'], ['مستوى النشاط', ({ 1.2: 'قليل الحركة', 1.375: 'خفيف', 1.55: 'متوسط', 1.725: 'مرتفع', 1.9: 'مرتفع جدًا' })[profile.activity]],
    ['الهدف الغذائي', goals[profile.goal]],
  ]
  return <Page title="الملف الشخصي" description={account.session ? "بياناتك الغذائية مرتبطة بحسابك." : "وضع الزائر. بياناتك متاحة حتى تعيد تحميل الصفحة أو تغلقها."} action={<Link className="btn btn-primary" to={account.session ? '/profile/edit' : '/setup'}>{profile ? 'تعديل البيانات' : 'إدخال البيانات'}</Link>}>
    <div className="card form-card"><h2>بياناتي الأساسية</h2>{loading ? <p role="status">جارٍ تحميل الملف…</p> : loadError ? <p role="alert" className="notice">تعذّر تحميل الملف الشخصي.</p> : details ? <dl className="form-grid profile-details">{details.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : <p>لم تُضف بياناتك الغذائية بعد.</p>}
    </div>
    <section className="grid gap-3"><h2>احتياجاتي اليومية</h2>{target ? <Metrics values={target} /> : <p>احسب احتياجك من بياناتك الأساسية.</p>}</section>
    {account.session && profile && <form className="card form-card" onSubmit={saveFood}><h2>تفضيلاتي الغذائية</h2>
      <Field label="الأطعمة المفضلة"><input name="preferred" defaultValue={profile.preferences} maxLength={220} /></Field>
      <Field label="الأطعمة غير المرغوبة"><input name="excluded" defaultValue={savedFood.excluded} maxLength={220} /></Field>
      <Field label="الحساسيات الغذائية"><input name="allergies" defaultValue={profile.allergies} maxLength={220} /></Field>
      <Field label="المكونات المتوفرة"><textarea name="pantry" defaultValue={savedFood.pantry} maxLength={300} /></Field>
      <button className="btn btn-primary" disabled={busy}>حفظ التفضيلات</button>{foodNotice && <p role="status">{foodNotice}</p>}
    </form>}
    <div className="card form-card">{account.session ? <><p>المنطقة الزمنية للحساب: <bdi>{accountTimezone(account.session.user.user_metadata?.timezone)}</bdi></p><button className="btn btn-outline" onClick={saveTimezone} disabled={busy}>استخدم المنطقة الزمنية لهذا الجهاز</button><button className="btn btn-outline" onClick={signOut} disabled={busy}>{busy ? 'جارٍ تسجيل الخروج…' : 'تسجيل الخروج'}</button>{error && <p role="alert" className="notice">{error}</p>}</> : <Link className="text-link" to="/login">تسجيل الدخول</Link>}
    </div>
  </Page>
}

function App() {
  const account = useAccount()
  return <FitBite key={account.session?.user.id ?? 'guest'} account={account} />
}

function FitBite({ account }: { account: ReturnType<typeof useAccount> }) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [target, setTarget] = useState<Nutrition | null>(null)
  const [meals, setMeals] = useState<Meal[]>([])
  const owner = account.session?.user.id
  const client = account.client
  const timezone = accountTimezone(account.session?.user.user_metadata?.timezone)
  const day = useCalendarDay(timezone)
  const foodSettings = (account.session?.user.user_metadata?.foodSettings ?? {}) as { excluded?: string; pantry?: string }
  const repository = useMemo(() => client && owner ? createNutritionRepository(client, owner, timezone) : null, [client, owner, timezone])
  const [dataStatus, setDataStatus] = useState<'loading' | 'ready' | 'error'>(owner ? 'loading' : 'ready')
  const [reload, setReload] = useState(0)
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  useEffect(() => {
    if (!repository) return
    let active = true
    void Promise.all([repository.loadProfile(), repository.listMeals()]).then(([data, savedMeals]) => {
      if (!active) return
      setProfile(data.profile)
      setTarget(data.target)
      setMeals(savedMeals)
      setDataStatus('ready')
    }).catch(() => { if (active) setDataStatus('error') })
    return () => { active = false }
  }, [repository, reload])

  function withAccountData(content: ReactNode) {
    if (account.status === 'loading' || dataStatus === 'loading') return <Page title="جارٍ تحميل البيانات"><p role="status">يرجى الانتظار…</p></Page>
    if (dataStatus === 'error') return <Page title="تعذّر تحميل بيانات الحساب"><button className="btn btn-primary justify-self-start" onClick={() => {
      setDataStatus('loading')
      setReload((current) => current + 1)
    }}>أعد المحاولة</button></Page>
    return content
  }

  async function saveProfile(next: Profile) {
    const nextTarget = await fetchNutritionTargets(next)
    try { await repository?.saveProfile(next, nextTarget) }
    catch { throw new Error('تعذّر حفظ بياناتك الغذائية. حاول مرة أخرى.') }
    setProfile(next)
    setTarget(nextTarget)
  }

  async function refreshMeals() {
    if (repository) setMeals(await repository.listMeals())
  }

  async function savePhoto(meal: PhotoRecord, file: File | null) {
    if (!repository) throw new Error('سجّل الدخول لحفظ الوجبة.')
    await repository.recordPhoto(meal, file ? await originalPhoto(file) : undefined)
    await refreshMeals()
  }

  return <><Header key={pathname} signedIn={Boolean(owner)} /><main id="main"><Routes>
    <Route path="/" element={<Landing signedIn={Boolean(owner)} />} />
    <Route path="/login" element={<Account key="login" signup={false} account={account} />} />
    <Route path="/signup" element={<Account key="signup" signup account={account} />} />
    <Route path="/setup" element={withAccountData(owner ? <Navigate to="/profile" replace /> : <Setup profile={profile} target={target} onSave={saveProfile} />)} />
    <Route path="/profile/edit" element={withAccountData(<Setup profile={profile} target={target} token={account.session?.access_token} onSave={saveProfile} />)} />
    <Route path="/dashboard" element={withAccountData(<Dashboard target={target} meals={meals} timezone={timezone} day={day} />)} />
    <Route path="/analysis" element={withAccountData(<Analysis onSave={savePhoto} token={account.session?.access_token} />)} />
    <Route path="/plans" element={withAccountData(account.session ? <Page title="الخطط الغذائية" description="استكشف اقتراحات اختيارية. لا تُضاف وجبات الخطة تلقائيًا إلى سجل الوجبات.">
      <SmartMealPlans token={account.session.access_token} meals={meals} timezone={timezone} today={day} preferences={{ preferred: profile?.preferences, ...foodSettings }} />
    </Page> : <Plans profile={profile} planner={demoAgents.planning} />)} />
    <Route path="/history" element={withAccountData(<Page title="سجل الوجبات" description={owner ? 'الوجبات المحفوظة في حسابك.' : 'الوجبات التي أضفتها خلال الجلسة الحالية.'} action={<Link className="btn btn-primary" to="/analysis">إضافة وجبة اليوم</Link>}><MealLog meals={meals} timezone={timezone} today={day} loadDetails={repository?.mealDetails} remove={repository ? async (id) => {
      await repository.removeMeal(id); setMeals((current) => current.filter((meal) => meal.id !== id))
    } : undefined} /></Page>)} />
    <Route path="/profile" element={<ProfilePage target={target} onSave={saveProfile} profile={dataStatus === 'ready' ? profile : null} account={account} loadError={dataStatus === 'error'} loading={dataStatus === 'loading' || account.status === 'loading'} />} />
    <Route path="*" element={<Page title="الصفحة غير موجودة"><Link to="/" className="btn btn-primary">العودة للرئيسية</Link></Page>} />
  </Routes></main><Footer /></>
}

document.documentElement.dataset.theme = localStorage.getItem('fitbite-theme') === 'dark' ? 'dark' : 'light'
createRoot(document.getElementById('root')!).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>)