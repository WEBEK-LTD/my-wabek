import React, { useMemo, useState } from 'react'
import AdminLayout from '@/components/layout/AdminLayout'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  DevicePhoneMobileIcon,
  BoltIcon, BookOpenIcon, BuildingStorefrontIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CheckCircleIcon,
  CpuChipIcon, ExclamationTriangleIcon, InformationCircleIcon, KeyIcon, LinkIcon, MicrophoneIcon, PhoneIcon,
  SparklesIcon, StarIcon, TableCellsIcon, UserCircleIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, ConfirmDialog, PageHeader, Skeleton, Textarea } from '@/components/ui'
import { useAdminT, type AdminT } from '@/components/admin/i18n'
import { CopyButton, ErrorState, Notice, SecretField, Steps } from '@/components/admin/shared'
import messages from '@/locales/admin/platform-keys'
import type { KeySource, KeyStatus, PlatformProviderId, ProviderUrl } from '@/lib/platform-keys-registry'

type T = AdminT<typeof messages.en>
type Resp = {
  keys: KeyStatus[]; urls: Record<PlatformProviderId, ProviderUrl[]>; testable: PlatformProviderId[]
  appUrl: string; appUrlSet: boolean; encryption: 'explicit' | 'derived' | 'none'
}
type TestResp = { ok: boolean; code: string; detail?: string }

const DOCS = '/docs/security/platform-keys'

const PROVIDERS: { id: PlatformProviderId; icon: React.ElementType }[] = [
  { id: 'meta', icon: ChatBubbleLeftRightIcon },
  { id: 'google_business', icon: StarIcon },
  { id: 'google_calendar', icon: CalendarDaysIcon },
  { id: 'google_sheets', icon: TableCellsIcon },
  { id: 'login_google', icon: UserCircleIcon },
  { id: 'login_facebook', icon: UserCircleIcon },
  { id: 'login_github', icon: UserCircleIcon },
  { id: 'openai', icon: CpuChipIcon },
  { id: 'anthropic', icon: SparklesIcon },
  { id: 'deepseek', icon: CpuChipIcon },
  { id: 'speech', icon: MicrophoneIcon },
  { id: 'voice', icon: PhoneIcon },
  { id: 'commerce', icon: BuildingStorefrontIcon },
  { id: 'google_play', icon: DevicePhoneMobileIcon },
]

/** Keys that are optional: they do not count toward "partly set". */
const OPTIONAL = new Set(['META_CHANNELS_APP_ID', 'META_CHANNELS_APP_SECRET', 'META_CHANNELS_VERIFY_TOKEN'])

const COMMERCE_NAMES: Record<string, string> = { salla: 'Salla', zid: 'Zid', xero: 'Xero', quickbooks: 'QuickBooks', foodics: 'Foodics', zoho: 'Zoho' }

const GOOGLE_STEP_VARS: Partial<Record<PlatformProviderId, { api: string; scope: string }>> = {
  google_business: { api: 'My Business Account Management API, My Business Business Information API, Google My Business API', scope: 'business.manage' },
  google_calendar: { api: 'Google Calendar API', scope: 'calendar.events' },
  google_sheets: { api: 'Google Sheets API', scope: 'spreadsheets' },
}

