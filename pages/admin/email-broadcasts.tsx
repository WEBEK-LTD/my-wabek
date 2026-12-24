import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AdminLayout from '@/components/layout/AdminLayout'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, BeakerIcon, CheckCircleIcon, EnvelopeIcon, ExclamationTriangleIcon, EyeIcon,
  PaperAirplaneIcon, SparklesIcon, StopCircleIcon, TrashIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import {
  Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, DataTable, EmptyState, Field, Input, Modal,
  PageHeader, ProgressBar, Select, Skeleton, StatusPill, Switch, TabPanel, Tabs, Textarea, cn,
} from '@/components/ui'
import type { Column, Tone } from '@/components/ui'
import { useAuthStore } from '@/lib/store'
import { useApiError, useAdminT } from '@/components/admin/i18n'
import { ErrorState, Pagination } from '@/components/admin/shared'
import messages from '@/locales/admin/email-broadcasts'
import { planCodeOf } from '@/lib/plan-codes'
import { releaseDraft } from '@/lib/whats-new/draft'

const API = '/api/admin/email-broadcasts'
const LIST_KEY = 'admin-email-broadcasts'
const PAGE = 20
const LANGS = ['en', 'ar', 'fr', 'tr'] as const
type Lang = (typeof LANGS)[number]
type Segment = 'all' | 'paying' | 'trial' | 'expiring' | 'expired'
type Source = 'any' | 'stripe' | 'apple' | 'google' | 'reseller' | 'manual'
type BroadcastStatus = 'draft' | 'sending' | 'sent' | 'failed' | 'cancelled'
const VARS = ['name', 'email', 'plan'] as const

interface Draft {
  subject: Record<Lang, string>
  body: Record<Lang, string>
  buttonOn: boolean
  buttonUrl: string
  buttonLabel: Record<Lang, string>
  /** The "What's new" design (lib/whats-new). */
  release?: string
}
interface AudienceState {
  segment: Segment
  source: Source
  expiring_days: number
  plans: string[]
  languages: string[]
  signup_from: string
  signup_to: string
  include_team_members: boolean
}
interface Broadcast {
  id: string
  subject: Partial<Record<Lang, string>>
  body: Partial<Record<Lang, string>>
  audience: Partial<AudienceState> & { signup_from?: string | null; signup_to?: string | null }
  status: BroadcastStatus
  total: number
  sent: number
  failed: number
  created_at: string
  started_at: string | null
  finished_at: string | null
  error: string | null
  busy?: boolean
}
interface PreviewResult {
  count: number
  sample: { id: string; email: string; name: string; language: string; plan: string | null }[]
  by_language: Record<string, number>
  opt_out_supported: boolean
}

