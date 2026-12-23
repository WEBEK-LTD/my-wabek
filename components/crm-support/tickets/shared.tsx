// Shared ticket UI: labels, badges, SLA chip, assignee, create modal.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ClockIcon, FireIcon, MagnifyingGlassIcon, TicketIcon, UserCircleIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, Field, Input, Modal, Select, Switch, Textarea, cn, type Tone } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import { slaState, TICKET_PRIORITIES, type TicketPriority, type TicketStatus } from '@/lib/crm-support/sla'
import messages from '@/locales/dashboard/crm-support/tickets'
import common from '@/locales/dashboard/crm-support/common'
import commonA from '@/locales/dashboard/common-a'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'

export interface Person { id: string; name: string; email: string | null; role: string }
export interface Category { id: string; name: string; color: string }
export interface Ticket {
  id: string
  number: number
  subject: string
  description: string | null
  status: TicketStatus
  priority: TicketPriority
  category_id: string | null
  contact_id: string | null
  conversation_id: string | null
  assignee_id: string | null
  source: string
  tags: string[]
  notify_customer: boolean
  first_response_at: string | null
  first_response_due_at: string | null
  resolution_due_at: string | null
  resolved_at: string | null
  escalated_at: string | null
  escalation_level: number
  sla_breached: boolean
  created_at: string
  updated_at: string
  contact?: { id: string; name: string | null; phone: string } | null
  category?: Category | null
}

export const BOARD_STATUSES: TicketStatus[] = ['open', 'pending', 'on_hold', 'resolved']
export const ALL_STATUSES: TicketStatus[] = ['open', 'pending', 'on_hold', 'resolved', 'closed']

export const STATUS_TONE: Record<TicketStatus, Tone> = { open: 'brand', pending: 'warning', on_hold: 'neutral', resolved: 'success', closed: 'neutral' }
export const PRIORITY_TONE: Record<TicketPriority, Tone> = { low: 'neutral', normal: 'info', high: 'warning', urgent: 'danger' }

export const CATEGORY_DOT: Record<string, string> = {
  teal: 'bg-teal-500', violet: 'bg-violet-500', amber: 'bg-amber-500', rose: 'bg-rose-500', sky: 'bg-sky-500', lime: 'bg-lime-500', slate: 'bg-slate-400',
}

export function useTicketText() {
  const tt = useT(messages)
  const status = (s: TicketStatus) => tt.t(`st_${s}` as keyof typeof messages.en)
  const priority = (p: TicketPriority) => tt.t(`pr_${p}` as keyof typeof messages.en)
  return { ...tt, status, priority }
}

export function StatusBadge({ status, size = 'sm' }: { status: TicketStatus; size?: 'sm' | 'md' }) {
  const { status: label } = useTicketText()
  return <Badge tone={STATUS_TONE[status]} size={size} dot>{label(status)}</Badge>
}

export function PriorityBadge({ priority, size = 'sm' }: { priority: TicketPriority; size?: 'sm' | 'md' }) {
  const { priority: label } = useTicketText()
  return <Badge tone={PRIORITY_TONE[priority]} size={size} icon={priority === 'urgent' ? FireIcon : undefined}>{label(priority)}</Badge>
}

export function CategoryTag({ category }: { category?: Category | null }) {
  if (!category) return null
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 text-xs text-muted">
      <span className={cn('h-2 w-2 shrink-0 rounded-full', CATEGORY_DOT[category.color] || CATEGORY_DOT.teal)} aria-hidden="true" />
      <span className="truncate">{category.name}</span>
    </span>
  )
}

/** SLA state of the clock that matters now. */
export function SlaChip({ ticket, compact }: { ticket: Ticket; compact?: boolean }) {
  const { t, fmtRelative } = useTicketText()
  const s = slaState(ticket)
  if (s.state === 'none') return <span className="text-xs text-muted">{t('sla_none')}</span>
  const label = s.state === 'breached' ? t('sla_breached') : s.state === 'met' ? t('sla_met')
    : s.state === 'at_risk' ? t('sla_at_risk', { when: fmtRelative(s.due) }) : t('sla_due_in', { when: fmtRelative(s.due) })
  const tone: Tone = s.state === 'breached' ? 'danger' : s.state === 'at_risk' ? 'warning' : s.state === 'met' ? 'success' : 'neutral'
  return (
    <Badge tone={tone} size="sm" icon={ClockIcon} title={s.clock === 'first_response' ? t('sla_first_response') : t('sla_resolution')}>
      {compact && s.state !== 'breached' && s.state !== 'met' ? fmtRelative(s.due) : label}
    </Badge>
  )
}

export function PersonChip({ id, people, size = 'xs' }: { id: string | null; people: Person[]; size?: 'xs' | 'sm' }) {
  const { t } = useT(common)
  const p = id ? people.find(x => x.id === id) : null
  if (!p) return <span className="inline-flex items-center gap-1.5 text-xs text-muted"><UserCircleIcon className="h-5 w-5" aria-hidden="true" />{t(id && people.length ? 'former_member' : 'unassigned')}</span>
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-body">
      <Avatar name={p.name} size={size} />
      <span className="truncate">{p.name}</span>
    </span>
  )
}

export const personName = (id: string | null | undefined, people: Person[]) => (id ? people.find(p => p.id === id)?.name : null)

interface ContactHit { id: string; name: string | null; phone: string }

