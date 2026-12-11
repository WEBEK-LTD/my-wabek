import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AdjustmentsHorizontalIcon, ExclamationTriangleIcon, FunnelIcon, PlusIcon, QueueListIcon, Squares2X2Icon, TicketIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, EmptyState, PageHeader, SearchInput, Select, Skeleton, Tabs, cn } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import {
  ALL_STATUSES, BOARD_STATUSES, CategoryTag, CreateTicketModal, PersonChip, PriorityBadge, SlaChip, StatusBadge, useTicketText,
  type Category, type Person, type Ticket,
} from '@/components/crm-support/tickets/shared'
import TicketSettings from '@/components/crm-support/tickets/TicketSettings'
import { TICKET_PRIORITIES, type TicketStatus } from '@/lib/crm-support/sla'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/crm-support/common'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'

interface ListResponse {
  tickets: Ticket[]
  total: number
  counts: Record<TicketStatus, number>
  breached: number
  people: Person[]
  categories: Category[]
  me: string
}

type StatusFilter = 'active' | 'all' | TicketStatus
const PAGE = 50

function readView(): 'list' | 'board' {
  try { return localStorage.getItem('crm_tickets_view') === 'board' ? 'board' : 'list' } catch { return 'list' }
}

export default function TicketsPage() {
  const router = useRouter()
  const { t, fmtNumber, fmtRelative, status: statusLabel, priority: prLabel } = useTicketText()
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('support', 'edit')
  const qc = useQueryClient()
  const tab = router.query.tab === 'settings' ? 'settings' : 'tickets'
  const [view, setView] = useState<'list' | 'board'>('list')
  useEffect(() => setView(readView()), [])
  const changeView = (v: 'list' | 'board') => { setView(v); try { localStorage.setItem('crm_tickets_view', v) } catch { /* private mode */ } }

  const [status, setStatus] = useState<StatusFilter>('active')
  const [priority, setPriority] = useState('')
  const [assignee, setAssignee] = useState('')
  const [category, setCategory] = useState('')
  const [breached, setBreached] = useState(false)
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [creating, setCreating] = useState(false)
  useEffect(() => { const h = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(h) }, [search])
  useEffect(() => setLimit(PAGE), [status, priority, assignee, category, breached, q])

  // The board always shows every active column; the list follows the status filter.
  const params = {
    status: view === 'board' ? 'all' : status, priority, assignee, category, q, breached: breached ? '1' : '',
    limit: view === 'board' ? 200 : limit, sort: 'updated',
  }
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery<ListResponse>(
    ['crm-tickets', params], () => axios.get('/api/crm/tickets', { params }).then(r => r.data),
    { keepPreviousData: true, enabled: tab === 'tickets' },
  )
  const tickets = data?.tickets || []
  const people = data?.people || []
  const categories = data?.categories || []
  const counts = data?.counts
  const activeCount = counts ? counts.open + counts.pending + counts.on_hold : 0
  const allCount = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0
  const filtered = !!(priority || assignee || category || breached || q)

  const move = useMutation(
    ({ id, to }: { id: string; to: TicketStatus }) => axios.patch(`/api/crm/tickets/${id}`, { status: to }),
    {
      onMutate: async ({ id, to }) => {
        await qc.cancelQueries(['crm-tickets', params])
        const prev = qc.getQueryData<ListResponse>(['crm-tickets', params])
        if (prev) qc.setQueryData(['crm-tickets', params], { ...prev, tickets: prev.tickets.map(x => (x.id === id ? { ...x, status: to } : x)) })
        return { prev }
      },
      onError: (e: unknown, _v, ctx) => {
        const c = ctx as { prev?: ListResponse } | undefined
        if (c?.prev) qc.setQueryData(['crm-tickets', params], c.prev)
        toast.error(apiError(e, t('save_failed')))
      },
      onSuccess: (_r, v) => { toast.success(t('moved', { status: statusLabel(v.to) })) },
      onSettled: () => qc.invalidateQueries('crm-tickets'),
    },
  )

  const statusTabs = [
    { id: 'active', label: t('f_active'), count: counts ? fmtNumber(activeCount) : undefined },
    ...ALL_STATUSES.map(s => ({ id: s, label: statusLabel(s), count: counts ? fmtNumber(counts[s]) : undefined })),
    { id: 'all', label: t('f_all'), count: counts ? fmtNumber(allCount) : undefined },
  ]

  const clearFilters = () => { setPriority(''); setAssignee(''); setCategory(''); setBreached(false); setSearch('') }

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow={tc('eyebrow')}
          title={t('title')}
          description={t('description')}
          actions={canEdit && tab === 'tickets' && <Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('new_ticket')}</Button>}
        >
          <Tabs idPrefix="tickets" value={tab} aria-label={t('title')}
            onChange={id => router.replace({ pathname: router.pathname, query: id === 'settings' ? { tab: 'settings' } : {} }, undefined, { shallow: true })}
            tabs={[
              { id: 'tickets', label: t('tab_tickets'), icon: TicketIcon },
              ...(canEdit ? [{ id: 'settings', label: t('tab_settings'), icon: AdjustmentsHorizontalIcon }] : []),
            ]} />
        </PageHeader>

        {tab === 'settings' ? <TicketSettings /> : (
          <>
            {/* Filters */}
            <Card padding="none">
              <div className="flex flex-col gap-3 px-4 py-4 sm:px-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {view === 'list' ? (
                    <div className="-mx-1 max-w-full overflow-x-auto px-1">
                      <Tabs idPrefix="ticket-status" variant="segmented" size="sm" value={status} onChange={id => setStatus(id as StatusFilter)} aria-label={t('col_status')} tabs={statusTabs} />
                    </div>
                  ) : <span className="text-sm text-muted tabular">{t('count', { n: fmtNumber(tickets.length) })}</span>}
                  <div className="flex items-center gap-2">
                    {!!data?.breached && (
                      <Button size="sm" variant={breached ? 'danger-soft' : 'ghost'} icon={ExclamationTriangleIcon} aria-pressed={breached} onClick={() => setBreached(b => !b)}>
                        {t('breached_n', { n: fmtNumber(data.breached) })}
                      </Button>
                    )}
                    <Tabs idPrefix="ticket-view" variant="segmented" size="sm" value={view} onChange={id => changeView(id as 'list' | 'board')} aria-label={t('view_aria')}
                      tabs={[{ id: 'list', label: t('view_list'), icon: QueueListIcon }, { id: 'board', label: t('view_board'), icon: Squares2X2Icon }]} />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
                  <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} size="sm" aria-label={t('search_aria')} />
                  <Select size="sm" value={priority} onChange={e => setPriority(e.target.value)} aria-label={t('col_priority')}
                    options={[{ value: '', label: t('any_priority') }, ...TICKET_PRIORITIES.map(p => ({ value: p, label: prLabel(p) }))]} />
                  <Select size="sm" value={assignee} onChange={e => setAssignee(e.target.value)} aria-label={t('col_assignee')}
                    options={[{ value: '', label: t('any_assignee') }, { value: 'me', label: t('assigned_me') }, { value: 'unassigned', label: tc('unassigned') }, ...people.map(p => ({ value: p.id, label: p.name }))]} />
                  <Select size="sm" value={category} onChange={e => setCategory(e.target.value)} aria-label={t('f_category')}
                    options={[{ value: '', label: t('any_category') }, ...categories.map(c => ({ value: c.id, label: c.name }))]} />
                </div>
              </div>
            </Card>

            {isError ? (
              <Card><CrmErrorState error={error} onRetry={() => refetch()} /></Card>
            ) : isLoading ? (
              <Card padding="none"><div className="flex flex-col gap-4 p-5">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} lines={2} />)}</div></Card>
            ) : allCount === 0 && !filtered ? (
              <EmptyState variant="card" icon={TicketIcon} title={t('empty_title')} description={t('empty_desc')}
                action={canEdit ? <Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('empty_action')}</Button> : undefined} />
            ) : view === 'board' ? (
              <Board tickets={tickets} people={people} canEdit={canEdit} onMove={(id, to) => move.mutate({ id, to })} />
            ) : tickets.length === 0 ? (
              <Card>
                <EmptyState icon={FunnelIcon} title={t('no_results')} description={t('no_results_desc')}
                  action={filtered ? <Button variant="secondary" size="sm" onClick={clearFilters}>{t('clear_filters')}</Button> : undefined} />
              </Card>
            ) : (
              <Card padding="none" className={cn(isFetching && 'opacity-80 transition-opacity')}>
                {/* Desktop table */}
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-line-soft text-start text-xs font-medium text-muted">
                        <th className="px-5 py-3 text-start font-medium">{t('col_ticket')}</th>
                        <th className="px-3 py-3 text-start font-medium">{t('col_customer')}</th>
                        <th className="px-3 py-3 text-start font-medium">{t('col_priority')}</th>
                        <th className="px-3 py-3 text-start font-medium">{t('col_status')}</th>
                        <th className="px-3 py-3 text-start font-medium">{t('col_assignee')}</th>
                        <th className="px-5 py-3 text-start font-medium">{t('col_sla')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-soft">
                      {tickets.map(tk => (
                        <tr key={tk.id} className="group cursor-pointer transition hover:bg-surface-2/70" onClick={() => router.push(`/dashboard/tickets/${tk.id}`)}>
                          <td className="max-w-[340px] px-5 py-3.5">
                            <Link href={`/dashboard/tickets/${tk.id}`} className="block focus-visible:outline-none" onClick={e => e.stopPropagation()}>
                              <span className="flex items-center gap-2">
                                <span className="font-mono text-xs text-muted tabular">#{tk.number}</span>
                                <span className="truncate font-medium text-ink group-hover:text-link" dir="auto">{tk.subject}</span>
                              </span>
                              <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                                <CategoryTag category={tk.category} />
                                {tk.category && <span aria-hidden="true">·</span>}
                                <span title={t('col_updated')}>{fmtRelative(tk.updated_at)}</span>
                              </span>
                            </Link>
                          </td>
                          <td className="max-w-[200px] px-3 py-3.5">
                            {tk.contact ? (
                              <span className="block truncate text-body">{tk.contact.name || <span dir="ltr">{phoneText(tk.contact.phone) || '—'}</span>}</span>
                            ) : <span className="text-muted">{tc('no_contact')}</span>}
                          </td>
                          <td className="px-3 py-3.5"><PriorityBadge priority={tk.priority} /></td>
                          <td className="px-3 py-3.5"><StatusBadge status={tk.status} /></td>
                          <td className="max-w-[160px] px-3 py-3.5"><PersonChip id={tk.assignee_id} people={people} /></td>
                          <td className="px-5 py-3.5"><SlaChip ticket={tk} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* Mobile / tablet cards */}
                <ul className="divide-y divide-line-soft lg:hidden">
                  {tickets.map(tk => (
                    <li key={tk.id}>
                      <Link href={`/dashboard/tickets/${tk.id}`} className="flex flex-col gap-2 px-4 py-3.5 transition hover:bg-surface-2 sm:px-5">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="flex items-center gap-2">
                              <span className="font-mono text-xs text-muted tabular">#{tk.number}</span>
                              <span className="truncate text-sm font-semibold text-ink" dir="auto">{tk.subject}</span>
                            </p>
                            <p className="truncate text-xs text-muted">{tk.contact ? contactLabel(tk.contact, '—') : tc('no_contact')} · {fmtRelative(tk.updated_at)}</p>
                          </div>
                          <PriorityBadge priority={tk.priority} />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={tk.status} />
                          <SlaChip ticket={tk} />
                          <span className="ms-auto"><PersonChip id={tk.assignee_id} people={people} /></span>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-5 py-3">
                  <span className="text-xs text-muted tabular">{t('count', { n: fmtNumber(data?.total || 0) })}</span>
                  {(data?.total || 0) > tickets.length && (
                    <Button size="sm" variant="secondary" loading={isFetching} onClick={() => setLimit(l => l + PAGE)}>{t('load_more')}</Button>
                  )}
                </div>
              </Card>
            )}
          </>
        )}
      </div>

      <CreateTicketModal open={creating} onClose={() => setCreating(false)} people={people} categories={categories}
        onCreated={tk => router.push(`/dashboard/tickets/${tk.id}`)} />
    </DashboardLayout>
  )
}

/** Kanban board — drag a card to another column (or use its menu on touch screens). */
function Board({ tickets, people, canEdit, onMove }: { tickets: Ticket[]; people: Person[]; canEdit: boolean; onMove: (id: string, to: TicketStatus) => void }) {
  const { t, fmtNumber, status: statusLabel } = useTicketText()
  const [over, setOver] = useState<TicketStatus | null>(null)
  const columns = useMemo(() => BOARD_STATUSES.map(s => ({ status: s, items: tickets.filter(x => x.status === s) })), [tickets])
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
      <div className="grid min-w-[880px] grid-cols-4 gap-4">
        {columns.map(col => (
          <section key={col.status} aria-label={statusLabel(col.status)}
            onDragOver={e => { if (canEdit) { e.preventDefault(); setOver(col.status) } }}
            onDragLeave={() => setOver(o => (o === col.status ? null : o))}
            onDrop={e => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/ticket'); const from = e.dataTransfer.getData('text/status'); if (id && from !== col.status) onMove(id, col.status) }}
            className={cn('flex min-h-[320px] flex-col gap-3 rounded-panel border border-line-soft bg-surface-2/60 p-3 transition', over === col.status && 'border-brand-teal bg-brand-teal/5')}>
            <header className="flex items-center justify-between px-1">
              <StatusBadge status={col.status} size="md" />
              <span className="text-xs font-medium text-muted tabular">{fmtNumber(col.items.length)}</span>
            </header>
            {col.items.length === 0 && <p className="px-1 py-6 text-center text-xs text-muted">{t('board_empty')}</p>}
            {col.items.map(tk => (
              <article key={tk.id} draggable={canEdit}
                onDragStart={e => { e.dataTransfer.setData('text/ticket', tk.id); e.dataTransfer.setData('text/status', tk.status); e.dataTransfer.effectAllowed = 'move' }}
                className={cn('group rounded-card border border-line bg-surface p-3 shadow-sm transition hover:border-line-strong hover:shadow', canEdit && 'cursor-grab active:cursor-grabbing')}>
                <Link href={`/dashboard/tickets/${tk.id}`} className="block">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted tabular">#{tk.number}</span>
                    <PriorityBadge priority={tk.priority} />
                  </div>
                  <p className="line-clamp-2 text-sm font-medium text-ink group-hover:text-link" dir="auto">{tk.subject}</p>
                  {tk.contact && <p className="mt-1 truncate text-xs text-muted">{contactLabel(tk.contact, '—')}</p>}
                </Link>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <SlaChip ticket={tk} compact />
                  <PersonChip id={tk.assignee_id} people={people} />
                </div>
                {canEdit && (
                  <select aria-label={t('move_to')} value="" onChange={e => e.target.value && onMove(tk.id, e.target.value as TicketStatus)}
                    className="mt-2 w-full rounded-[10px] border border-line bg-surface-2 px-2 py-1 text-xs text-body lg:hidden">
                    <option value="">{t('move_to')}…</option>
                    {ALL_STATUSES.filter(s => s !== tk.status).map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
                  </select>
                )}
              </article>
            ))}
          </section>
        ))}
      </div>
    </div>
  )
}
