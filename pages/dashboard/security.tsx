// Governance → Login security (#101): sessions, 2FA enforcement, IP allow-list, SSO (OIDC).
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ComputerDesktopIcon, DevicePhoneMobileIcon, FingerPrintIcon, GlobeAltIcon, KeyIcon, LifebuoyIcon, LinkIcon, ShieldCheckIcon,
  ArrowRightOnRectangleIcon, ClipboardDocumentIcon, InformationCircleIcon, CheckCircleIcon, ExclamationTriangleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Skeleton, Switch, Tabs, Textarea } from '@/components/ui'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { RoleBadge, useGovError, SectionHead } from '@/components/governance/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/governance/security'
import common from '@/locales/dashboard/governance/common'
import impMessages from '@/locales/dashboard/impersonation'

type Tab = 'sessions' | 'rules' | 'sso'
interface Session { id: string; user_id: string; method: string; device: string | null; ip_address: string | null; created_at: string; last_seen_at: string; person?: { id: string; name: string; email: string; role: string } | null }

export default function SecurityPage() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const tab: Tab = router.query.tab === 'rules' || router.query.tab === 'sso' ? router.query.tab : 'sessions'
  const setTab = (id: string) => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })
  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}>
          <Tabs idPrefix="security" value={tab} onChange={setTab} aria-label={t('title')}
            tabs={[
              { id: 'sessions', label: t('tab_sessions'), icon: ComputerDesktopIcon },
              { id: 'rules', label: t('tab_rules'), icon: ShieldCheckIcon },
              { id: 'sso', label: t('tab_sso'), icon: KeyIcon },
            ]} />
        </PageHeader>
        {tab === 'sessions' && <SessionsTab />}
        {tab === 'rules' && <RulesTab />}
        {tab === 'sso' && <SsoTab />}
      </div>
    </DashboardLayout>
  )
}

function methodLabel(t: (k: never) => string, m: string) {
  const key = `method_${m}`
  return key in messages.en ? t(key as never) : m
}

function SessionRow({ s, current, onEnd, ending }: { s: Session; current: boolean; onEnd?: () => void; ending?: boolean }) {
  const { t, fmtRelative, fmtDateTime } = useT(messages)
  const { t: ti } = useT(impMessages)
  // Admin "Log in as user": labelled in the reader's language, never as a device.
  const support = s.method === 'support'
  const mobile = !support && /iOS|Android|App/.test(s.device || '')
  const Icon = support ? LifebuoyIcon : mobile ? DevicePhoneMobileIcon : ComputerDesktopIcon
  return (
    <li className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:px-6">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
            {s.person ? s.person.name : support ? ti('session_label') : s.device || '—'}
            {s.person && <RoleBadge role={s.person.role} />}
            {support && <Badge size="sm" tone="warning">{ti('audit_tag')}</Badge>}
            {current && <Badge size="sm" tone="success" dot>{t('this_device')}</Badge>}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {s.person ? `${s.device || '—'} · ` : ''}{methodLabel(t as never, s.method)}
            {s.ip_address && <> · <bdi dir="ltr">{t('ip', { ip: s.ip_address })}</bdi></>}
          </p>
          {support && <p className="text-xs text-muted">{ti('session_hint')}</p>}
          <p className="text-xs text-muted">
            <span title={fmtDateTime(s.last_seen_at)}>{t('last_active', { when: fmtRelative(s.last_seen_at) })}</span> · <span title={fmtDateTime(s.created_at)}>{t('signed_in', { when: fmtRelative(s.created_at) })}</span>
          </p>
        </div>
      </div>
      {onEnd && !current && <Button size="sm" variant="secondary" icon={ArrowRightOnRectangleIcon} loading={ending} onClick={onEnd}>{t('end_session')}</Button>}
    </li>
  )
}

