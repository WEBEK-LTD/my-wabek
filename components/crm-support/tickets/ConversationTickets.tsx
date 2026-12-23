// Inbox customer panel: tickets of this conversation + "Create ticket".
// Renders nothing when the plan has no helpdesk or the member has no access.
import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from 'react-query'
import axios from 'axios'
import { PlusIcon, TicketIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui'
import { usePermissions } from '@/components/layout/usePermissions'
import { CreateTicketModal, StatusBadge, useTicketText, type Category, type Person, type Ticket } from './shared'

export default function ConversationTickets({ conversationId, instanceId, contact }: {
  conversationId: string
  instanceId?: string | null
  contact?: { id: string; name: string | null; phone: string } | null
}) {
  const { t } = useTicketText()
  const { can } = usePermissions()
  const [open, setOpen] = useState(false)
  const allowed = can('support', 'view')
  const { data } = useQuery<{ tickets: Ticket[]; people: Person[]; categories: Category[] }>(
    ['crm-tickets', 'conversation', conversationId],
    () => axios.get('/api/crm/tickets', { params: { conversation_id: conversationId, status: 'all', limit: 5 } }).then(r => r.data),
    { enabled: allowed && !!conversationId, retry: false, staleTime: 30000 },
  )
  if (!allowed || !data) return null
  const canEdit = can('support', 'edit')
  return (
    <section className="flex flex-col gap-3 border-b border-line-soft px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">{t('linked_tickets')}</h3>
        {canEdit && <Button size="xs" variant="secondary" icon={PlusIcon} onClick={() => setOpen(true)}>{t('create_from_chat')}</Button>}
      </div>
      {data.tickets.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {data.tickets.map(tk => (
            <li key={tk.id}>
              <Link href={`/dashboard/tickets/${tk.id}`} className="flex items-center gap-2 rounded-[10px] px-2 py-1.5 text-sm hover:bg-surface-2">
                <TicketIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                <span className="font-mono text-xs text-muted tabular">#{tk.number}</span>
                <span className="min-w-0 flex-1 truncate text-ink" dir="auto">{tk.subject}</span>
                <StatusBadge status={tk.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {contact && data.tickets.length > 0 && (
        <Link href={`/dashboard/tickets?contact=${contact.id}`} className="self-start px-2 text-xs font-medium text-link hover:underline">{t('view_all_customer')}</Link>
      )}
      <CreateTicketModal open={open} onClose={() => setOpen(false)} people={data.people} categories={data.categories}
        prefill={{ contact: contact || null, conversation_id: conversationId, instance_id: instanceId || null }} />
    </section>
  )
}
