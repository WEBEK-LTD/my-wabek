// Governance → Workspaces & agency (#105): client workspaces (agency view),
// agencies with access to this workspace, invitations.
import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, BuildingOffice2Icon, ClipboardDocumentIcon, EnvelopeIcon, LockClosedIcon, PaperAirplaneIcon, PlusIcon, ShieldCheckIcon, XMarkIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton } from '@/components/ui'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { useGovError, SectionHead } from '@/components/governance/shared'
import { switchWorkspace } from '@/components/governance/WorkspaceSwitcher'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/governance/workspaces'
import common from '@/locales/dashboard/governance/common'

type Role = 'admin' | 'agent' | 'viewer'
interface Person { id: string; name: string; email: string; active?: boolean }
interface Link { id: string; status: string; expired?: boolean; role: Role; label: string | null; created_at: string; expires_at: string | null; invite_email: string | null; agency: Person | null; client: Person | null }
interface State { home: Person; current: string; agency_enabled: boolean; max_workspaces: number; used_workspaces: number; clients: Link[]; agencies: Link[]; invitations: Link[]; member?: boolean }
interface Stats { id: string; contacts: number; open_deals: number; open_tickets: number; messages_30d: number }

const ROLES: Role[] = ['admin', 'agent', 'viewer']

