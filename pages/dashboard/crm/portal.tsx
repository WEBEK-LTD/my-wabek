// CRM → Customer portal (#113): settings, branding, sections, sign-in, activity.
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, ChatBubbleLeftRightIcon, ClipboardDocumentIcon, ClockIcon, GlobeAltIcon, KeyIcon, LinkIcon, PaintBrushIcon,
  ExclamationTriangleIcon, PhoneIcon, Squares2X2Icon, UserGroupIcon, UsersIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatCard, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { NotReadyGate, UpgradeGate } from '@/components/portal/Gate'
import { useT } from '@/lib/i18n-local'
import { LANGUAGES } from '@/lib/i18n'
import { sendErrorText } from '@/lib/send-error-text'
import messages from '@/locales/dashboard/extension-portal/portal'
import common from '@/locales/dashboard/extension-portal/common'
import { inkOn, PORTAL_SECTIONS, type PortalSection } from '@/lib/portal/core'

type Settings = {
  enabled: boolean; slug: string | null; business_name: string | null; logo_url: string | null; brand_color: string; welcome_text: string | null
  support_phone: string | null; support_email: string | null; sections: Record<PortalSection, boolean>; allow_ticket_create: boolean
  instance_id: string | null; session_days: number; custom_domain: string | null; default_language: string | null
}
interface Overview {
  access: { allowed: boolean }; migrated: boolean; settings?: Settings; available_sections?: Record<PortalSection, boolean>; portal_url?: string | null
  instances?: { id: string; display_name: string | null; phone_number: string | null; status: string | null }[]
  stats?: { active_sessions: number; logins_30d: number }
  code_problem?: { at: string; count: number; reason: string; error: string | null; templates: string[] } | null
}
interface Activity {
  activity: { id: string; kind: string; created_at: string; contact: { name: string | null; phone: string } | null }[]
  sessions: { id: string; contact_id: string; phone: string; created_at: string; last_seen_at: string | null; contact: { name: string | null; phone: string } | null }[]
}

const FIELDS: (keyof Settings)[] = ['enabled', 'slug', 'business_name', 'logo_url', 'brand_color', 'welcome_text', 'support_phone', 'support_email', 'sections',
  'allow_ticket_create', 'instance_id', 'session_days', 'custom_domain', 'default_language']
const LANGS = LANGUAGES.map(l => ({ value: l.code, label: l.name }))
const appHost = () => (typeof window !== 'undefined' ? window.location.host : 'waabek.com')

function Section({ icon, title, desc, children }: { icon: React.ElementType; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <Card padding="none">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={icon} title={title} />
      <div className="flex flex-col gap-4 px-5 pb-6 pt-3 sm:px-6">
        {desc && <p className="text-sm leading-relaxed text-muted">{desc}</p>}
        {children}
      </div>
    </Card>
  )
}

function Preview({ f }: { f: Settings }) {
  const { t } = useT(messages)
  const ink = inkOn(f.brand_color)
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface-2" aria-label={t('preview')}>
      <div className="h-16" style={{ background: f.brand_color }} />
      <div className="-mt-8 flex flex-col items-center gap-2 px-4 pb-5 text-center">
        <span className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border-4 border-surface bg-surface text-lg font-bold text-ink shadow-card">
          {f.logo_url ? <img src={f.logo_url} alt="" className="h-full w-full object-cover" /> : (f.business_name || '·').trim().charAt(0).toUpperCase()}
        </span>
        <p className="font-semibold text-ink" dir="auto">{f.business_name || '—'}</p>
        {f.welcome_text && <p className="line-clamp-2 text-xs text-muted" dir="auto">{f.welcome_text}</p>}
        <span className="mt-1 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold" style={{ background: f.brand_color, color: ink }}>
          <ChatBubbleLeftRightIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('preview_signin')}
        </span>
      </div>
    </div>
  )
}

/** Customers see "code sent" whatever happens, so the account has to hear that nothing arrives. */
function CodeProblem({ p }: { p: NonNullable<Overview['code_problem']> }) {
  const { t, lang, fmtNumber, fmtRelative } = useT(messages)
  const why = p.reason === 'template_failed' ? t('code_template', { names: p.templates.join(', ') || '—' }) + (p.error ? ` ${sendErrorText(p.error, lang)}` : '')
    : p.reason === 'send_failed' || p.reason === 'internal' ? sendErrorText(p.error || '', lang) : sendErrorText(p.reason, lang)
  return (
    <div role="status" className="flex items-start gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
      <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">{t('code_problem', { n: fmtNumber(p.count), when: fmtRelative(p.at) })}</p>
        <p className="mt-0.5 break-words">{why}</p>
      </div>
    </div>
  )
}

