// Governance → Audit trail (#100).
import { useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import {
  ArrowDownTrayIcon, ArrowPathIcon, ClipboardDocumentListIcon, LockClosedIcon, MagnifyingGlassIcon, PencilSquareIcon,
  PlusCircleIcon, TrashIcon, ShieldCheckIcon, KeyIcon, ArrowsRightLeftIcon, LifebuoyIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, EmptyState, Input, PageHeader, SearchInput, Select, Skeleton, Tooltip } from '@/components/ui'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { Pager, ViaBadge } from '@/components/governance/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/governance/audit'
import common from '@/locales/dashboard/governance/common'
import impMessages from '@/locales/dashboard/impersonation'
import { useCsvExport } from '@/components/governance/useCsvExport'

interface AuditEvent {
  id: string; actor_id: string | null; actor_label: string | null; via: string; action: string; entity_type: string; entity_id: string | null
  summary: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null; ip_address: string | null; created_at: string
  /** Admin "Log in as user": the WABEK admin who made this (migration 385). */
  impersonated_by?: string | null
}
interface Data { events: AuditEvent[]; total: number; page: number; limit: number; people: { id: string; name: string; email: string; role: string }[]; can_export: boolean }

const ENTITIES = ['deal', 'pipeline', 'contact', 'task', 'ticket', 'order', 'appointment', 'portal', 'settings', 'permissions', 'team', 'api_key', 'marketplace_app', 'export', 'privacy', 'consent', 'security', 'session', 'backup', 'retention', 'recycle_bin', 'workspace', 'impersonation'] as const
const ACTIONS = ['create', 'update', 'delete', 'restore', 'export', 'erase', 'anonymise', 'grant', 'withdraw', 'enable', 'disable', 'revoke', 'login', 'switch', 'invite', 'accept', 'download', 'start', 'extend', 'stop', 'request'] as const

// Lists with their own names: what customers do in the portal, apps from the marketplace.
const PORTAL_ACTIONS = ['ticket_created', 'ticket_reply', 'appointment_cancelled', 'profile_updated', 'consent_changed', 'file_downloaded', 'code_failed'] as const
const APP_ACTIONS = ['marketplace_install', 'marketplace_uninstall'] as const
/** A name we do not know yet, readable. */
const plain = (v: string) => { const s = v.replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1) }

const ICONS: Record<string, React.ElementType> = {
  create: PlusCircleIcon, update: PencilSquareIcon, delete: TrashIcon, restore: ArrowPathIcon, export: ArrowDownTrayIcon, download: ArrowDownTrayIcon,
  login: KeyIcon, revoke: LockClosedIcon, switch: ArrowsRightLeftIcon, enable: ShieldCheckIcon, disable: ShieldCheckIcon,
  start: LifebuoyIcon, extend: LifebuoyIcon, stop: LifebuoyIcon,
}

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return ''
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