/** Contact picker: search box + results list (or the chosen contact). */
export function ContactPicker({ value, onChange }: { value: ContactHit | null; onChange: (c: ContactHit | null) => void }) {
  const { t } = useTicketText()
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const h = setTimeout(() => setDebounced(q.trim()), 250); return () => clearTimeout(h) }, [q])
  const { data, isFetching } = useQuery(['crm-contact-search', debounced], () => axios.get('/api/contacts', { params: { search: debounced, limit: 6 } }).then(r => r.data as { contacts: ContactHit[] }), { enabled: debounced.length >= 2, keepPreviousData: true })
  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-card border border-line bg-surface-2 px-3 py-2.5">
        <Avatar name={contactLabel(value)} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ink">{contactLabel(value, '—')}</p>
          <p className="truncate text-xs text-muted" dir="ltr">{phoneText(value.phone)}</p>
        </div>
        <Button type="button" size="xs" variant="ghost" icon={XMarkIcon} onClick={() => onChange(null)}>{t('change_customer')}</Button>
      </div>
    )
  }
  const hits = debounced.length >= 2 ? data?.contacts || [] : []
  return (
    <div className="flex flex-col gap-1.5">
      <Input value={q} onChange={e => setQ(e.target.value)} placeholder={t('f_customer_ph')} startAdornment={<MagnifyingGlassIcon className="h-4 w-4 text-muted" />} />
      {debounced.length >= 2 && (
        <ul className="max-h-48 overflow-y-auto rounded-card border border-line bg-surface">
          {hits.length === 0 && !isFetching && <li className="px-3 py-2.5 text-sm text-muted">{t('f_customer_none')}</li>}
          {hits.map(c => (
            <li key={c.id}>
              <button type="button" onClick={() => { onChange(c); setQ('') }} className="flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-surface-2">
                <Avatar name={contactLabel(c)} size="xs" />
                <span className="min-w-0 flex-1 truncate text-sm text-ink">{contactLabel(c, '—')}</span>
                <span className="shrink-0 text-xs text-muted" dir="ltr">{phoneText(c.phone)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export interface CreateTicketPrefill {
  subject?: string
  contact?: ContactHit | null
  conversation_id?: string | null
  instance_id?: string | null
}

export function CreateTicketModal({ open, onClose, people, categories, prefill, onCreated }: {
  open: boolean
  onClose: () => void
  people: Person[]
  categories: Category[]
  prefill?: CreateTicketPrefill
  onCreated?: (ticket: Ticket) => void
}) {
  const { t, priority: prLabel } = useTicketText()
  const { t: tc } = useT(commonA)
  const qc = useQueryClient()
  const blank = () => ({
    subject: prefill?.subject || '', description: '', priority: 'normal' as TicketPriority, category_id: '', assignee_id: '',
    contact: prefill?.contact || null, notify_customer: false,
  })
  const [f, setF] = useState(blank)
  // Callers build `prefill` on every render: only opening the dialog resets what was typed.
  useEffect(() => { if (open) setF(blank()) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const mut = useMutation(
    () => axios.post('/api/crm/tickets', {
      subject: f.subject.trim(), description: f.description.trim() || null, priority: f.priority,
      category_id: f.category_id || null, assignee_id: f.assignee_id || null, contact_id: f.contact?.id || null,
      conversation_id: prefill?.conversation_id || null, instance_id: prefill?.instance_id || null,
      source: prefill?.conversation_id ? 'conversation' : 'dashboard', notify_customer: f.notify_customer,
    }).then(r => r.data.ticket as Ticket),
    {
      onSuccess: ticket => {
        qc.invalidateQueries('crm-tickets')
        toast.success(t('created_toast', { n: ticket.number }))
        onClose()
        onCreated?.(ticket)
      },
      onError: (e: unknown) => void toast.error(apiError(e, t('create_failed'))),
    },
  )

  return (
    <Modal open={open} onClose={onClose} title={t('create_title')} icon={TicketIcon} size="lg"
      footer={<>
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button>
        <Button loading={mut.isLoading} disabled={!f.subject.trim()} onClick={() => mut.mutate()}>{t('new_ticket')}</Button>
      </>}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (f.subject.trim()) mut.mutate() }}>
        <Field label={t('f_subject')} required>
          <Input value={f.subject} maxLength={200} placeholder={t('f_subject_ph')} onChange={e => setF(s => ({ ...s, subject: e.target.value }))} autoFocus />
        </Field>
        <Field label={t('f_customer')}>
          <ContactPicker value={f.contact} onChange={c => setF(s => ({ ...s, contact: c }))} />
        </Field>
        <Field label={t('f_description')}>
          <Textarea rows={4} maxLength={10000} value={f.description} placeholder={t('f_description_ph')} onChange={e => setF(s => ({ ...s, description: e.target.value }))} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('f_priority')}>
            <Select value={f.priority} onChange={e => setF(s => ({ ...s, priority: e.target.value as TicketPriority }))}
              options={TICKET_PRIORITIES.map(p => ({ value: p, label: prLabel(p) }))} />
          </Field>
          <Field label={t('f_category')}>
            <Select value={f.category_id} onChange={e => setF(s => ({ ...s, category_id: e.target.value }))}
              options={[{ value: '', label: t('no_category') }, ...categories.map(c => ({ value: c.id, label: c.name }))]} />
          </Field>
          <Field label={t('f_assignee')}>
            <Select value={f.assignee_id} onChange={e => setF(s => ({ ...s, assignee_id: e.target.value }))}
              options={[{ value: '', label: '—' }, ...people.map(p => ({ value: p.id, label: p.name }))]} />
          </Field>
        </div>
        {f.contact && (
          <Switch checked={f.notify_customer} onChange={v => setF(s => ({ ...s, notify_customer: v }))} label={t('f_notify')} description={t('f_notify_hint')} />
        )}
      </form>
    </Modal>
  )
}
