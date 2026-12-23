// Contact page › Tickets tab.
import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from 'react-query'
import axios from 'axios'
import { PlusIcon, TicketIcon } from '@heroicons/react/24/outline'
import { Button, EmptyState, Skeleton } from '@/components/ui'
import { CrmErrorState } from '../StateViews'
import type { ContactPanelProps } from '../ContactCrmSection'
import { CreateTicketModal, PriorityBadge, SlaChip, StatusBadge, useTicketText, type Category, type Person, type Ticket } from './shared'

export default function ContactTicketsPanel({ contactId, contactName, contactPhone, canEdit }: ContactPanelProps) {
  const { t, fmtRelative, fmtNumber } = useTicketText()
  const [open, setOpen] = useState(false)
  const { data, isLoading, isError, error, refetch } = useQuery<{ tickets: Ticket[]; total: number; people: Person[]; categories: Category[] }>(
    ['crm-tickets', 'contact', contactId],
    () => axios.get('/api/crm/tickets', { params: { contact_id: contactId, status: 'all', limit: 20, sort: 'created' } }).then(r => r.data),
    { retry: false },
  )
  if (isError && !data) return <CrmErrorState size="sm" error={error} onRetry={() => refetch()} />
  if (isLoading || !data) return <div className="p-5"><Skeleton lines={3} /></div>
  return (
    <div>
      {canEdit && (
        <div className="flex justify-end px-5 pt-3 sm:px-6">
          <Button size="sm" variant="secondary" icon={PlusIcon} onClick={() => setOpen(true)}>{t('new_ticket')}</Button>
        </div>
      )}
      {data.tickets.length === 0 ? (
        <EmptyState size="sm" icon={TicketIcon} title={t('contact_empty')} description={t('contact_empty_desc')} />
      ) : (
        <ul className="mt-2 divide-y divide-line-soft border-t border-line-soft">
          {data.tickets.map(tk => (
            <li key={tk.id}>
              <Link href={`/dashboard/tickets/${tk.id}`} className="flex flex-col gap-1.5 px-5 py-3 transition hover:bg-surface-2 sm:px-6">
                <span className="flex items-center gap-2">
                  <span className="font-mono text-xs text-muted tabular">#{tk.number}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink" dir="auto">{tk.subject}</span>
                  <PriorityBadge priority={tk.priority} />
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={tk.status} />
                  <SlaChip ticket={tk} />
                  <span className="ms-auto text-xs text-muted">{fmtRelative(tk.created_at)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {data.total > data.tickets.length && (
        <div className="border-t border-line-soft px-5 py-3 sm:px-6"><Button size="sm" variant="secondary" href={`/dashboard/tickets?contact=${contactId}`}>{t('view_all', { n: fmtNumber(data.total) })}</Button></div>
      )}
      <CreateTicketModal open={open} onClose={() => setOpen(false)} people={data.people} categories={data.categories}
        prefill={{ contact: { id: contactId, name: contactName || null, phone: contactPhone || '' } }} />
    </div>
  )
}