function SettingsTab({ o }: { o: Overview }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const canEdit = usePermissions().can('portal', 'edit')
  const [f, setF] = useState<Settings>(o.settings!)
  const [errors, setErrors] = useState<Record<string, string>>({})
  useEffect(() => { setF(o.settings!) }, [o.settings])
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setF(x => ({ ...x, [k]: v }))
  const dirty = FIELDS.some(k => JSON.stringify(f[k] ?? null) !== JSON.stringify(o.settings![k] ?? null))
  const save = useMutation(() => {
    const body: Record<string, unknown> = {}
    for (const k of FIELDS) body[k] = f[k] === '' ? null : f[k]
    return axios.put('/api/portal/settings', body).then(r => r.data)
  }, {
    onSuccess: () => { setErrors({}); qc.invalidateQueries('portal-overview'); toast.success(t('saved')) },
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { code?: string; errors?: { field: string; code: string }[] } } }).response?.data
      if (d?.errors?.length) setErrors(Object.fromEntries(d.errors.map(x => [x.field, t(`f_${x.code}` as 'f_invalid') || t('f_invalid')])))
      toast.error(d?.code === 'slug_taken' ? t('err_slug_taken') : d?.code === 'slug_required' ? t('err_slug_required') : d?.code === 'invalid' ? t('err_invalid') : apiError(e, tc('save_failed')))
    },
  })
  const ro = !canEdit
  const avail = o.available_sections!
  const link = f.slug ? `${typeof window !== 'undefined' ? window.location.origin : ''}/portal/${f.slug}` : null
  const connected = (o.instances || []).filter(i => i.status === 'connected')

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <Section icon={GlobeAltIcon} title={t('s_portal')} desc={t('s_portal_desc')}>
          <Switch checked={f.enabled} onChange={v => set('enabled', v)} disabled={ro} label={t('enabled')} description={t('enabled_desc')} />
          <Field label={t('slug')} hint={errors.slug ? undefined : t('slug_hint')} error={errors.slug} required>
            <div dir="ltr"><Input dir="ltr" value={f.slug || ''} maxLength={48} disabled={ro} invalid={!!errors.slug} startAdornment={<span className="text-xs text-muted">/portal/</span>}
              onChange={e => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} /></div>
          </Field>
          {link && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line-soft bg-surface-2 px-3 py-2">
              <LinkIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-body" dir="ltr">{link}</span>
              <Button size="xs" variant="ghost" icon={ClipboardDocumentIcon} onClick={() => navigator.clipboard?.writeText(link).then(() => toast.success(tc('copied')))}>{t('copy_link')}</Button>
            </div>
          )}
        </Section>

        <Section icon={Squares2X2Icon} title={t('s_sections')} desc={t('s_sections_desc')}>
          <div className="grid gap-2 sm:grid-cols-2">
            {PORTAL_SECTIONS.map(s => (
              <div key={s} className={cn('flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2 px-3.5 py-3', !avail[s] && 'opacity-70')}>
                <Switch className="flex-1" size="sm" checked={f.sections[s] && avail[s]} disabled={ro || !avail[s]}
                  onChange={v => set('sections', { ...f.sections, [s]: v })} label={t(`sec_${s}` as 'sec_orders')}
                  description={!avail[s] ? t('not_in_plan') : s === 'files' ? t('sec_files_hint') : undefined} />
              </div>
            ))}
          </div>
          {avail.tickets && f.sections.tickets && (
            <Switch checked={f.allow_ticket_create} onChange={v => set('allow_ticket_create', v)} disabled={ro} label={t('allow_ticket_create')} />
          )}
        </Section>

        <Section icon={KeyIcon} title={t('s_signin')} desc={t('s_signin_desc')}>
          {connected.length === 0 && <p role="status" className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{t('no_number')}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('instance')}>
              <Select value={f.instance_id || ''} disabled={ro} onChange={e => set('instance_id', e.target.value || null)}
                options={[{ value: '', label: t('instance_default') }, ...(o.instances || []).map(i => ({ value: i.id, label: `${i.display_name || i.phone_number || i.id.slice(0, 8)}${i.status === 'connected' ? '' : ' ·  ⚠'}` }))]} />
            </Field>
            <Field label={t('session_days')} error={errors.session_days}>
              <Input type="number" dir="ltr" min={1} max={90} value={f.session_days} disabled={ro} onChange={e => set('session_days', Math.max(1, Math.min(90, parseInt(e.target.value) || 1)))} />
            </Field>
          </div>
          <p className="flex items-start gap-2 text-xs leading-relaxed text-muted"><ClockIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('limits_note')}</p>
        </Section>

        <Section icon={PhoneIcon} title={t('s_contact')} desc={t('s_contact_desc')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('support_phone')} error={errors.support_phone}>
              <Input type="tel" dir="ltr" value={f.support_phone || ''} placeholder="+" disabled={ro} invalid={!!errors.support_phone} onChange={e => set('support_phone', e.target.value)} />
            </Field>
            <Field label={t('support_email')} error={errors.support_email}>
              <Input type="email" dir="ltr" value={f.support_email || ''} disabled={ro} invalid={!!errors.support_email} onChange={e => set('support_email', e.target.value)} />
            </Field>
          </div>
        </Section>

        <Section icon={GlobeAltIcon} title={t('s_domain')} desc={t('s_domain_desc')}>
          <Field label={t('custom_domain')} error={errors.custom_domain}>
            <Input dir="ltr" value={f.custom_domain || ''} placeholder={t('domain_ph')} disabled={ro} invalid={!!errors.custom_domain} onChange={e => set('custom_domain', e.target.value)} />
          </Field>
          {f.custom_domain && <p className="text-xs leading-relaxed text-muted">{t('domain_note', { domain: f.custom_domain, host: appHost() })}</p>}
        </Section>
      </div>

      <div className="flex min-w-0 flex-col gap-6 lg:sticky lg:top-6">
        <Section icon={PaintBrushIcon} title={t('s_brand')} desc={t('s_brand_desc')}>
          <Preview f={f} />
          <Field label={t('business_name')}>
            <Input value={f.business_name || ''} maxLength={120} disabled={ro} onChange={e => set('business_name', e.target.value)} dir="auto" />
          </Field>
          <Field label={t('logo_url')} hint={errors.logo_url ? undefined : t('logo_hint')} error={errors.logo_url}>
            <Input dir="ltr" type="url" value={f.logo_url || ''} placeholder="https://" disabled={ro} invalid={!!errors.logo_url} onChange={e => set('logo_url', e.target.value)} />
          </Field>
          <Field label={t('brand_color')} error={errors.brand_color}>
            <div className="flex items-center gap-2">
              <input type="color" aria-label={t('brand_color')} value={f.brand_color} disabled={ro} onChange={e => set('brand_color', e.target.value.toUpperCase())}
                className="h-10 w-12 cursor-pointer rounded-lg border border-line bg-surface p-1" />
              <Input dir="ltr" value={f.brand_color} maxLength={7} disabled={ro} className="font-mono" onChange={e => set('brand_color', e.target.value)} />
            </div>
          </Field>
          <Field label={t('welcome_text')}>
            <Textarea rows={3} maxLength={600} value={f.welcome_text || ''} placeholder={t('welcome_ph')} disabled={ro} onChange={e => set('welcome_text', e.target.value)} dir="auto" />
          </Field>
          <Field label={t('default_language')}>
            <Select value={f.default_language || ''} disabled={ro} onChange={e => set('default_language', e.target.value || null)} options={[{ value: '', label: t('lang_auto') }, ...LANGS]} />
          </Field>
        </Section>
      </div>

      {canEdit && dirty && (
        <div className="sticky bottom-4 z-10 flex justify-end gap-2 rounded-2xl border border-line bg-surface/95 p-3 shadow-dropdown backdrop-blur lg:col-span-2">
          <Button variant="ghost" onClick={() => { setF(o.settings!); setErrors({}) }}>{t('discard')}</Button>
          <Button onClick={() => save.mutate()} loading={save.isLoading}>{t('save')}</Button>
        </div>
      )}
    </div>
  )
}