export default function WorkspacesPage() {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const router = useRouter()
  const qc = useQueryClient()
  const q = useQuery<State>('gov-workspaces', () => axios.get('/api/governance/workspaces').then(r => r.data), { retry: false })
  const stats = useQuery<{ clients: Stats[] }>('gov-ws-overview', () => axios.get('/api/governance/workspaces/overview').then(r => r.data), { retry: false, enabled: !!q.data?.agency_enabled && q.data.clients.some(c => c.status === 'active') })
  const [inviting, setInviting] = useState(false)
  const [removing, setRemoving] = useState<Link | null>(null)
  const [reviewing, setReviewing] = useState<{ token?: string; id?: string; link?: Link } | null>(null)
  const refresh = () => { qc.invalidateQueries('gov-workspaces'); qc.invalidateQueries('gov-ws-overview'); qc.invalidateQueries('gov-ws-switcher') }

  const token = typeof router.query.invite === 'string' ? router.query.invite : ''
  useEffect(() => { if (token) setReviewing({ token }) }, [token])

  const remove = useMutation((id: string) => axios.delete(`/api/governance/workspaces/${id}`), {
    onSuccess: () => { toast.success(t('removed')); setRemoving(null); refresh() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const setRole = useMutation((p: { id: string; role: Role }) => axios.put(`/api/governance/workspaces/${p.id}`, { role: p.role }), {
    onSuccess: () => { toast.success(t('role_saved')); refresh() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const [opening, setOpening] = useState<string | null>(null)
  const open = async (id: string) => {
    setOpening(id)
    try { await switchWorkspace(id) } catch (e) { toast.error(govError(e)); setOpening(null) }
  }

  const d = q.data
  const active = (d?.clients || []).filter(c => c.status === 'active')
  const pending = (d?.clients || []).filter(c => c.status === 'pending')
  const statsById = new Map((stats.data?.clients || []).map(s => [s.id, s]))

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={d?.agency_enabled ? <Button icon={PlusIcon} onClick={() => setInviting(true)}>{t('invite_client')}</Button> : undefined} />
        {q.isError ? (
          <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
        ) : q.isLoading || !d ? (
          <Card><Skeleton lines={6} /></Card>
        ) : d.member ? (
          <EmptyState variant="card" icon={BuildingOffice2Icon} title={t('member_title')} description={t('member_desc')} />
        ) : (
          <>
            {d.invitations.length > 0 && (
              <Card padding="none">
                <SectionHead className="px-5 pt-5 sm:px-6" title={t('invitations_title')} icon={EnvelopeIcon} />
                <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
                  {d.invitations.map(l => (
                    <li key={l.id} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:px-6">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <Avatar name={l.agency?.name || '?'} size="sm" />
                        <div className="min-w-0"><p className="truncate text-sm font-medium text-ink" dir="auto">{l.agency?.name}</p><p className="truncate text-xs text-muted" dir="ltr">{l.agency?.email}</p></div>
                      </div>
                      <Button size="sm" onClick={() => setReviewing({ id: l.id, link: l })}>{t('review')}</Button>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            {d.agency_enabled ? (
              <>
                <Card padding="none">
                  <SectionHead className="px-5 pt-5 sm:px-6" title={t('clients_title')} subtitle={t('clients_desc')} icon={BuildingOffice2Icon}
                      action={d.max_workspaces >= 0 ? <Badge size="sm">{t('limit', { used: fmtNumber(d.used_workspaces), max: fmtNumber(d.max_workspaces) })}</Badge> : undefined} />
                  {active.length === 0 ? (
                    <EmptyState size="sm" icon={BuildingOffice2Icon} title={t('clients_empty_title')} description={t('clients_empty_desc')}
                      action={<Button size="sm" icon={PlusIcon} onClick={() => setInviting(true)}>{t('invite_client')}</Button>} />
                  ) : (
                    <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
                      {active.map(l => {
                        const s = l.client ? statsById.get(l.client.id) : undefined
                        return (
                          <li key={l.id} className="flex flex-col gap-4 px-5 py-4 sm:px-6 lg:flex-row lg:items-center">
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <Avatar name={l.client?.name || '?'} />
                              <div className="min-w-0">
                                <p className="flex flex-wrap items-center gap-2 font-medium text-ink">{l.label || l.client?.name}<Badge size="sm" tone="violet">{t(`access_${l.role}`)}</Badge>{d.current === l.client?.id && <Badge size="sm" tone="success" dot>{t('sw_in_client')}</Badge>}</p>
                                <p className="truncate text-xs text-muted" dir="ltr">{l.client?.email}</p>
                              </div>
                            </div>
                            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-4 lg:w-[440px]">
                              {([['stat_contacts', s?.contacts], ['stat_deals', s?.open_deals], ['stat_tickets', s?.open_tickets], ['stat_messages', s?.messages_30d]] as const).map(([k, v]) => (
                                <div key={k}><dt className="text-muted">{t(k)}</dt><dd className="tabular font-semibold text-ink">{stats.isLoading ? '…' : fmtNumber(v ?? 0)}</dd></div>
                              ))}
                            </dl>
                            <div className="flex gap-2">
                              <Button size="sm" icon={ArrowTopRightOnSquareIcon} loading={opening === l.client?.id} disabled={!l.client || d.current === l.client.id} onClick={() => l.client && open(l.client.id)}>{t('open')}</Button>
                              <Button size="sm" variant="ghost" icon={XMarkIcon} aria-label={t('remove_access')} onClick={() => setRemoving(l)} />
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </Card>
                <Card padding="none">
                  <SectionHead className="px-5 pt-5 sm:px-6" title={t('pending_title')} icon={PaperAirplaneIcon} />
                  {pending.length === 0 ? <p className="px-5 pb-5 pt-3 text-sm text-muted sm:px-6">{t('pending_empty')}</p> : (
                    <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
                      {pending.map(l => (
                        <li key={l.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
                          <EnvelopeIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm text-ink" dir="ltr">{l.invite_email}</p>
                            <p className="text-xs text-muted">{l.label ? `${l.label} · ` : ''}{l.expired ? t('expired') : l.expires_at ? t('expires', { when: fmtRelative(l.expires_at) }) : ''}</p>
                          </div>
                          <Button size="sm" variant="ghost" loading={remove.isLoading && remove.variables === l.id} onClick={() => remove.mutate(l.id)}>{t('withdraw')}</Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </>
            ) : (
              <Card>
                <EmptyState size="sm" icon={LockClosedIcon} title={t('locked_title')} description={t('locked_desc')} action={<Button size="sm" href="/dashboard/billing">{t('upgrade')}</Button>} />
              </Card>
            )}

            <Card padding="none">
              <SectionHead className="px-5 pt-5 sm:px-6" title={t('agencies_title')} subtitle={t('agencies_desc')} icon={ShieldCheckIcon} />
              {d.agencies.length === 0 ? <p className="px-5 pb-5 pt-3 text-sm text-muted sm:px-6">{t('agencies_empty')}</p> : (
                <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
                  {d.agencies.map(l => (
                    <li key={l.id} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:px-6">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <Avatar name={l.agency?.name || '?'} size="sm" />
                        <div className="min-w-0"><p className="truncate text-sm font-medium text-ink" dir="auto">{l.agency?.name}</p><p className="truncate text-xs text-muted" dir="ltr">{l.agency?.email}</p></div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Select size="sm" aria-label={t('access_level')} value={l.role} disabled={setRole.isLoading} onChange={e => setRole.mutate({ id: l.id, role: e.target.value as Role })}
                          options={ROLES.map(r => ({ value: r, label: t(`access_${r}`) }))} />
                        <Button size="sm" variant="ghost" icon={XMarkIcon} aria-label={t('remove_access')} onClick={() => setRemoving(l)} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}
      </div>
      {inviting && <InviteModal onClose={() => setInviting(false)} onDone={refresh} />}
      {reviewing && !d?.member && <AcceptModal ref_={reviewing} onClose={() => { setReviewing(null); if (token) router.replace('/dashboard/workspaces', undefined, { shallow: true }) }} onDone={refresh} />}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} onConfirm={() => { if (removing) remove.mutate(removing.id) }}
        title={t('remove_title')} description={t('remove_desc')} confirmLabel={t('remove_access')} cancelLabel={tc('cancel')} destructive loading={remove.isLoading} />
    </DashboardLayout>
  )
}

function InviteModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const [email, setEmail] = useState('')
  const [label, setLabel] = useState('')
  const [result, setResult] = useState<{ url: string; emailed: boolean } | null>(null)
  const send = useMutation(() => axios.post('/api/governance/workspaces', { email, label }).then(r => r.data), {
    onSuccess: r => { setResult({ url: r.url, emailed: r.emailed }); toast.success(t('i_sent')); onDone() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const copy = () => { if (result) void navigator.clipboard?.writeText(result.url).then(() => toast.success(tc('copied'))) }
  return (
    <Modal open onClose={onClose} title={t('i_title')} description={result ? undefined : t('i_desc')} icon={EnvelopeIcon}
      footer={result ? <Button onClick={onClose}>{tc('close')}</Button> : <><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={send.isLoading} disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)} onClick={() => send.mutate()}>{t('i_send')}</Button></>}>
      {result ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-body">{result.emailed ? t('i_emailed') : t('i_not_emailed')}</p>
          <p className="text-sm text-muted">{t('i_link')}</p>
          <Input dir="ltr" readOnly aria-label={t('i_link')} value={result.url}
            endAdornment={<button type="button" onClick={copy} className="rounded-md p-1 text-muted hover:text-ink" aria-label={tc('copy')}><ClipboardDocumentIcon className="h-4 w-4" aria-hidden="true" /></button>} />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label={t('i_email')}><Input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} autoFocus /></Field>
          <Field label={t('i_label')}><Input value={label} maxLength={80} placeholder={t('i_label_ph')} onChange={e => setLabel(e.target.value)} /></Field>
        </div>
      )}
    </Modal>
  )
}

function AcceptModal({ ref_, onClose, onDone }: { ref_: { token?: string; id?: string; link?: Link }; onClose: () => void; onDone: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const [role, setRole] = useState<Role>('agent')
  const preview = useQuery<{ invitation: { id: string; agency: Person | null } }>(['gov-ws-invite', ref_.token], () => axios.get('/api/governance/workspaces/accept', { params: { token: ref_.token } }).then(r => r.data), { enabled: !!ref_.token, retry: false })
  const agency = ref_.link?.agency || preview.data?.invitation.agency || null
  const accept = useMutation(() => axios.post('/api/governance/workspaces/accept', { ...(ref_.token ? { token: ref_.token } : { id: ref_.id }), role }), {
    onSuccess: () => { toast.success(t('a_accepted')); onDone(); onClose() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const inviteId = ref_.id || preview.data?.invitation.id
  const decline = useMutation(() => axios.delete(`/api/governance/workspaces/${inviteId}`), {
    onSuccess: () => { toast.success(t('a_declined')); onDone(); onClose() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const invalid = !!ref_.token && preview.isError
  return (
    <Modal open onClose={onClose} title={t('a_title')} icon={ShieldCheckIcon}
      footer={invalid ? <Button variant="secondary" onClick={onClose}>{tc('close')}</Button> : <>
        <Button variant="secondary" loading={decline.isLoading} disabled={!inviteId} onClick={() => decline.mutate()}>{t('a_decline')}</Button>
        <Button loading={accept.isLoading} disabled={!agency} onClick={() => accept.mutate()}>{t('a_accept')}</Button></>}>
      {invalid ? <p className="text-sm text-danger">{t('a_invalid')}</p>
        : !agency ? <Skeleton lines={3} />
        : (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3 rounded-xl bg-surface-2 px-4 py-3">
              <Avatar name={agency.name} />
              <p className="text-sm text-body">{t('a_desc', { agency: agency.name, email: agency.email })}</p>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-ink">{t('a_role')}</legend>
              <div className="flex flex-col gap-2">
                {ROLES.map(r => (
                  <label key={r} className={`flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 ${role === r ? 'border-brand bg-chip' : 'border-line-soft'}`}>
                    <input type="radio" name="ws-role" className="mt-1" checked={role === r} onChange={() => setRole(r)} />
                    <span><span className="block text-sm font-medium text-ink">{t(`access_${r}`)}</span><span className="block text-xs text-muted">{t(`a_${r}_d`)}</span></span>
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        )}
    </Modal>
  )
}