export default function AuditLogPage() {
  const { t, fmtNumber, fmtDateTime, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const { t: ti } = useT(impMessages)
  // Support-access events: shown from their structured details in the reader's language.
  const impDetail = (ev: AuditEvent): string | null => {
    if (ev.entity_type !== 'impersonation' || !ev.after || typeof ev.after.reason !== 'string') return null
    // Isolated so a Latin reason keeps its place in RTL text.
    const base = ti('audit_detail', { reason: '\u2068' + ev.after.reason + '\u2069', n: Number(ev.after.minutes) || 0 })
    const end = typeof ev.after.end_reason === 'string' && ['stopped', 'expired', 'signed_out', 'revoked'].includes(ev.after.end_reason)
      ? ti(`audit_end_${ev.after.end_reason}` as 'audit_end_stopped') : null
    return end ? `${base} · ${end}` : base
  }
  const [f, setF] = useState({ q: '', entity_type: '', action: '', actor_id: '', from: '', to: '' })
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState<string | null>(null)
  const params = Object.fromEntries(Object.entries({ ...f, page: String(page) }).filter(([, v]) => v))
  const q = useQuery<Data>(['gov-audit', params], () => axios.get('/api/governance/audit', { params }).then(r => r.data), { retry: false, keepPreviousData: true })
  const set = (k: keyof typeof f, v: string) => { setF(p => ({ ...p, [k]: v })); setPage(1) }
  const filtered = Object.values(f).some(Boolean)
  const people = new Map((q.data?.people || []).map(p => [p.id, p]))
  const { exporting, exportCsv } = useCsvExport()

  const exportBtn = q.data?.can_export
    ? <Button variant="secondary" icon={ArrowDownTrayIcon} loading={exporting}
      onClick={() => exportCsv('/api/governance/audit/export', Object.fromEntries(Object.entries(f).filter(([, v]) => v)), 'audit-trail')}>{t('export_csv')}</Button>
    : q.data ? <Tooltip content={t('export_locked')}><span><Button variant="secondary" icon={LockClosedIcon} disabled>{t('export_csv')}</Button></span></Tooltip> : null

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} actions={exportBtn} />
        {q.isError ? (
          <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
        ) : (
          <Card padding="none">
            <div className="grid gap-3 px-5 py-4 sm:grid-cols-2 sm:px-6 lg:grid-cols-3 2xl:grid-cols-7">
              <SearchInput value={f.q} onChange={v => set('q', v)} placeholder={t('search_ph')} aria-label={t('search_aria')} size="sm" wrapperClassName="sm:col-span-2 lg:col-span-3 2xl:col-span-2" />
              <Select size="sm" aria-label={t('all_types')} value={f.entity_type} onChange={e => set('entity_type', e.target.value)}>
                <option value="">{t('all_types')}</option>
                {ENTITIES.map(e => <option key={e} value={e}>{tc(`entity_${e}`)}</option>)}
              </Select>
              <Select size="sm" aria-label={t('all_actions')} value={f.action} onChange={e => set('action', e.target.value)}>
                <option value="">{t('all_actions')}</option>
                {[...ACTIONS, ...PORTAL_ACTIONS, ...APP_ACTIONS].map(a => <option key={a} value={a}>{tc(`action_${a}`)}</option>)}
              </Select>
              <Select size="sm" aria-label={t('all_people')} value={f.actor_id} onChange={e => set('actor_id', e.target.value)}>
                <option value="">{t('all_people')}</option>
                {(q.data?.people || []).map(p => <option key={p.id} value={p.id}>{p.role === 'former' ? t('former', { name: p.name }) : p.name}</option>)}
              </Select>
              {(['from', 'to'] as const).map(k => (
                <label key={k} className="flex min-w-0 items-center gap-2 text-xs text-muted">
                  <span className="shrink-0">{t(k)}</span>
                  <Input size="sm" type="date" wrapperClassName="min-w-0 flex-1" value={f[k]} onChange={e => set(k, e.target.value)} />
                </label>
              ))}
            </div>
            {q.isLoading ? (
              <div className="border-t border-line-soft p-5 sm:p-6"><Skeleton lines={8} /></div>
            ) : !q.data?.events.length ? (
              filtered
                ? <EmptyState size="sm" icon={MagnifyingGlassIcon} title={t('no_results')} description={t('no_results_desc')} action={<Button size="sm" variant="secondary" onClick={() => { setF({ q: '', entity_type: '', action: '', actor_id: '', from: '', to: '' }); setPage(1) }}>{t('clear')}</Button>} />
                : <EmptyState size="sm" icon={ClipboardDocumentListIcon} title={t('empty_title')} description={t('empty_desc')} />
            ) : (
              <>
                <ul className="divide-y divide-line-soft border-t border-line-soft">
                  {q.data.events.map(ev => {
                    const Icon = ICONS[ev.action] || PencilSquareIcon
                    const who = ev.impersonated_by
                      ? String(ev.actor_label || '').replace(/ \(WABEK support\)$/, '') || ti('audit_tag')
                      : ev.entity_type === 'portal' ? tc('customer')
                      : ev.actor_id ? people.get(ev.actor_id)?.name || ev.actor_label || tc('unknown_person') : tc('system')
                    const detail = impDetail(ev)
                    const keys = detail ? [] : [...new Set([...Object.keys(ev.before || {}), ...Object.keys(ev.after || {})])]
                    const actionKey = `action_${ev.action}` as keyof typeof common.en
                    const entityKey = `entity_${ev.entity_type}` as keyof typeof common.en
                    return (
                      <li key={ev.id} className="px-5 py-3.5 sm:px-6">
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm text-body">
                              <bdi className="font-medium text-ink">{who}</bdi>{' · '}
                              {actionKey in common.en ? tc(actionKey) : plain(ev.action)}{' · '}
                              <span className="font-medium text-ink">{entityKey in common.en ? tc(entityKey) : plain(ev.entity_type)}</span>
                              {detail ? <> — <span className="text-body">{detail}</span></> : ev.summary && ev.entity_type !== 'portal' && <> — <bdi className="text-body">{ev.summary}</bdi></>}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                              <time dateTime={ev.created_at} title={fmtDateTime(ev.created_at)}>{fmtRelative(ev.created_at)}</time>
                              <ViaBadge via={ev.via} />
                              {ev.impersonated_by && <Badge size="sm" tone="warning" icon={LifebuoyIcon} title={ti('audit_tag_title')}>{ti('audit_tag')}</Badge>}
                              {ev.ip_address && <span dir="ltr">{t('from_ip', { ip: ev.ip_address })}</span>}
                              {keys.length > 0 && (
                                <button type="button" className="font-medium text-link hover:text-link-hover" aria-expanded={open === ev.id} onClick={() => setOpen(open === ev.id ? null : ev.id)}>
                                  {open === ev.id ? t('hide_changes') : t('show_changes')}
                                </button>
                              )}
                            </div>
                            {open === ev.id && keys.length > 0 && (
                              <div className="mt-3 overflow-x-auto rounded-xl border border-line-soft">
                                <table className="w-full min-w-[420px] text-start text-xs">
                                  <thead className="bg-surface-2 text-muted"><tr><th className="px-3 py-2 text-start font-medium">{t('field')}</th><th className="px-3 py-2 text-start font-medium">{t('before')}</th><th className="px-3 py-2 text-start font-medium">{t('after')}</th></tr></thead>
                                  <tbody className="divide-y divide-line-soft">
                                    {keys.slice(0, 40).map(k => (
                                      <tr key={k}>
                                        <td className="px-3 py-2 font-mono text-ink" dir="ltr">{k}</td>
                                        <td className="max-w-[240px] break-words px-3 py-2 text-body" dir="auto">{show(ev.before?.[k]) || <span className="text-muted">{t('empty_value')}</span>}</td>
                                        <td className="max-w-[240px] break-words px-3 py-2 text-body" dir="auto">{show(ev.after?.[k]) || <span className="text-muted">{t('empty_value')}</span>}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                          <Avatar name={who} size="xs" className="hidden sm:inline-flex" />
                        </div>
                      </li>
                    )
                  })}
                </ul>
                <div className="flex items-center justify-between border-t border-line-soft px-5 py-2 text-xs text-muted sm:px-6">
                  <Badge size="sm">{t('events', { n: fmtNumber(q.data.total) })}</Badge>
                </div>
                <Pager page={page} total={q.data.total} limit={q.data.limit} onPage={setPage} />
              </>
            )}
          </Card>
        )}
      </div>
    </DashboardLayout>
  )
}