function stepsFor(p: PlatformProviderId, t: T): string[] {
  const g = GOOGLE_STEP_VARS[p]
  if (g) {
    const s = [t('step_google_1', g), t('step_google_2', g), t('step_google_3')]
    if (p === 'google_business') s.push(t('step_gbp_access'))
    return [...s, t('step_test')]
  }
  switch (p) {
    case 'meta': return [t('step_meta_1'), t('step_meta_2'), t('step_meta_3'), t('step_meta_4'), t('step_meta_5'), t('step_meta_6')]
    case 'login_google': return [t('step_login_google_1'), t('step_login_google_2'), t('step_login_google_3'), t('step_login_last')]
    case 'login_facebook': return [t('step_login_facebook_1'), t('step_login_facebook_2'), t('step_login_last')]
    case 'login_github': return [t('step_login_github_1'), t('step_login_github_2'), t('step_login_last')]
    case 'openai': return [t('step_openai_1'), t('step_openai_2'), t('step_test')]
    case 'anthropic': return [t('step_anthropic_1'), t('step_anthropic_2'), t('step_test')]
    case 'deepseek': return [t('step_deepseek_1'), t('step_deepseek_2'), t('step_test')]
    case 'speech': return [t('step_speech_1'), t('step_speech_2')]
    case 'voice': return [t('step_voice_1'), t('step_voice_2'), t('step_voice_3')]
    case 'commerce': return [t('step_commerce_1'), t('step_commerce_2'), t('step_commerce_3')]
    case 'google_play': return [t('step_play_1'), t('step_play_2'), t('step_play_3')]
    default: return []
  }
}

const SOURCE_TONE: Record<KeySource, 'success' | 'info' | 'neutral'> = { dashboard: 'success', env: 'info', missing: 'neutral' }

function randomToken(): string {
  const b = new Uint8Array(32)
  crypto.getRandomValues(b)
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}

function errText(t: T, e: unknown): string {
  const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
  const known = ['empty', 'too_long', 'invalid_chars', 'invalid_url', 'invalid_id', 'masked', 'invalid_service_account', 'no_encryption_key', 'save_failed', 'unknown_key']
  return code && known.includes(code) ? t(`err_${code}` as keyof typeof messages.en) : t('err_save_failed')
}

function testText(t: T, r: TestResp): string {
  if (r.code.startsWith('http_')) return t('test_http', { detail: r.code.slice(5) })
  if (r.code === 'app_ok') return t('test_app_ok', { detail: r.detail ? ` (${r.detail})` : '' })
  const key = `test_${r.code}` as keyof typeof messages.en
  return key in messages.en ? t(key) : t('test_unreachable')
}

