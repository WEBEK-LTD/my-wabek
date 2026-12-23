// Who is in the journey: recent enrolments, their step-by-step trace, stopping
// one, and enrolling contacts by hand.
import { useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowLeftIcon, MagnifyingGlassIcon, StopCircleIcon, UserPlusIcon, UsersIcon } from '@heroicons/react/24/outline'
import { Badge, Button, EmptyState, Input, Modal, Select, Skeleton, Avatar } from '@/components/ui'
import { useDebounced } from '@/components/growth/shared'
import { ContactPicker } from '@/components/crm/ContactPicker'
import { useT } from '@/lib/i18n-local'
import type { CrmContactRef } from '@/lib/crm/types'
import type { JGraph } from '@/lib/journeys/types'
import messages from '@/locales/dashboard/journeys/builder'
import common from '@/locales/dashboard/journeys/common'
import sandboxMsgs from '@/locales/dashboard/journeys/sandbox'
import nodeMsgs from '@/locales/dashboard/journeys/nodes'
import { typeLabel } from '../nodeMeta'
import { useJourneyError } from '../Gate'
import { phoneText } from '@/lib/channels/phone-display'

interface Enrolment { id: string; version: number; contact_id: string | null; contact_name: string | null; phone: string | null; status: string; current_node: string | null; wait_until: string | null; entered_at: string; last_error: string | null }
interface TraceRow { id: string; node_id: string | null; kind: string; detail: Record<string, unknown>; created_at: string }
const TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'brand' | 'info'> = { active: 'brand', waiting: 'info', completed: 'neutral', converted: 'success', exited: 'neutral', failed: 'danger', cancelled: 'neutral' }

