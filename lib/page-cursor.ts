// Pages of a list that is sorted newest first: the place after the last row,
// as "<time>|<id>". The time keeps its microseconds (a Date would cut them) and
// the id tells rows apart that were written in one go and share their time.
const TIME = /^\d{4}-\d{2}-\d{2}[T ][0-9:.]+(Z|[+-]\d{2}(:?\d{2})?)?$/
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Query<Q> = { or(filter: string): Q; lt(column: string, value: string): Q; order(column: string, o: { ascending: boolean }): Q }

/** Sort newest first and leave out what came before the cursor. A time without an id works too (older callers). */
export function newestAfter<Q extends Query<Q>>(q: Q, column: string, cursor: unknown): Q {
  const [at, id] = String(cursor || '').split('|')
  const time = at.replace(' ', '+')
  let r = q.order(column, { ascending: false }).order('id', { ascending: false })
  if (TIME.test(time)) r = ID.test(id || '') ? r.or(`${column}.lt."${time}",and(${column}.eq."${time}",id.lt.${id})`) : r.lt(column, time)
  return r
}

/** The cursor of the next page; null when this one was not full. */
export function nextAfter(rows: Record<string, unknown>[], column: string, size: number): string | null {
  const last = rows.length >= size ? rows[size - 1] : null
  return last ? `${last[column]}|${last.id}` : null
}
