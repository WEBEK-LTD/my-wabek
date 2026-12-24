// The rows of an open chat (customer, WhatsApp group, team chat), without React
// or network: tests/mobile-inbox/thread.test.ts.
//
// The screen asks for the newest page again and again and for older pages on
// demand. The two are put together by id, so loaded history stays, a changed or
// removed message follows the server, and what was just written never goes away.
export interface ThreadRow { id: string; created_at: string; local?: 'sending' | 'sent' | 'failed'; /** Phone time at which the server took it. */ sent_at?: number }
export interface Thread<T> { rows: T[]; hasMore: boolean }
export interface Page<T> { messages?: T[]; has_more?: boolean }

const PAGE = 50
const at = (r: ThreadRow) => Date.parse(r.created_at)

/** The newest page, asked for at `started`. `same`: is this server row the one written here? */
export function applyLatest<T extends ThreadRow>(prev: Thread<T> | null, page: Page<T>, started: number, same: (server: T, mine: T) => boolean): Thread<T> {
  const latest = page.messages || []
  const more = page.has_more ?? latest.length >= PAGE
  const before = prev?.rows || []
  const had = new Set(before.map(m => m.id))
  const ids = new Set(latest.map(m => m.id))
  const server = before.filter(m => !m.local)
  // Joined to what is there: keep the older rows. A gap (many new ones at once): start again from this page.
  const joined = !more || server.some(m => ids.has(m.id))
  const older = latest.length && joined ? server.filter(m => !ids.has(m.id) && at(m) <= at(latest[0])) : []
  // Rows that just appeared take the place of what was written here, one for one.
  const fresh = latest.filter(m => !had.has(m.id))
  const mine = before.filter(m => {
    if (!m.local) return false
    if (m.local === 'sent' && (m.sent_at || 0) <= started) return false
    if (m.local === 'failed') return true
    const i = fresh.findIndex(x => same(x, m))
    if (i < 0) return true
    fresh.splice(i, 1)
    return false
  })
  return { rows: [...older, ...latest, ...mine], hasMore: older.length ? !!prev?.hasMore : more }
}

/** The page before the first row, put on top. */
export function applyOlder<T extends ThreadRow>(prev: Thread<T>, page: Page<T>): Thread<T> {
  const have = new Set(prev.rows.map(m => m.id))
  const list = page.messages || []
  const more = list.filter(m => !have.has(m.id))
  return { rows: [...more, ...prev.rows], hasMore: list.length > 0 && (page.has_more ?? list.length >= PAGE) }
}

/** `before=` for the next older page: a hair after the first row, so rows of the same moment are not skipped. */
export function olderCursor(rows: ThreadRow[], exact = false): string | null {
  const first = rows.find(m => !m.local)
  if (!first) return null
  return exact ? first.created_at : new Date(at(first) + 1).toISOString()
}