function ActivityTab() {
  const { t, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const canEdit = usePermissions().can('portal', 'edit')
  const q = useQuery<Activity>('portal-activity', () => axios.get('/api/portal/activity').then(r => r.data), { retry: 1 })
  const signOut = useMutation((id: string) => axios.delete(`/api/portal/activity?session_id=${id}`), {
    onSuccess: () => { qc.invalidateQueries('portal-activity'); qc.invalidateQueries('portal-overview'); toast.success(t('signed_out')) },
    onError: (e: unknown) => void toast.error(apiError(e, tc('save_failed'))),
  })
  if (q.isLoading) return <div className="grid gap-6 lg:grid-cols-2"><Card><Skeleton lines={6} /></Card><Card><Skeleton lines={6} /></Card></div>
  if (q.isError || !q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  const who = (c: { name: string | null; phone: string } | null) => (c?.name || c?.phone ? `\u2068${c.name || `+${c.phone.replace(/^\+/, '')}`}\u2069` : t('unknown_customer'))
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <Card padding="none">
        <CardHeader className="px-5 pt-5 sm:px-6" icon={ClockIcon} title={t('act_title')} />
        {q.data.activity.length === 0 ? <EmptyState size="sm" icon={ClockIcon} title={t('act_empty')} description={t('act_empty_desc')} /> : (
          <ul className="mt-3 divide-y divide-line-soft border-t border-line-soft">
            {q.data.activity.map(a => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-chip text-brand-ink"><UsersIcon className="h-4 w-4" aria-hidden="true" /></span>
                <p className="min-w-0 flex-1 text-sm text-body">{a.kind === 'code_failed' && !a.contact ? t('act_code_failed_all') : <><b className="text-ink" dir="auto">{who(a.contact)}</b> {t(`act_${a.kind}` as 'act_login')}</>}</p>
                <time className="shrink-0 text-xs text-muted" dateTime={a.created_at}>{fmtRelative(a.created_at)}</time>
              </li>
            ))}
          </ul>
        )}
        <div className="h-2" />
      </Card>
      <Card padding="none">
        <CardHeader className="px-5 pt-5 sm:px-6" icon={UserGroupIcon} title={t('sessions_title')} />
        {q.data.sessions.length === 0 ? <EmptyState size="sm" icon={UserGroupIcon} title={t('sessions_empty')} description={t('sessions_empty_desc')} /> : (
          <ul className="mt-3 divide-y divide-line-soft border-t border-line-soft">
            {q.data.sessions.map(s => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 px-5 py-3 sm:px-6">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink" dir="auto">{who(s.contact)}</p>
                  <p className="text-xs text-muted">{t('last_seen', { when: fmtRelative(s.last_seen_at || s.created_at) })}</p>
                </div>
                {canEdit && <Button size="sm" variant="danger-soft" loading={signOut.isLoading && signOut.variables === s.id} onClick={() => signOut.mutate(s.id)}>{t('sign_out')}</Button>}
              </li>
            ))}
          </ul>
        )}
        <div className="h-2" />
      </Card>
    </div>
  )
}

