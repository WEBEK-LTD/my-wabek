// Tickets of one list (or one column of the board), page by page.
import { useInfiniteQuery } from 'react-query'
import axios from 'axios'
import type { TicketStatus } from '@/lib/crm-support/sla'
import type { Category, Person, Ticket } from './shared'

export interface TicketListResponse {
  tickets: Ticket[]
  total: number
  counts: Record<TicketStatus, number>
  breached: number
  people: Person[]
  categories: Category[]
  me: string
}

const PAGE = 50

/** `bare`: without the counts, people and categories (another list on the page has them). */
export function useTicketPages(params: Record<string, string>, opts: { enabled: boolean; bare?: boolean }) {
  const q = useInfiniteQuery<TicketListResponse>(['crm-tickets', opts.bare ? 'bare' : 'full', params],
    ({ pageParam = 0 }) => axios.get('/api/crm/tickets', { params: { ...params, limit: PAGE, offset: pageParam, ...(opts.bare || pageParam ? { counts: '0' } : {}) } }).then(r => r.data),
    { keepPreviousData: true, enabled: opts.enabled, getNextPageParam: (last, all) => (last.tickets.length && all.length * PAGE < last.total ? all.length * PAGE : undefined) })
  const pages = q.data?.pages || []
  return {
    ...q,
    first: pages[0],
    // A ticket that changed meanwhile moves the pages by one: every ticket once.
    tickets: Array.from(new Map(pages.flatMap(p => p.tickets).map(t => [t.id, t])).values()),
    total: pages[pages.length - 1]?.total || 0,
  }
}