const emptyLangs = (): Record<Lang, string> => ({ en: '', ar: '', fr: '', tr: '' })
const EMPTY_DRAFT: Draft = { subject: emptyLangs(), body: emptyLangs(), buttonOn: false, buttonUrl: '', buttonLabel: emptyLangs() }
const DEFAULT_AUDIENCE: AudienceState = {
  segment: 'all', source: 'any', expiring_days: 7, plans: [], languages: [], signup_from: '', signup_to: '', include_team_members: false,
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const isHttps = (u: string) => { try { return new URL(u).protocol === 'https:' } catch { return false } }

function useDebounced<T>(value: T, delay = 500) {
  const [v, setV] = useState(value)
  useEffect(() => { const id = setTimeout(() => setV(value), delay); return () => clearTimeout(id) }, [value, delay])
  return v
}

function toContent(d: Draft) {
  const subject: Partial<Record<Lang, string>> = {}
  const body: Partial<Record<Lang, string>> = {}
  const label: Partial<Record<Lang, string>> = {}
  for (const l of LANGS) {
    if (d.subject[l].trim() || d.body[l].trim()) { subject[l] = d.subject[l]; body[l] = d.body[l] }
    if (d.buttonLabel[l].trim()) label[l] = d.buttonLabel[l]
  }
  return { subject, body, button: d.buttonOn && d.buttonUrl.trim() ? { url: d.buttonUrl.trim(), label } : null, release: d.release }
}

const toAudience = (a: AudienceState) => ({ ...a, signup_from: a.signup_from || null, signup_to: a.signup_to || null })

const errStatus = (e: unknown) => (e as { response?: { status?: number } })?.response?.status
/** lib/email-broadcasts.ts SMTP_FAILED (stored in email_broadcasts.error). */
const SMTP_FAILED = 'No email could be sent. Check the SMTP settings and send a test email.'
const errCode = (e: unknown) => (e as { response?: { data?: { code?: string } } })?.response?.data?.code

export default function AdminEmailBroadcastsPage() {
  const { t, tn, fmtNumber, fmtDateTime, fmtDate } = useAdminT(messages)
  const apiError = useApiError()
  const qc = useQueryClient()
  const me = useAuthStore(s => s.user)

  const langName = useCallback((l: string) => (
    { en: t('langEn'), ar: t('langAr'), fr: t('langFr'), tr: t('langTr') } as Record<string, string>
  )[l] || l.toUpperCase(), [t])

  // ── Composer ──
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [tab, setTab] = useState<Lang>('en')
  const subjectRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const lastFocus = useRef<'subject' | 'body'>('body')
  const [showErrors, setShowErrors] = useState(false)

  const filled = LANGS.filter(l => draft.subject[l].trim() && draft.body[l].trim())
  const partial = LANGS.filter(l => !!draft.subject[l].trim() !== !!draft.body[l].trim())
  const buttonUrlInvalid = draft.buttonOn && !!draft.buttonUrl.trim() && !isHttps(draft.buttonUrl.trim())

  const setLangField = (field: 'subject' | 'body' | 'buttonLabel', value: string) =>
    setDraft(d => ({ ...d, [field]: { ...d[field], [tab]: value } }))

  const insertVar = (v: string) => {
    const token = `{{${v}}}`
    const field = lastFocus.current
    const el = field === 'subject' ? subjectRef.current : bodyRef.current
    const cur = draft[field][tab]
    const start = el?.selectionStart ?? cur.length
    const end = el?.selectionEnd ?? cur.length
    setLangField(field, cur.slice(0, start) + token + cur.slice(end))
    requestAnimationFrame(() => {
      if (!el) return
      el.focus()
      el.setSelectionRange(start + token.length, start + token.length)
    })
  }

  // ── Audience ──
  const [audience, setAudience] = useState<AudienceState>(DEFAULT_AUDIENCE)
  const setA = <K extends keyof AudienceState>(k: K, v: AudienceState[K]) => setAudience(a => ({ ...a, [k]: v }))
  const toggleIn = (k: 'plans' | 'languages', v: string) =>
    setAudience(a => ({ ...a, [k]: a[k].includes(v) ? a[k].filter(x => x !== v) : [...a[k], v] }))
  const [showSample, setShowSample] = useState(false)

  const { data: plansData } = useQuery<{ plans: { id: string; name: string; code?: string | null }[] }>('admin-plans-list', () => axios.get('/api/admin/plans').then(r => r.data))
  const plans = useMemo(() => plansData?.plans || [], [plansData])

  const audienceKey = useDebounced(JSON.stringify(toAudience(audience)), 400)
  const preview = useQuery<PreviewResult>(
    ['admin-email-broadcast-audience', audienceKey],
    () => axios.post(API, { action: 'preview', audience: JSON.parse(audienceKey) }).then(r => r.data),
    { keepPreviousData: true, retry: false, refetchOnWindowFocus: false },
  )
  const count = preview.data?.count ?? 0

  // ── Rendered preview (iframe) ──
  const contentKey = useDebounced(JSON.stringify(toContent(draft)), 600)
  // The debounced copy: right after the first letters it is still empty.
  const renderEnabled = Object.keys(JSON.parse(contentKey).body).length > 0 && !buttonUrlInvalid
  const rendered = useQuery<{ subject: string; html: string; lang: Lang }>(
    ['admin-email-broadcast-render', contentKey, tab],
    () => axios.post(API, { action: 'render', content: JSON.parse(contentKey), lang: tab }).then(r => r.data),
    { enabled: renderEnabled, keepPreviousData: true, retry: false, refetchOnWindowFocus: false },
  )

  // ── History ──
  const [page, setPage] = useState(1)
  const history = useQuery<{ broadcasts: Broadcast[]; total: number; migration_missing?: boolean }>(
    [LIST_KEY, page],
    () => axios.get(`${API}?page=${page}&limit=${PAGE}`).then(r => r.data),
    { keepPreviousData: true },
  )
  const migrationMissing = !!history.data?.migration_missing

  // ── Sending (resumable: the page keeps calling action=continue) ──
  const [active, setActive] = useState<Broadcast | null>(null)
  const [paused, setPaused] = useState(false)
  const runId = useRef(0)
  useEffect(() => () => { runId.current++ }, [])

  const drive = useCallback(async (start: Broadcast) => {
    const id = ++runId.current
    setActive(start)
    setPaused(false)
    let current = start
    let errors = 0
    while (current.status === 'sending' && runId.current === id) {
      try {
        const r = await axios.post(API, { action: 'continue', id: current.id }).then(res => res.data as { broadcast: Broadcast; busy?: boolean })
        errors = 0
        current = r.broadcast
        if (runId.current !== id) return
        setActive(current)
        if (r.busy) await sleep(3000)
      } catch (e) {
        const status = errStatus(e)
        if (status && status < 500 && status !== 429) {
          if (runId.current === id) { toast.error(errCode(e) === 'migration_missing' ? t('migrationText') : apiError(e, t('sendFailed'))); setPaused(true) }
          return
        }
        if (++errors >= 4) { if (runId.current === id) setPaused(true); return }
        await sleep(1500 * errors)
      }
    }
    if (runId.current !== id) return
    qc.invalidateQueries(LIST_KEY)
    if (current.status === 'sent') toast.success(t('sendDone', { sent: fmtNumber(current.sent), failed: fmtNumber(current.failed) }))
    else if (current.status === 'failed') toast.error(current.error === SMTP_FAILED ? t('smtpFailed') : current.error ? apiError.text(current.error) : t('sendFailed'))
  }, [apiError, fmtNumber, qc, t])

  const sending = active?.status === 'sending' && !paused
  useEffect(() => {
    if (!sending) return
    const onUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [sending])

  const [confirmOpen, setConfirmOpen] = useState(false)
  const sendMut = useMutation(
    () => axios.post(API, { action: 'send', content: toContent(draft), audience: toAudience(audience) }).then(r => r.data as { broadcast: Broadcast }),
    {
      onSuccess: res => {
        setConfirmOpen(false)
        qc.invalidateQueries(LIST_KEY)
        drive(res.broadcast)
      },
      onError: e => {
        setConfirmOpen(false)
        toast.error(errCode(e) === 'migration_missing' ? t('migrationText') : apiError(e, t('sendFailed')))
      },
    },
  )

  const [cancelOpen, setCancelOpen] = useState<Broadcast | null>(null)
  const cancelMut = useMutation(
    (b: Broadcast) => axios.post(API, { action: 'cancel', id: b.id }).then(r => r.data as { broadcast: Broadcast }),
    {
      onSuccess: res => {
        if (active?.id === res.broadcast.id) { runId.current++; setActive(res.broadcast); setPaused(false) }
        setCancelOpen(null)
        qc.invalidateQueries(LIST_KEY)
        toast.success(t('cancelledToast'))
      },
      onError: e => { setCancelOpen(null); toast.error(apiError(e, t('failedSave'))) },
    },
  )

  const openSend = () => {
    setShowErrors(true)
    if (!filled.length || partial.length) { toast.error(t('needContent')); if (partial[0]) setTab(partial[0]); return }
    if (buttonUrlInvalid) { toast.error(t('invalidButtonUrl')); return }
    if (!count) { toast.error(t('needRecipients')); return }
    setConfirmOpen(true)
  }

  // ── Test ──
  const [testOpen, setTestOpen] = useState(false)
  const [testTo, setTestTo] = useState('')
  const [testLang, setTestLang] = useState<Lang>('en')
  const openTest = () => {
    setShowErrors(true)
    if (!filled.length || partial.length) { toast.error(t('needContent')); if (partial[0]) setTab(partial[0]); return }
    if (buttonUrlInvalid) { toast.error(t('invalidButtonUrl')); return }
    setTestTo(me?.email || '')
    setTestLang(filled.includes(tab) ? tab : filled[0])
    setTestOpen(true)
  }
  const testMut = useMutation(
    () => axios.post(API, { action: 'test', content: toContent(draft), lang: testLang, to: testTo.trim() }).then(r => r.data as { to: string }),
    {
      onSuccess: res => { setTestOpen(false); toast.success(t('testSent', { email: res.to })) },
      onError: e => { toast.error(apiError(e, t('testFailed'))) },
    },
  )

  // ── Labels ──
  const segmentOptions = [
    { value: 'all', label: t('segAll') },
    { value: 'paying', label: t('segPaying') },
    { value: 'trial', label: t('segTrial') },
    { value: 'expiring', label: t('segExpiring') },
    { value: 'expired', label: t('segExpired') },
  ]
  const sourceLabel: Record<Source, string> = { any: t('sourceAny'), stripe: t('sourceStripe'), apple: t('sourceApple'), google: t('sourceGoogle'), reseller: t('sourceReseller'), manual: t('sourceManual') }
  const statusLabel: Record<BroadcastStatus, string> = {
    draft: t('statusDraft'), sending: t('statusSending'), sent: t('statusSent'), failed: t('statusFailed'), cancelled: t('statusCancelled'),
  }
  const statusToneOf = (s: BroadcastStatus): Tone | undefined => (s === 'cancelled' || s === 'draft' ? 'neutral' : undefined)

  const audienceSummary = (a: Broadcast['audience']) => {
    const seg = (a.segment || 'all') as Segment
    const parts: string[] = [segmentOptions.find(o => o.value === seg)?.label || seg]
    if (seg === 'paying' && a.source && a.source !== 'any') parts[0] += ` (${sourceLabel[a.source]})`
    if (seg === 'expiring') parts[0] = t('audExpiring', { n: a.expiring_days ?? 7 })
    if (a.plans?.length) parts.push(t('audPlans', { list: a.plans.map(p => (p === 'free' ? t('freePlan') : plans.find(x => x.id === p)?.name || '?')).join(', ') }))
    if (a.languages?.length) parts.push(t('audLangs', { list: a.languages.map(l => l.toUpperCase()).join(', ') }))
    if (a.signup_from || a.signup_to) parts.push(t('audSignup', { from: a.signup_from ? fmtDate(a.signup_from) : '…', to: a.signup_to ? fmtDate(a.signup_to) : '…' }))
    if (a.include_team_members) parts.push(t('audTeam'))
    return parts.join(' · ')
  }

  const errorText = (msg: string | null | undefined) => (msg === SMTP_FAILED ? t('smtpFailed') : apiError.text(msg))

  const firstSubject = (b: Broadcast) => {
    const l = LANGS.find(x => b.subject?.[x]) || 'en'
    return { text: b.subject?.[l] || '—', lang: l }
  }

  const columns: Column<Broadcast>[] = [
    {
      key: 'subject', header: t('colSubject'),
      cell: b => {
        const s = firstSubject(b)
        return (
          <div className="min-w-0">
            <p dir="auto" className="max-w-[280px] truncate font-medium text-ink">{s.text}</p>
            <div className="mt-1 flex flex-wrap gap-1">
              {LANGS.filter(l => b.subject?.[l]).map(l => <Badge key={l} size="sm" tone="neutral">{l.toUpperCase()}</Badge>)}
            </div>
          </div>
        )
      },
    },
    { key: 'audience', header: t('colAudience'), hideBelow: 'md', cell: b => <span className="line-clamp-2 block min-w-[160px] max-w-[260px] text-xs text-muted" title={audienceSummary(b.audience || {})}>{audienceSummary(b.audience || {})}</span> },
    {
      key: 'status', header: t('status'),
      cell: b => (
        <div className="flex flex-col items-start gap-1">
          <StatusPill status={b.status} tone={statusToneOf(b.status)}>{statusLabel[b.status] || b.status}</StatusPill>
          {b.status === 'failed' && b.error && <span className="max-w-[200px] truncate text-2xs text-danger" title={errorText(b.error)}>{errorText(b.error)}</span>}
        </div>
      ),
    },
    {
      key: 'delivery', header: t('colDelivery'),
      cell: b => (
        <span className="tabular whitespace-nowrap text-sm">
          <span className="text-success">{fmtNumber(b.sent)}</span>
          <span className="text-muted"> / </span>
          <span className={b.failed ? 'text-danger' : 'text-muted'}>{fmtNumber(b.failed)}</span>
          <span className="text-muted"> / {fmtNumber(b.total)}</span>
        </span>
      ),
    },
    { key: 'date', header: t('colDate'), hideBelow: 'sm', cell: b => <span className="tabular whitespace-nowrap text-xs text-muted">{fmtDateTime(b.created_at)}</span> },
    {
      key: 'actions', header: <span className="sr-only">{t('actions')}</span>, align: 'end',
      cell: b => b.status === 'sending' && !(active?.id === b.id && sending) ? (
        <div className="flex justify-end gap-1.5">
          <Button size="xs" variant="secondary" icon={ArrowPathIcon} onClick={() => drive(b)}>{t('resume')}</Button>
          <Button size="xs" variant="danger-soft" icon={StopCircleIcon} onClick={() => setCancelOpen(b)}>{t('cancel')}</Button>
        </div>
      ) : null,
    },
  ]

  const previewFallback = rendered.data && rendered.data.lang !== tab
  const activeDone = active ? active.sent + active.failed : 0

  return (
    <AdminLayout title={t('pageTitle')}>
      <PageHeader className="mb-6"
        eyebrow={t('administration')}
        title={t('pageTitle')}
        description={t('pageDescription')}
      />

      {migrationMissing && (
        <Card variant="muted" className="mb-6 border-warning/40">
          <div className="flex gap-3">
            <ExclamationTriangleIcon className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
            <div>
              <p className="font-semibold text-ink">{t('migrationTitle')}</p>
              <p className="mt-1 text-sm text-muted">{t('migrationText')}</p>
            </div>
          </div>
        </Card>
      )}

      {active && (
        <Card className="mb-6" aria-live="polite">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <p dir="auto" className="min-w-0 truncate font-semibold text-ink">{firstSubject(active).text}</p>
                <StatusPill status={paused ? 'paused' : active.status} tone={statusToneOf(active.status)}>{statusLabel[active.status]}</StatusPill>
              </div>
              <ProgressBar value={activeDone} max={Math.max(active.total, activeDone, 1)} size="md"
                tone={active.status === 'failed' ? 'danger' : active.status === 'sent' ? 'success' : 'gradient'}
                valueText={t('progressText', { done: fmtNumber(activeDone), total: fmtNumber(active.total), sent: fmtNumber(active.sent), failed: fmtNumber(active.failed) })} />
              <p className="tabular mt-2 text-sm text-muted">
                {t('progressText', { done: fmtNumber(activeDone), total: fmtNumber(active.total), sent: fmtNumber(active.sent), failed: fmtNumber(active.failed) })}
              </p>
              {active.status === 'sending' && !paused && <p className="mt-1 text-xs text-muted">{t('keepOpen')}</p>}
              {paused && active.status === 'sending' && <p className="mt-1 text-xs text-warning">{t('sendPaused')}</p>}
              {active.status === 'failed' && active.error && <p className="mt-1 text-xs text-danger">{errorText(active.error)}</p>}
            </div>
            <div className="flex shrink-0 gap-2">
              {active.status === 'sending' && paused && <Button size="sm" variant="secondary" icon={ArrowPathIcon} onClick={() => drive(active)}>{t('resume')}</Button>}
              {active.status === 'sending'
                ? <Button size="sm" variant="danger-soft" icon={StopCircleIcon} onClick={() => setCancelOpen(active)}>{t('cancelSend')}</Button>
                : <Button size="sm" variant="ghost" onClick={() => setActive(null)}>{t('dismiss')}</Button>}
            </div>
          </div>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-5">
        {/* Composer + preview */}
        <div className="flex min-w-0 flex-col gap-6 xl:col-span-3">
          <Card padding="none">
            <CardHeader title={t('composeTitle')} icon={EnvelopeIcon} />
            <div className="flex flex-col gap-4 px-5 pb-5 sm:px-[22px] sm:pb-[22px]">
              <p className="-mt-2 text-sm text-muted">{t('composeSubtitle')}</p>
              {(draft.release || !LANGS.some(l => draft.subject[l].trim() || draft.body[l].trim())) && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-teal/25 bg-chip/60 px-4 py-3">
                <SparklesIcon className="h-5 w-5 shrink-0 text-chip-ink" aria-hidden="true" />
                <p className="min-w-0 flex-1 basis-56 text-sm text-ink">{t(draft.release ? 'releaseOn' : 'releaseOffer')}</p>
                {draft.release
                  ? <Button size="sm" variant="secondary" onClick={() => setDraft(EMPTY_DRAFT)}>{t('releaseRemove')}</Button>
                  : <Button size="sm" variant="dark" onClick={() => setDraft(releaseDraft('WABEK', process.env.NEXT_PUBLIC_APP_URL?.startsWith('https://') ? process.env.NEXT_PUBLIC_APP_URL : 'https://waabek.com'))}>{t('releaseUse')}</Button>}
              </div>}
              <Tabs variant="pills" size="sm" idPrefix="eb-lang" aria-label={t('composeTitle')}
                value={tab} onChange={id => setTab(id as Lang)}
                tabs={LANGS.map(l => ({
                  id: l,
                  label: filled.includes(l) ? <span>{langName(l)}<span className="sr-only"> ({t('written')})</span></span> : langName(l),
                  icon: filled.includes(l) ? CheckCircleIcon : undefined,
                  locked: partial.includes(l),
                }))} />

              <TabPanel idPrefix="eb-lang" id={tab} active={tab} className="flex flex-col gap-4">
                <Field label={t('subject')} error={showErrors && partial.includes(tab) && !draft.subject[tab].trim() ? t('needContent') : undefined}>
                  <Input ref={subjectRef} value={draft.subject[tab]} maxLength={200} lang={tab} dir={tab === 'ar' ? 'rtl' : 'ltr'}
                    placeholder={tab === 'en' ? t('subjectPlaceholder') : undefined}
                    onFocus={() => { lastFocus.current = 'subject' }}
                    onChange={e => setLangField('subject', e.target.value)} />
                </Field>
                <Field label={t('body')} hint={t('bodyHint')} error={showErrors && partial.includes(tab) && !draft.body[tab].trim() ? t('needContent') : undefined}>
                  <Textarea ref={bodyRef} rows={10} value={draft.body[tab]} maxLength={20000} lang={tab} dir={tab === 'ar' ? 'rtl' : 'ltr'}
                    placeholder={t('bodyPlaceholder')}
                    onFocus={() => { lastFocus.current = 'body' }}
                    onChange={e => setLangField('body', e.target.value)} />
                </Field>
              </TabPanel>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-muted">{t('variables')}</span>
                {VARS.map(v => (
                  <button key={v} type="button" onClick={() => insertVar(v)}
                    aria-label={t('insertVar', { v: `{{${v}}}` })}
                    className="rounded-full border border-line bg-surface-2 px-2.5 py-1 font-mono text-xs text-ink transition-colors hover:border-brand-teal hover:text-brand-ink" dir="ltr">
                    {`{{${v}}}`}
                  </button>
                ))}
                <span className="text-2xs text-muted">{t('varName')} · {t('varEmail')} · {t('varPlan')}</span>
                {(draft.subject[tab] || draft.body[tab]) && (
                  <Button size="xs" variant="ghost" icon={TrashIcon} className="ms-auto"
                    onClick={() => setDraft(d => ({ ...d, subject: { ...d.subject, [tab]: '' }, body: { ...d.body, [tab]: '' }, buttonLabel: { ...d.buttonLabel, [tab]: '' } }))}>
                    {t('clearLanguage')}
                  </Button>
                )}
              </div>

              <div className="rounded-xl border border-line-soft p-4">
                <Switch checked={draft.buttonOn} onChange={v => setDraft(d => ({ ...d, buttonOn: v }))} label={t('addButton')} description={t('addButtonHint')} />
                {draft.buttonOn && (
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <Field label={t('buttonUrl')} hint={t('buttonUrlHint')} error={buttonUrlInvalid ? t('invalidButtonUrl') : undefined}>
                      <Input dir="ltr" type="url" inputMode="url" placeholder="https://" value={draft.buttonUrl}
                        onChange={e => setDraft(d => ({ ...d, buttonUrl: e.target.value }))} />
                    </Field>
                    <Field label={t('buttonLabel', { lang: langName(tab) })}>
                      <Input dir={tab === 'ar' ? 'rtl' : 'ltr'} maxLength={60} value={draft.buttonLabel[tab]} placeholder={t('buttonLabelPlaceholder')}
                        onChange={e => setLangField('buttonLabel', e.target.value)} />
                    </Field>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap justify-end gap-2 border-t border-line-soft pt-4">
                <Button variant="secondary" icon={BeakerIcon} onClick={openTest}>{t('sendTest')}</Button>
                <Button icon={PaperAirplaneIcon} onClick={openSend} disabled={sending || migrationMissing || sendMut.isLoading}>
                  {preview.data ? `${t('send')} · ${tn('recipientCount', count, { n: fmtNumber(count) })}` : t('send')}
                </Button>
              </div>
            </div>
          </Card>

          <Card padding="none">
            <CardHeader title={t('previewTitle')} icon={EyeIcon} />
            <div className="px-5 pb-5 sm:px-[22px] sm:pb-[22px]">
              <p className="-mt-2 mb-4 text-sm text-muted">{t('previewSubtitle', { lang: langName(tab) })}</p>
              {!renderEnabled ? (
                <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">{t('previewEmpty')}</p>
              ) : rendered.isError ? (
                <ErrorState title={t('previewFailed')} onRetry={() => rendered.refetch()} />
              ) : !rendered.data ? (
                <Skeleton className="h-[480px] w-full" />
              ) : (
                <div className={cn('flex flex-col gap-3 transition-opacity', rendered.isFetching && 'opacity-70')}>
                  {previewFallback && (
                    <p className="rounded-lg bg-warning-bg px-3 py-2 text-xs text-warning">
                      {t('previewFallback', { lang: langName(tab), fallback: langName(rendered.data.lang) })}
                    </p>
                  )}
                  <p className="text-sm">
                    <span className="text-muted">{t('previewSubject')}: </span>
                    <span dir="auto" className="font-medium text-ink">{rendered.data.subject}</span>
                  </p>
                  <iframe title={t('previewFrameTitle')} srcDoc={rendered.data.html}
                    sandbox="allow-popups allow-popups-to-escape-sandbox"
                    className="h-[560px] w-full rounded-xl border border-line bg-white" />
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Audience */}
        <div className="min-w-0 xl:col-span-2">
          <Card padding="none" className="xl:sticky xl:top-20">
            <CardHeader title={t('audienceTitle')} subtitle={t('audienceSubtitle')} icon={UserGroupIcon} />
            <div className="flex flex-col gap-4 px-5 pb-5 sm:px-[22px] sm:pb-[22px]">
              <Field label={t('segment')}>
                <Select value={audience.segment} onChange={e => setA('segment', e.target.value as Segment)} options={segmentOptions} />
              </Field>
              {audience.segment === 'paying' && (
                <Field label={t('source')}>
                  <Select value={audience.source} onChange={e => setA('source', e.target.value as Source)}
                    options={(Object.keys(sourceLabel) as Source[]).map(s => ({ value: s, label: sourceLabel[s] }))} />
                </Field>
              )}
              {audience.segment === 'expiring' && (
                <Field label={t('expiringDays')}>
                  <Input type="number" min={1} max={365} value={audience.expiring_days}
                    onChange={e => setA('expiring_days', Math.min(365, Math.max(1, parseInt(e.target.value) || 1)))} />
                </Field>
              )}

              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-ink">{t('plansLabel')}</legend>
                <div className="flex max-h-40 flex-col gap-2 overflow-y-auto rounded-xl border border-line-soft p-3">
                  <Checkbox label={t('freePlan')} checked={audience.plans.includes('free')} onChange={() => toggleIn('plans', 'free')} />
                  {plans.filter(p => planCodeOf(p) !== 'free').map(p => <Checkbox key={p.id} label={p.name} checked={audience.plans.includes(p.id)} onChange={() => toggleIn('plans', p.id)} />)}
                </div>
                <p className="mt-1.5 text-xs text-muted">{t('plansHint')}</p>
              </fieldset>

              <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-ink">{t('languagesLabel')}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {LANGS.map(l => <Checkbox key={l} label={langName(l)} checked={audience.languages.includes(l)} onChange={() => toggleIn('languages', l)} />)}
                </div>
                <p className="mt-1.5 text-xs text-muted">{t('languagesHint')}</p>
              </fieldset>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('signupFrom')}>
                  <Input type="date" value={audience.signup_from} max={audience.signup_to || undefined} onChange={e => setA('signup_from', e.target.value)} />
                </Field>
                <Field label={t('signupTo')}>
                  <Input type="date" value={audience.signup_to} min={audience.signup_from || undefined} onChange={e => setA('signup_to', e.target.value)} />
                </Field>
              </div>

              <Switch checked={audience.include_team_members} onChange={v => setA('include_team_members', v)}
                label={t('includeTeam')} description={t('includeTeamHint')} size="sm" />

              <p className="text-xs text-muted">{t('alwaysExcluded')}</p>

              <div className="rounded-xl bg-surface-2 p-4" aria-live="polite">
                {preview.isError ? (
                  <ErrorState title={t('countFailed')} onRetry={() => preview.refetch()} className="py-6" />
                ) : !preview.data ? (
                  <p className="text-sm text-muted">{t('counting')}</p>
                ) : (
                  <div className={cn('flex flex-col gap-3 transition-opacity', preview.isFetching && 'opacity-60')}>
                    <p className="tabular text-2xl font-semibold text-ink">{tn('recipientCount', count, { n: fmtNumber(count) })}</p>
                    {count === 0 && <p className="text-sm text-muted">{t('noRecipients')}</p>}
                    {!preview.data.opt_out_supported && <p className="text-xs text-warning">{t('optOutMissing')}</p>}
                    {count > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-medium text-muted">{t('byLanguage')}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {Object.entries(preview.data.by_language).sort((a, b) => b[1] - a[1]).map(([l, n]) => (
                            <Badge key={l} tone={filled.includes(l as Lang) ? 'brand' : 'neutral'} className="tabular">{l.toUpperCase()} · {fmtNumber(n)}</Badge>
                          ))}
                        </div>
                      </div>
                    )}
                    {count > 0 && (
                      <div>
                        <Button size="xs" variant="ghost" onClick={() => setShowSample(s => !s)} aria-expanded={showSample}>
                          {showSample ? t('hideSample') : t('showSample')}
                        </Button>
                        {showSample && (
                          <ul className="mt-2 flex flex-col divide-y divide-line-soft text-sm">
                            {preview.data.sample.map(r => (
                              <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                                <span className="min-w-0">
                                  <span className="block truncate text-ink" dir="auto">{r.name || '—'}</span>
                                  <span dir="ltr" className="block truncate text-start text-xs text-muted">{r.email}</span>
                                </span>
                                <span className="flex shrink-0 gap-1">
                                  <Badge size="sm">{r.language.toUpperCase()}</Badge>
                                  <Badge size="sm" tone={r.plan ? 'brand' : 'neutral'}>{r.plan || t('freePlan')}</Badge>
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* History */}
      <Card padding="none" className="mt-6">
        <CardHeader title={t('historyTitle')} divider
          action={<Button size="icon-sm" variant="ghost" icon={ArrowPathIcon} onClick={() => history.refetch()} aria-label={t('historyTitle')} />} />
        {history.isError ? <div className="p-4"><ErrorState onRetry={() => history.refetch()} /></div> : (
          <DataTable
            rows={history.data?.broadcasts}
            loading={history.isLoading}
            skeletonRows={4}
            rowKey={b => b.id}
            columns={columns}
            minWidth={760}
            caption={t('historyCaption')}
            empty={<EmptyState size="sm" icon={EnvelopeIcon} title={t('historyEmpty')} description={t('historyEmptyText')} />}
          />
        )}
        <Pagination page={page} total={history.data?.total || 0} pageSize={PAGE} onChange={setPage} />
      </Card>

      {/* Send confirmation */}
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => !sendMut.isLoading && setConfirmOpen(false)}
        loading={sendMut.isLoading}
        title={t('confirmTitle')}
        description={
          <span className="flex flex-col gap-1">
            <span>{t('confirmText', { count: tn('recipientCount', count, { n: fmtNumber(count) }) })}</span>
            <span>{t('confirmLangs', { langs: filled.map(langName).join(', ') })}</span>
            <span dir="auto" className="font-medium text-ink">{draft.subject[filled.includes(tab) ? tab : filled[0] || 'en']}</span>
          </span>
        }
        confirmLabel={t('sendNow')}
        cancelLabel={t('cancel')}
        onConfirm={() => sendMut.mutate()}
      />

      {/* Cancel confirmation */}
      <ConfirmDialog
        open={!!cancelOpen}
        destructive
        onClose={() => setCancelOpen(null)}
        loading={cancelMut.isLoading}
        title={t('cancelConfirmTitle')}
        description={t('cancelConfirmText')}
        confirmLabel={t('cancelSend')}
        cancelLabel={t('keepSending')}
        onConfirm={() => { if (cancelOpen) cancelMut.mutate(cancelOpen) }}
      />

      {/* Test email */}
      <Modal open={testOpen} onClose={() => setTestOpen(false)} title={t('sendTestTitle')} description={t('sendTestDescription')} icon={BeakerIcon} size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setTestOpen(false)}>{t('cancel')}</Button>
            <Button icon={PaperAirplaneIcon} loading={testMut.isLoading} disabled={!testTo.trim()} onClick={() => testMut.mutate()}>{t('sendTest')}</Button>
          </>
        }>
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (testTo.trim()) testMut.mutate() }}>
          <Field label={t('testTo')}>
            <Input type="email" dir="ltr" value={testTo} onChange={e => setTestTo(e.target.value)} autoComplete="email" />
          </Field>
          <Field label={t('testLanguage')}>
            <Select value={testLang} onChange={e => setTestLang(e.target.value as Lang)} options={filled.map(l => ({ value: l, label: langName(l) }))} />
          </Field>
        </form>
      </Modal>
    </AdminLayout>
  )
}
