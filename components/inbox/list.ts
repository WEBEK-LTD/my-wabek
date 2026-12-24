// The loaded conversation list and what changes in it. Pure: no React, no requests.

export interface ListFilter { status: string; assign: string; me?: string }

/** Whether a conversation belongs into the open list by its status and assignee (the server knows the other filters). */
export const fitsList = (c: any, f: ListFilter): boolean =>
  (f.status === 'all' || c.status === f.status)
  && (f.assign !== 'mine' || c.assigned_to === f.me)
  && (f.assign !== 'unassigned' || !c.assigned_to)

/** One changed conversation: its row is updated, or leaves the list it no longer belongs to. */
export function changeRow(list: any[], id: string, change: Record<string, unknown>, f: ListFilter): any[] {
  return list.flatMap(c => {
    if (c.id !== id) return [c]
    const next = { ...c, ...change }
    return fitsList(next, f) ? [next] : []
  })
}

/** The first page again, with the older pages that are loaded already. */
export function mergeFirstPage(list: any[], rows: any[], hasMore: boolean): any[] {
  if (!hasMore || !rows.length) return rows
  const fresh = new Set(rows.map(c => c.id))
  const end = Date.parse(rows[rows.length - 1].last_message_at) || 0
  // Newer than the page and not on it: answered, closed or assigned meanwhile.
  return [...rows, ...list.filter(c => !fresh.has(c.id) && (Date.parse(c.last_message_at) || 0) <= end)]
}

/** The customer wrote: the server opened a resolved or pending conversation again (never one in Spam). */
export const reopenedBy = (c: any, m: any): Record<string, unknown> =>
  (m.direction === 'inbound' && c.status !== 'open' && c.status !== 'spam' ? { status: 'open', resolved_at: null } : {})