export function EnrolmentsModal({ open, onClose, journeyId, graph, canEdit, active }: { open: boolean; onClose: () => void; journeyId: string; graph: JGraph; canEdit: boolean; active: boolean }) {
  const { t, fmtDateTime, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const { t: ts } = useT(sandboxMsgs)
  const { t: tn, lang } = useT(nodeMsgs)
  const errText = useJourneyError()
  const qc = useQueryClient()
  const [status, setStatus] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [contact, setContact] = useState<CrmContactRef | null>(null)
  const [find, setFind] = useState('')
  const q = useDebounced(find.trim())
  const list = useInfiniteQuery<{ enrolments: Enrolment[]; next_cursor: string | null }>(['journey-enrolments', journeyId, status, q],
    ({ pageParam }) => axios.get(`/api/journeys/${journeyId}/enrolments`, { params: { status: status || undefined, q: q || undefined, cursor: pageParam } }).then(r => r.data),
    { enabled: open, retry: false, getNextPageParam: last => last.next_cursor || undefined, keepPreviousData: true })
  const rows = (list.data?.pages || []).flatMap(p => p.enrolments)
  const trace = useQuery<{ events: TraceRow[] }>(['journey-trace', openId], () => axios.get(`/api/journeys/${journeyId}/enrolments`, { params: { enrolment: openId } }).then(r => r.data), { enabled: !!openId, retry: false })
  const enrol = useMutation(() => axios.post(`/api/journeys/${journeyId}/enrolments`, { contact_ids: [contact!.id] }).then(r => r.data as Record<string, number>), {
    onSuccess: d => { if (d.enrolled) toast.success(t('enrolled_ok')); else toast.error(t(`enrol_refused_${Object.keys(d).find(k => k !== 'enrolled') || 'reentry'}` as 'enrol_refused_reentry')); setContact(null); qc.invalidateQueries(['journey-enrolments', journeyId]) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const stop = useMutation((id: string) => axios.delete(`/api/journeys/${journeyId}/enrolments`, { params: { enrolment: id } }), {
    onSuccess: () => { toast.success(t('stopped')); qc.invalidateQueries(['journey-enrolments', journeyId]) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const nodeName = (id: string | null) => { const n = graph.nodes.find(x => x.id === id); return n ? n.label || typeLabel(n.type, tn, lang) : id ? t('removed_step') : '—' }
  const current = rows.find(e => e.id === openId)
  const kindLabel = (k: string) => { const key = `tr_${k}` as 'tr_enter'; return key in sandboxMsgs.en ? ts(key) : k }
  const reason = (d: Record<string, unknown>) => { const r = String(d.reason || ''); if (!r) return ''; const k = `reason_${r}` as 'reason_quiet_hours'; return k in sandboxMsgs.en ? ts(k) : r }

  return (
    <Modal open={open} onClose={() => { setOpenId(null); onClose() }} icon={UsersIcon} size="lg" title={openId ? (current?.contact_name || (phoneText(current?.phone) || t('enrolments'))) : t('enrolments')}>
      {openId ? (
        <div className="space-y-3">
          <Button size="sm" variant="ghost" icon={ArrowLeftIcon} className="rtl:[&>svg]:rotate-180" onClick={() => setOpenId(null)}>{t('all_enrolments')}</Button>
          {trace.isLoading ? <Skeleton lines={6} /> : !(trace.data?.events || []).length ? <p className="text-sm text-muted">{t('no_trace')}</p> : (
            <ol className="relative space-y-3 border-s-2 border-line ps-4">
              {trace.data!.events.map(ev => (
                <li key={ev.id} className="relative">
                  <span className="absolute -start-[23px] top-1 h-3 w-3 rounded-full border-2 border-surface bg-brand-teal" aria-hidden="true" />
                  <p className="text-[13px] text-ink"><span className="font-medium">{kindLabel(ev.kind)}</span>{ev.node_id ? ` · ${nodeName(ev.node_id)}` : ''}{reason(ev.detail) ? ` — ${reason(ev.detail)}` : ''}</p>
                  <p className="text-2xs text-muted">{fmtDateTime(ev.created_at)}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {canEdit && active && (
            <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface-2 p-3 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1"><p className="mb-1 text-xs font-medium text-ink">{t('enrol_contact')}</p><ContactPicker value={contact} onChange={setContact} /></div>
              <Button icon={UserPlusIcon} disabled={!contact} loading={enrol.isLoading} onClick={() => enrol.mutate()}>{t('enrol')}</Button>
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_200px]">
          <Input size="sm" type="search" icon={MagnifyingGlassIcon} value={find} onChange={e => setFind(e.target.value)} placeholder={t('enrol_search')} aria-label={t('enrol_search')} />
          <Select size="sm" value={status} onChange={e => setStatus(e.target.value)} aria-label={t('filter_status')}
            options={[{ value: '', label: t('all_statuses') }, ...['active', 'waiting', 'converted', 'completed', 'exited', 'failed', 'cancelled'].map(s => ({ value: s, label: tc(`es_${s}` as 'es_active') }))]} />
          </div>
          {list.isLoading ? <Skeleton lines={6} /> : list.isError ? <p role="alert" className="text-sm text-danger">{errText(list.error)}</p> : !rows.length ? (q || status) ? <p className="py-6 text-center text-sm text-muted">{t('enrol_no_match')}</p> : (
            <EmptyState size="sm" icon={UsersIcon} title={t('no_enrolments')} description={active ? t('no_enrolments_desc') : t('no_enrolments_inactive')} />
          ) : (<>
            <ul className="divide-y divide-line-soft rounded-xl border border-line">
              {rows.map(e => (
                <li key={e.id} className="flex items-center gap-3 px-3 py-2.5">
                  <Avatar name={e.contact_name || e.phone || '?'} size="sm" />
                  <button type="button" className="min-w-0 flex-1 text-start" onClick={() => setOpenId(e.id)}>
                    <p className="truncate text-[13px] font-medium text-ink" dir="auto">{e.contact_name || (e.phone ? <span dir="ltr">{phoneText(e.phone) || '—'}</span> : '—')}</p>
                    <p className="truncate text-2xs text-muted">{t('at_step', { step: nodeName(e.current_node) })} · {fmtRelative(e.entered_at)} · v{e.version}</p>
                  </button>
                  <Badge tone={TONE[e.status] || 'neutral'} size="sm">{tc(`es_${e.status}` as 'es_active')}</Badge>
                  {canEdit && (e.status === 'active' || e.status === 'waiting') && <Button size="icon-sm" variant="ghost" icon={StopCircleIcon} aria-label={t('stop')} onClick={() => stop.mutate(e.id)} />}
                </li>
              ))}
            </ul>
            {list.hasNextPage && <Button variant="secondary" size="sm" fullWidth loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{t('load_more')}</Button>}
          </>)}
        </div>
      )}
    </Modal>
  )
}