function KeyRow({ k, t, onSaved, canSave }: { k: KeyStatus; t: T; onSaved: () => void; canSave: boolean }) {
  const [value, setValue] = useState('')
  const [generated, setGenerated] = useState('')
  const [confirm, setConfirm] = useState(false)
  const stored = k.source === 'missing' ? '' : k.masked || '••••'
  const draft = generated || (value && !value.startsWith('••') ? value : '')

  const save = useMutation((v: string | null) => axios.put('/api/admin/platform-keys', { name: k.name, value: v }), {
    onSuccess: (_r, v) => { toast.success(v === null ? t('removed') : t('saved')); setValue(''); setGenerated(''); setConfirm(false); onSaved() },
    onError: e => { toast.error(errText(t, e)) },
  })
  const id = `pk-${k.name}`

  return (
    <div className="border-b border-line-soft py-4 last:border-0">
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <label htmlFor={id} dir="ltr" className="break-all font-mono text-[13px] font-semibold text-ink">{k.name}</label>
        <Badge tone={SOURCE_TONE[k.source]} size="sm" dot>{t(`source_${k.source}`)}</Badge>
      </div>
      <p id={`${id}-hint`} className="mb-2 text-xs leading-relaxed text-muted">{t(`hint_${k.name}` as keyof typeof messages.en)}</p>
      {generated ? (
        <div className="space-y-2 rounded-field border border-brand-teal/30 bg-chip/40 p-3">
          <div className="flex items-center gap-2">
            <code dir="ltr" className="min-w-0 flex-1 break-all font-mono text-xs text-ink">{generated}</code>
            <CopyButton text={generated} />
          </div>
          <p className="text-xs text-muted">{t('generatedNote')}</p>
        </div>
      ) : k.format === 'service_account_json' ? (
        // Multiline JSON paste; once saved only the client_email is shown (never the key).
        <div className="space-y-2">
          {stored && (
            <div className="flex flex-wrap items-center gap-2 rounded-field border border-line bg-surface-2 px-3 py-2">
              <KeyIcon className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
              <span className="text-xs text-muted">{t('serviceAccountSet')}</span>
              <code dir="ltr" className="min-w-0 break-all font-mono text-xs text-ink">{stored}</code>
            </div>
          )}
          <Textarea id={id} aria-describedby={`${id}-hint`} dir="ltr" rows={value ? 8 : 3} spellCheck={false} autoComplete="off"
            className="font-mono text-xs" value={value} onChange={e => setValue(e.target.value)} placeholder={t('jsonPlaceholder')} />
        </div>
      ) : (
        <SecretField id={id} aria-describedby={`${id}-hint`} stored={stored} value={value || stored} onChange={setValue}
          placeholder={k.kind === 'url' ? 'https://' : undefined} />
      )}
      {k.stored && k.envSet && <p className="mt-1.5 text-xs text-muted">{t('envAlsoSet')}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {draft && <Button size="sm" icon={KeyIcon} loading={save.isLoading} disabled={!canSave} onClick={() => save.mutate(draft)}>{t('save')}</Button>}
        {draft && <Button size="sm" variant="ghost" onClick={() => { setValue(''); setGenerated('') }}>{t('cancel')}</Button>}
        {!draft && k.generate && <Button size="sm" variant="secondary" icon={SparklesIcon} disabled={!canSave} onClick={() => setGenerated(randomToken())}>{t('generate')}</Button>}
        {!draft && k.stored && <Button size="sm" variant="danger-soft" onClick={() => setConfirm(true)}>{t('removeValue')}</Button>}
      </div>
      <ConfirmDialog destructive open={confirm} onClose={() => setConfirm(false)} loading={save.isLoading}
        onConfirm={() => save.mutate(null)} confirmLabel={t('removeValue')} cancelLabel={t('cancel')}
        title={t('removeValue')} description={t('removeConfirm', { name: k.name, fallback: k.envSet ? t('fallbackEnv') : t('fallbackNone') })} />
    </div>
  )
}

function ProviderCard({ id, icon, keys, urls, testable, t, onSaved, canSave }: {
  id: PlatformProviderId; icon: React.ElementType; keys: KeyStatus[]; urls: ProviderUrl[]; testable: boolean; t: T; onSaved: () => void; canSave: boolean
}) {
  const [result, setResult] = useState<TestResp | null>(null)
  const test = useMutation(() => axios.post<TestResp>('/api/admin/platform-keys', { provider: id }).then(r => r.data), {
    onSuccess: r => setResult(r),
    onError: () => setResult({ ok: false, code: 'unreachable' }),
  })
  const required = keys.filter(k => !OPTIONAL.has(k.name))
  const set = required.filter(k => k.source !== 'missing').length
  const status = set === required.length ? 'ready' : set === 0 ? 'missing' : 'partial'
  const urlLabel = (u: ProviderUrl) => u.id.startsWith('oauthRedirect_')
    ? t('url_oauthRedirectFor', { name: COMMERCE_NAMES[u.id.slice(14)] || u.id.slice(14) })
    : t(`url_${u.id}` as keyof typeof messages.en)

  return (
    <Card padding="none" id={`provider-${id}`} className="scroll-mt-24">
      <CardHeader divider icon={icon} title={t(`prov_${id}` as keyof typeof messages.en)}
        action={<Badge tone={status === 'ready' ? 'success' : status === 'partial' ? 'warning' : 'neutral'} dot>
          {status === 'ready' ? t('statusReady') : status === 'partial' ? t('statusPartial') : t('statusMissing')}
        </Badge>} />
      <div className="space-y-5 px-5 pb-5 pt-4 sm:px-[22px]">
        <p className="text-sm text-muted">{t(`provDesc_${id}` as keyof typeof messages.en)}</p>

        {urls.length > 0 && (
          <section aria-labelledby={`urls-${id}`} className="rounded-xl bg-surface-2 p-3.5">
            <h3 id={`urls-${id}`} className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-ink"><LinkIcon className="h-4 w-4" aria-hidden="true" />{t('urlsTitle')}</h3>
            <ul className="space-y-2">
              {urls.map(u => (
                <li key={u.id} className="min-w-0">
                  <p className="text-xs text-muted">{urlLabel(u)}</p>
                  <div className="flex items-center gap-1">
                    <code dir="ltr" className="min-w-0 flex-1 break-all font-mono text-xs text-ink">{u.value}</code>
                    <CopyButton text={u.value} label={urlLabel(u)} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label={t('keysTitle')}>
          {keys.map(k => <KeyRow key={k.name} k={k} t={t} onSaved={onSaved} canSave={canSave} />)}
        </section>

        {testable && (
          <div className="space-y-2">
            <Button variant="secondary" size="sm" icon={BoltIcon} loading={test.isLoading} onClick={() => { setResult(null); test.mutate() }}>{t('test')}</Button>
            {result && (
              <Notice tone={result.ok ? 'success' : 'danger'} icon={result.ok ? CheckCircleIcon : XCircleIcon}>{testText(t, result)}</Notice>
            )}
          </div>
        )}

        <details className="group rounded-xl border border-line-soft p-3.5">
          <summary className="cursor-pointer text-sm font-semibold text-ink">{t('stepsTitle')}</summary>
          <Steps className="mt-3" items={stepsFor(id, t)} />
          <Button className="mt-3" size="sm" variant="ghost" icon={BookOpenIcon} href={DOCS}>{t('openGuide')}</Button>
        </details>
      </div>
    </Card>
  )
}

export default function PlatformKeysPage() {
  const { t } = useAdminT(messages)
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch } = useQuery<Resp>('admin-platform-keys', () => axios.get('/api/admin/platform-keys').then(r => r.data))
  const byProvider = useMemo(() => {
    const m = new Map<PlatformProviderId, KeyStatus[]>()
    for (const k of data?.keys || []) m.set(k.provider, [...(m.get(k.provider) || []), k])
    return m
  }, [data])
  const onSaved = () => { qc.invalidateQueries('admin-platform-keys') }
  const canSave = data?.encryption !== 'none'

  return (
    <AdminLayout title={t('title')}>
      <PageHeader className="mb-6" eyebrow={t('eyebrow')} title={t('title')} description={t('description')} />

      {isError ? <ErrorState onRetry={() => refetch()} /> : (
        <div className="mx-auto max-w-4xl space-y-5">
          <Notice tone="info" icon={InformationCircleIcon} title={t('howTitle')}>{t('howBody')}</Notice>
          {data?.encryption === 'derived' && <Notice tone="warning" icon={ExclamationTriangleIcon}>{t('encDerived')}</Notice>}
          {data?.encryption === 'none' && <Notice tone="danger" icon={ExclamationTriangleIcon}>{t('encNone')}</Notice>}
          {data && !data.appUrlSet && <Notice tone="warning" icon={ExclamationTriangleIcon}>{t('appUrlMissing')}</Notice>}

          <nav aria-label={t('jumpTo')} className="flex flex-wrap gap-2">
            {PROVIDERS.map(p => (
              <a key={p.id} href={`#provider-${p.id}`} className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-body hover:border-brand-teal hover:text-ink">
                {t(`prov_${p.id}` as keyof typeof messages.en)}
              </a>
            ))}
          </nav>

          {isLoading || !data ? (
            <div className="space-y-5">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={6} /></Card>)}</div>
          ) : (
            <div className="space-y-5">
              {PROVIDERS.map(p => (
                <ProviderCard key={p.id} id={p.id} icon={p.icon} keys={byProvider.get(p.id) || []} urls={data.urls[p.id] || []}
                  testable={data.testable.includes(p.id)} t={t} onSaved={onSaved} canSave={canSave} />
              ))}
            </div>
          )}
        </div>
      )}
    </AdminLayout>
  )
}