export default function PortalSettingsPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const tab = router.query.tab === 'activity' ? 'activity' : 'settings'
  const q = useQuery<Overview>('portal-overview', () => axios.get('/api/portal/settings').then(r => r.data), { retry: 1 })
  const o = q.data
  const shown = useMemo(() => (o?.settings && o.available_sections ? PORTAL_SECTIONS.filter(s => o.settings!.sections[s] && o.available_sections![s]).length : 0), [o])
  const live = !!(o?.settings?.enabled && o.portal_url)
  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={live ? <>
            <Button variant="secondary" icon={ClipboardDocumentIcon} onClick={() => navigator.clipboard?.writeText(o!.portal_url!).then(() => toast.success(tc('copied')))}>{t('copy_link')}</Button>
            <Button href={o!.portal_url!} external icon={ArrowTopRightOnSquareIcon}>{t('open_portal')}</Button>
          </> : undefined}>
          {o?.access.allowed && o.migrated && (
            <Tabs idPrefix="portal" value={tab} onChange={id => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })} aria-label={t('title')}
              tabs={[{ id: 'settings', label: t('tab_settings') }, { id: 'activity', label: t('tab_activity') }]} />
          )}
        </PageHeader>
        {q.isLoading ? (
          <div className="flex flex-col gap-6" aria-busy="true">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div>
            <Card><Skeleton lines={8} /></Card>
          </div>
        ) : q.isError || !o ? (
          <Card><LoadError onRetry={() => q.refetch()} /></Card>
        ) : !o.access.allowed ? (
          <UpgradeGate feature="portal" />
        ) : !o.migrated ? (
          <NotReadyGate />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label={t('stat_status')} value={<Badge tone={live ? 'success' : 'neutral'} dot>{live ? t('status_on') : t('status_off')}</Badge>} icon={GlobeAltIcon} />
              <StatCard label={t('stat_sessions')} value={fmtNumber(o.stats?.active_sessions ?? 0)} icon={UserGroupIcon} />
              <StatCard label={t('stat_logins')} value={fmtNumber(o.stats?.logins_30d ?? 0)} icon={KeyIcon} />
              <StatCard label={t('stat_sections')} value={fmtNumber(shown)} icon={Squares2X2Icon} />
            </div>
            {o.settings?.enabled && o.code_problem && <CodeProblem p={o.code_problem} />}
            {tab === 'activity' ? <ActivityTab /> : <SettingsTab o={o} />}
          </>
        )}
      </div>
    </DashboardLayout>
  )
}
