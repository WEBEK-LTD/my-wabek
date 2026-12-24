import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AdjustmentsHorizontalIcon, ExclamationTriangleIcon, FunnelIcon, PlusIcon, QueueListIcon, Squares2X2Icon, TicketIcon, UserIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, EmptyState, PageHeader, SearchInput, Select, Skeleton, Tabs, cn } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import {
  ALL_STATUSES, BOARD_STATUSES, CategoryTag, CreateTicketModal, PersonChip, PriorityBadge, SlaChip, StatusBadge, useTicketText,
  type Person, type Ticket,
} from '@/components/crm-support/tickets/shared'
import TicketSettings from '@/components/crm-support/tickets/TicketSettings'
import { useTicketPages } from '@/components/crm-support/tickets/useTicketPages'
import { TICKET_PRIORITIES, type TicketStatus } from '@/lib/crm-support/sla'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/crm-support/common'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'

type StatusFilter = 'active' | 'all' | TicketStatus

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
  const [creating, setCreating] = useState(false)
  useEffect(() => { const h = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(h) }, [search])
  // From a customer's page or chat: the tickets of that customer, whatever their status.
  const contactId = typeof router.query.contact === 'string' ? router.query.contact : ''
  useEffect(() => { if (contactId) { setStatus('all'); setView('list') } }, [contactId])

  const onList = tab === 'tickets' && view === 'list', onBoard = tab === 'tickets' && view === 'board'
  const filters = { priority, assignee, category, q, breached: breached ? '1' : '', contact_id: contactId, sort: 'updated' }
  const list = useTicketPages({ ...filters, status }, { enabled: router.isReady && onList })
  // The board has its own pages per column, so many closed tickets never hide the open ones.
  const columns = [
    useTicketPages({ ...filters, status: BOARD_STATUSES[0] }, { enabled: router.isReady && onBoard }),
    useTicketPages({ ...filters, status: BOARD_STATUSES[1] }, { enabled: router.isReady && onBoard, bare: true }),
    useTicketPages({ ...filters, status: BOARD_STATUSES[2] }, { enabled: router.isReady && onBoard, bare: true }),
    useTicketPages({ ...filters, status: BOARD_STATUSES[3] }, { enabled: router.isReady && onBoard, bare: true }),
  ]
  const shown = view === 'board' ? columns : [list]
  const failed = shown.find(x => x.isError && !x.data)
  const refetch = () => shown.forEach(x => void x.refetch())
  const isLoading = !failed && shown.some(x => !x.data)
  const data = shown[0].first
  const tickets = list.tickets
  const people = data?.people || []
  const categories = data?.categories || []
  const counts = data?.counts
  const activeCount = counts ? counts.open + counts.pending + counts.on_hold : 0
  const allCount = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0
  const filtered = !!(priority || assignee || category || breached || q || contactId)

  // A dragged card stands in its new column at once; the lists follow.
  const [moved, setMoved] = useState<Record<string, { ticket: Ticket; to: TicketStatus }>>({})
  const move = useMutation(({ ticket, to }: { ticket: Ticket; to: TicketStatus }) => axios.patch(`/api/crm/tickets/${ticket.id}`, { status: to }), {
    onMutate: v => setMoved(m => ({ ...m, [v.ticket.id]: v })),
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
    onSuccess: (_r, v) => { toast.success(t('moved', { status: statusLabel(v.to) })) },
    onSettled: async (_r, _e, v) => {
      await qc.invalidateQueries('crm-tickets')
      setMoved(m => { const next = { ...m }; if (next[v.ticket.id]?.to === v.to) delete next[v.ticket.id]; return next })
    },
  })
  const more = (x: typeof list) => void x.fetchNextPage().then(r => { if (r.isError) toast.error(apiError(r.error, t('save_failed'))) })

  const showCounts = !!counts && !contactId // they are those of the whole account
  const statusTabs = [
    { id: 'active', label: t('f_active'), count: showCounts ? fmtNumber(activeCount) : undefined },
    ...ALL_STATUSES.map(s => ({ id: s, label: statusLabel(s), count: showCounts ? fmtNumber(counts![s]) : undefined })),
    { id: 'all', label: t('f_all'), count: showCounts ? fmtNumber(allCount) : undefined },
  ]

  const showAll = () => void router.replace({ pathname: router.pathname }, undefined, { shallow: true })
  const customer = contactId ? (tickets[0] || columns.find(c => c.tickets.length)?.tickets[0])?.contact : null
  const customerName = customer?.id === contactId ? contactLabel(customer) : ''

  const clearFilters = () => { setPriority(''); setAssignee(''); setCategory(''); setBreached(false); setSearch(''); if (contactId) showAll() }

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
                {contactId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-surface-2 px-3 py-2 text-sm text-ink">
                    <span className="flex min-w-0 items-center gap-2"><UserIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span className="truncate" dir="auto">{customerName ? t('for_customer', { name: customerName }) : t('for_one_customer')}</span></span>
                    <Button size="xs" variant="secondary" onClick={showAll}>{t('all_customers')}</Button>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {view === 'list' ? (
                    <div className="-mx-1 max-w-full overflow-x-auto px-1">
                      <Tabs idPrefix="ticket-status" variant="segmented" size="sm" value={status} onChange={id => setStatus(id as StatusFilter)} aria-label={t('col_status')} tabs={statusTabs} />
                    </div>
                  ) : <span className="text-sm text-muted tabular">{t('count', { n: fmtNumber(columns.reduce((n, c) => n + c.total, 0)) })}</span>}
                  <div className="flex items-center gap-2">
                    {(!!data?.breached || breached) && (
                      <Button size="sm" variant={breached ? 'danger-soft' : 'ghost'} icon={ExclamationTriangleIcon} aria-pressed={breached} onClick={() => setBreached(b => !b)}>
                        {t('breached_n', { n: fmtNumber(data?.breached || 0) })}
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

            {failed ? (
              <Card><CrmErrorState error={failed.error} onRetry={refetch} /></Card>
            ) : isLoading ? (
              <Card padding="none"><div className="flex flex-col gap-4 p-5">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} lines={2} />)}</div></Card>
            ) : allCount === 0 && !filtered ? (
              <EmptyState variant="card" icon={TicketIcon} title={t('empty_title')} description={t('empty_desc')}
                action={canEdit ? <Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('empty_action')}</Button> : undefined} />
            ) : view === 'board' ? (
              <Board people={people} canEdit={canEdit} onMove={(ticket, to) => move.mutate({ ticket, to })}
                columns={BOARD_STATUSES.map((s, i) => {
                  const own = columns[i].tickets.filter(x => !moved[x.id] || moved[x.id].to === s)
                  const came = Object.values(moved).filter(m => m.to === s && !own.some(x => x.id === m.ticket.id)).map(m => ({ ...m.ticket, status: s }))
                  return {
                    status: s, items: [...came, ...own], total: columns[i].total + came.length - (columns[i].tickets.length - own.length),
                    more: columns[i].hasNextPage ? () => more(columns[i]) : undefined, loading: columns[i].isFetchingNextPage,
                  }
                })} />
            ) : tickets.length === 0 ? (
              <Card>
                <EmptyState icon={FunnelIcon} title={t('no_results')} description={t('no_results_desc')}
                  action={filtered ? <Button variant="secondary" size="sm" onClick={clearFilters}>{t('clear_filters')}</Button> : undefined} />
              </Card>
            ) : (
              <Card padding="none" className={cn(list.isFetching && 'opacity-80 transition-opacity')}>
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
                  <span className="text-xs text-muted tabular">{t('count', { n: fmtNumber(list.total) })}</span>
                  {list.hasNextPage && (
                    <Button size="sm" variant="secondary" loading={list.isFetchingNextPage} onClick={() => more(list)}>{t('load_more')}</Button>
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

interface Column { status: TicketStatus; items: Ticket[]; total: number; more?: () => void; loading: boolean }

/** Kanban board — drag a card to another column (or use its menu on touch screens). */
function Board({ columns, people, canEdit, onMove }: { columns: Column[]; people: Person[]; canEdit: boolean; onMove: (ticket: Ticket, to: TicketStatus) => void }) {
  const { t, fmtNumber, status: statusLabel } = useTicketText()
  const [over, setOver] = useState<TicketStatus | null>(null)
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
      <div className="grid min-w-[880px] grid-cols-4 gap-4">
        {columns.map(col => (
          <section key={col.status} aria-label={statusLabel(col.status)}
            onDragOver={e => { if (canEdit) { e.preventDefault(); setOver(col.status) } }}
            onDragLeave={() => setOver(o => (o === col.status ? null : o))}
            onDrop={e => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/ticket'); const tk = columns.flatMap(c => c.items).find(x => x.id === id); if (tk && tk.status !== col.status) onMove(tk, col.status) }}
            className={cn('flex min-h-[320px] flex-col gap-3 rounded-panel border border-line-soft bg-surface-2/60 p-3 transition', over === col.status && 'border-brand-teal bg-brand-teal/5')}>
            <header className="flex items-center justify-between px-1">
              <StatusBadge status={col.status} size="md" />
              <span className="text-xs font-medium text-muted tabular">{fmtNumber(col.total)}</span>
            </header>
            {col.items.length === 0 && <p className="px-1 py-6 text-center text-xs text-muted">{t('board_empty')}</p>}
            {col.items.map(tk => (
              <article key={tk.id} draggable={canEdit}
                onDragStart={e => { e.dataTransfer.setData('text/ticket', tk.id); e.dataTransfer.effectAllowed = 'move' }}
                className={cn('group rounded-card border border-line bg-surface p-3 shadow-sm transition hover:border-line-strong hover:shadow', canEdit && 'cursor-grab active:cursor-grabbing')}>
                <Link href={`/dashboard/tickets/${tk.id}`} className="block">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted tabular">#{tk.number}</span>
                    <PriorityBadge priority={tk.priority} />
                  </div>
                  <p className="line-clamp-2 text-sm font-medium text-ink group-hover:text-link" dir="auto">{tk.subject}</p>
                  {tk.contact && <p className="mt-1 truncate text-xs text-muted">{contactLabel(tk.contact, '—')}</p>}
                </Link>
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                  <SlaChip ticket={tk} compact />
                  <PersonChip id={tk.assignee_id} people={people} />
                </div>
                {canEdit && (
                  <select aria-label={t('move_to')} value="" onChange={e => e.target.value && onMove(tk, e.target.value as TicketStatus)}
                    className="mt-2 w-full rounded-[10px] border border-line bg-surface-2 px-2 py-1 text-xs text-body lg:hidden">
                    <option value="">{t('move_to')}…</option>
                    {ALL_STATUSES.filter(s => s !== tk.status).map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
                  </select>
                )}
              </article>
            ))}
            {col.more && <Button size="sm" variant="ghost" loading={col.loading} onClick={col.more}>{t('load_more')}</Button>}
          </section>
        ))}
      </div>
    </div>
  )
}