function SessionsTab() {
  const { t } = useT(messages)
  const govError = useGovError()
  const qc = useQueryClient()
  const q = useQuery<{ mine: Session[]; team: Session[] | null; current: string | null }>('gov-sessions', () => axios.get('/api/governance/security/sessions').then(r => r.data), { retry: false })
  const [busy, setBusy] = useState<string | null>(null)
  const end = useMutation((body: Record<string, unknown>) => axios.delete('/api/governance/security/sessions', { data: body }), {
    onSuccess: () => { toast.success(t('ended')); qc.invalidateQueries('gov-sessions') },
    onError: (e: unknown) => void toast.error(govError(e)),
    onSettled: () => setBusy(null),
  })
  if (q.isError) return <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
  if (q.isLoading || !q.data) return <Card><Skeleton lines={6} /></Card>
  const others = q.data.mine.filter(s => s.id !== q.data!.current)
  const byMember = new Map<string, Session[]>()
  for (const s of q.data.team || []) byMember.set(s.user_id, [...(byMember.get(s.user_id) || []), s])
  return (
    <>
      <Card padding="none">
        <SectionHead className="px-5 pt-5 sm:px-6" title={t('my_sessions')} subtitle={t('my_sessions_d')} icon={FingerPrintIcon}
            action={others.length > 0 ? <Button size="sm" variant="secondary" loading={busy === 'others'} onClick={() => { setBusy('others'); end.mutate({ all_others: true }) }}>{t('end_others')}</Button> : undefined} />
        {q.data.mine.length === 0 ? <EmptyState size="sm" icon={ComputerDesktopIcon} title={t('no_sessions')} /> : (
          <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
            {q.data.mine.map(s => <SessionRow key={s.id} s={s} current={s.id === q.data!.current} ending={busy === s.id} onEnd={() => { setBusy(s.id); end.mutate({ id: s.id }) }} />)}
          </ul>
        )}
        <p className="flex gap-2 border-t border-line-soft px-5 py-3 text-xs text-muted sm:px-6"><InformationCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('older_note')}</p>
      </Card>
      {q.data.team && (
        <Card padding="none">
          <SectionHead className="px-5 pt-5 sm:px-6" title={t('team_sessions')} subtitle={t('team_sessions_d')} icon={ComputerDesktopIcon} />
          {byMember.size === 0 ? <EmptyState size="sm" icon={ComputerDesktopIcon} title={t('no_team_sessions')} /> : (
            <div className="mt-4 divide-y divide-line-soft border-t border-line-soft">
              {[...byMember.entries()].map(([memberId, list]) => (
                <div key={memberId}>
                  <div className="flex items-center justify-between gap-3 bg-surface-2 px-5 py-2 sm:px-6">
                    <span className="flex items-center gap-2 text-sm font-medium text-ink"><Avatar name={list[0].person?.name || '?'} size="xs" />{list[0].person?.name || '—'}</span>
                    {list[0].person?.role !== 'owner' && <Button size="sm" variant="ghost" loading={busy === memberId} onClick={() => { setBusy(memberId); end.mutate({ member_id: memberId }) }}>{t('end_member')}</Button>}
                  </div>
                  <ul className="divide-y divide-line-soft">
                    {list.map(s => <SessionRow key={s.id} s={{ ...s, person: null }} current={false} ending={busy === s.id} onEnd={() => { setBusy(s.id); end.mutate({ id: s.id }) }} />)}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </>
  )
}

interface Rules {
  settings: { enforce_2fa_members: boolean; ip_allowlist_enabled: boolean; ip_allowlist: string[]; ip_allowlist_api: boolean; ip_owner_exempt: boolean }
  current_ip: string; is_owner: boolean; members: { id: string; name: string; email: string; role: string; two_factor: boolean }[]
}

function RulesTab() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const q = useQuery<Rules>('gov-security', () => axios.get('/api/governance/security').then(r => r.data), { retry: false })
  const [list, setList] = useState('')
  const [enabled, setEnabled] = useState(false)
  const [exempt, setExempt] = useState(true)
  const [api, setApi] = useState(false)
  // Typed and not saved yet: a refetch (after a switch above) keeps it.
  const dirty = useRef(false)
  const edit = <T,>(set: (v: T) => void) => (v: T) => { dirty.current = true; set(v) }
  useEffect(() => {
    if (!q.data || dirty.current) return
    setList(q.data.settings.ip_allowlist.join('\n')); setEnabled(q.data.settings.ip_allowlist_enabled)
    setExempt(q.data.settings.ip_owner_exempt); setApi(q.data.settings.ip_allowlist_api)
  }, [q.data])
  const save = useMutation((body: Record<string, unknown>) => axios.put('/api/governance/security', body), {
    onSuccess: (_, body) => { if ('ip_allowlist' in body) dirty.current = false; toast.success(t('rules_saved')); qc.invalidateQueries('gov-security') },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  if (q.isError) return <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
  if (q.isLoading || !q.data) return <Card><Skeleton lines={8} /></Card>
  const d = q.data
  const missing = d.members.filter(m => !m.two_factor)
  const entries = list.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean)
  return (
    <>
      <Card>
        <Switch checked={d.settings.enforce_2fa_members} disabled={save.isLoading} onChange={v => save.mutate({ enforce_2fa_members: v })} label={t('tfa_title')} description={t('tfa_desc')} />
        {d.members.length > 0 && (
          <div className="mt-4 border-t border-line-soft pt-4">
            {missing.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-success"><CheckCircleIcon className="h-5 w-5" aria-hidden="true" />{t('tfa_all_on')}</p>
            ) : (
              <>
                <p className="flex items-center gap-2 text-sm text-warning"><ExclamationTriangleIcon className="h-5 w-5" aria-hidden="true" />{t('tfa_missing', { n: fmtNumber(missing.length) })}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">{missing.slice(0, 12).map(m => <Badge key={m.id} size="sm">{m.name}</Badge>)}</div>
              </>
            )}
          </div>
        )}
      </Card>
      <Card>
        <SectionHead title={t('ip_title')} subtitle={t('ip_desc')} icon={GlobeAltIcon} />
        <div className="mt-5 flex flex-col gap-5">
          <Switch checked={enabled} onChange={edit(setEnabled)} label={t('ip_enabled')} />
          <Field label={t('ip_entries')} hint={t('ip_entries_hint')}>
            <Textarea dir="ltr" rows={5} value={list} onChange={e => edit(setList)(e.target.value)} className="font-mono text-[13px]" placeholder={'203.0.113.0/24\n198.51.100.7'} />
          </Field>
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-2 px-4 py-3 text-sm">
            <span className="text-body">{t('ip_current', { ip: '' })}<bdi dir="ltr" className="font-mono font-semibold text-ink">{d.current_ip || '—'}</bdi></span>
            {d.current_ip && !entries.includes(d.current_ip) && (
              <Button size="sm" variant="secondary" onClick={() => edit(setList)((list.trim() ? `${list.trim()}\n` : '') + d.current_ip)}>{t('ip_add_mine')}</Button>
            )}
          </div>
          {d.is_owner && <Switch checked={exempt} onChange={edit(setExempt)} label={t('ip_owner_exempt')} description={t('ip_owner_exempt_d')} />}
          <Switch checked={api} onChange={edit(setApi)} label={t('ip_api')} description={t('ip_api_d')} />
          <p className="flex gap-2 text-xs text-muted"><InformationCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('ip_recovery')}</p>
          <div className="flex justify-end border-t border-line-soft pt-4">
            <Button loading={save.isLoading} onClick={() => save.mutate({ ip_allowlist_enabled: enabled, ip_allowlist: entries, ip_owner_exempt: exempt, ip_allowlist_api: api })}>{tc('save')}</Button>
          </div>
        </div>
      </Card>
    </>
  )
}

interface Sso {
  settings: { sso_enabled: boolean; sso_enforced: boolean; sso_provider: 'google' | 'microsoft' | 'oidc' | null; sso_issuer: string | null; sso_client_id: string | null; sso_client_secret_set: boolean; sso_domains: string[] }
  redirect_uri: string; tenant: string | null; can_edit: boolean
}

function SsoTab() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const q = useQuery<Sso>('gov-sso', () => axios.get('/api/governance/security/sso').then(r => r.data), { retry: false })
  const dirty = useRef(false)
  const [f, fill] = useState({ provider: 'google' as 'google' | 'microsoft' | 'oidc', domains: '', tenant: '', issuer: '', client_id: '', secret: '' })
  const setF = (next: (p: typeof f) => typeof f) => { dirty.current = true; fill(next) }
  useEffect(() => {
    if (!q.data || dirty.current) return
    const s = q.data.settings
    fill({ provider: s.sso_provider || 'google', domains: s.sso_domains.join(', '), tenant: q.data.tenant || '', issuer: s.sso_provider === 'oidc' ? s.sso_issuer || '' : '', client_id: s.sso_client_id || '', secret: '' })
  }, [q.data])
  const save = useMutation((body: Record<string, unknown>) => axios.put('/api/governance/security/sso', body), {
    onSuccess: (_, body) => { if ('sso_domains' in body) dirty.current = false; toast.success(t('sso_saved')); qc.invalidateQueries('gov-sso') },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const test = useMutation(() => axios.post('/api/governance/security/sso', { test: true }).then(r => r.data as { ok: boolean }), {
    onSuccess: r => void (r.ok ? toast.success(t('sso_test_ok')) : toast.error(t('sso_test_fail'))),
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  if (q.isError) return <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
  if (q.isLoading || !q.data) return <Card><Skeleton lines={8} /></Card>
  const s = q.data.settings
  const config = () => ({
    sso_provider: f.provider, sso_domains: f.domains, sso_client_id: f.client_id,
    ...(f.provider === 'microsoft' ? { tenant: f.tenant } : f.provider === 'oidc' ? { issuer: f.issuer } : {}),
    ...(f.secret.trim() ? { client_secret: f.secret.trim() } : {}),
  })
  const copy = () => { void navigator.clipboard?.writeText(q.data!.redirect_uri).then(() => toast.success(tc('copied'))) }
  return (
    <>
      <Card>
        <SectionHead title={t('sso_title')} subtitle={t('sso_desc')} icon={KeyIcon} />
        <div className="mt-5 flex flex-col gap-5">
          {!q.data.can_edit && <p className="flex gap-2 text-sm text-muted"><InformationCircleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('sso_owner_only')}</p>}
          <fieldset disabled={!q.data.can_edit} className="min-w-0">
            <p className="mb-2 text-sm font-medium text-ink">{t('sso_provider')}</p>
            <div className="-mx-1 overflow-x-auto px-1">
              <Tabs variant="segmented" size="sm" idPrefix="sso-p" value={f.provider} onChange={id => setF(p => ({ ...p, provider: id as typeof f.provider }))} aria-label={t('sso_provider')}
                tabs={[{ id: 'google', label: t('sso_google') }, { id: 'microsoft', label: t('sso_microsoft') }, { id: 'oidc', label: t('sso_oidc') }]} />
            </div>
          </fieldset>
          <fieldset disabled={!q.data.can_edit} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Field label={t('sso_domains')} hint={t('sso_domains_hint')}><Input dir="ltr" value={f.domains} onChange={e => setF(p => ({ ...p, domains: e.target.value }))} placeholder="acme.com" /></Field>
            {f.provider === 'microsoft' && <Field label={t('sso_tenant')} hint={t('sso_tenant_hint')}><Input dir="ltr" value={f.tenant} onChange={e => setF(p => ({ ...p, tenant: e.target.value }))} placeholder="contoso.onmicrosoft.com" /></Field>}
            {f.provider === 'oidc' && <Field label={t('sso_issuer')} hint={t('sso_issuer_hint')}><Input dir="ltr" value={f.issuer} onChange={e => setF(p => ({ ...p, issuer: e.target.value }))} placeholder="https://id.example.com" /></Field>}
            <Field label={t('sso_client_id')}><Input dir="ltr" value={f.client_id} onChange={e => setF(p => ({ ...p, client_id: e.target.value }))} /></Field>
            <Field label={t('sso_client_secret')} hint={t('sso_secret_hint')}>
              <Input dir="ltr" type="password" autoComplete="new-password" value={f.secret} onChange={e => setF(p => ({ ...p, secret: e.target.value }))} placeholder={s.sso_client_secret_set ? t('sso_secret_saved') : ''} />
            </Field>
          </fieldset>
          <Field label={t('sso_redirect')}>
            <Input dir="ltr" readOnly value={q.data.redirect_uri} icon={LinkIcon}
              endAdornment={<button type="button" onClick={copy} className="rounded-md p-1 text-muted hover:text-ink" aria-label={tc('copy')}><ClipboardDocumentIcon className="h-4 w-4" aria-hidden="true" /></button>} />
          </Field>
          <div className="flex flex-wrap justify-end gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" loading={test.isLoading} disabled={!s.sso_issuer} onClick={() => test.mutate()}>{t('sso_test')}</Button>
            {q.data.can_edit && <Button loading={save.isLoading} onClick={() => save.mutate(config())}>{tc('save')}</Button>}
          </div>
        </div>
      </Card>
      <Card>
        <div className="flex flex-col gap-5">
          <Switch checked={s.sso_enabled} disabled={save.isLoading} onChange={v => save.mutate({ sso_enabled: v })} label={t('sso_enabled')} />
          <Switch checked={s.sso_enforced} disabled={save.isLoading || !s.sso_enabled} onChange={v => save.mutate({ sso_enforced: v })} label={t('sso_enforced')} description={t('sso_enforced_d')} />
        </div>
      </Card>
      <p className="flex gap-2 px-1 text-xs text-muted"><InformationCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('sso_saml')}</p>
    </>
  )
}
