import { useCallback, useEffect, useRef, useState } from 'react'
import { useScreenFocus } from '@/lib/layout'
import { api } from './api'
import { useApi } from './useApi'

/**
 * A list API with pages: the first page through useApi (pull-to-refresh, polling),
 * further pages appended on demand. `style` says how the server counts pages:
 *  - 'page1' → ?page=1,2,… &limit   (commerce)
 *  - 'page0' → ?page=0,1,…          (COD queue, fixed page size)
 *  - 'offset' → ?offset=&limit       (tickets, deals)
 *  - 'inbox'  → ?page=1,2,… &offset=<rows here>: the server counts from the rows this
 *               list still shows, an older one from the page number
 */
export function usePaged<R extends { total?: number }, T>(
  path: string | null,
  query: Record<string, string | number | undefined | null>,
  opts: { pick: (r: R) => T[]; style: 'page1' | 'page0' | 'offset' | 'inbox'; size: number; pollMs?: number },
) {
  const pageQuery = (n: number, have = 0): Record<string, string | number> =>
    opts.style === 'inbox' ? { page: n + 1, ...(n ? { offset: have } : {}) } : opts.style === 'offset' ? { offset: n * opts.size, limit: opts.size } : opts.style === 'page1' ? { page: n + 1, limit: opts.size } : { page: n }
  const first = useApi<R>(path, { query: { ...query, ...pageQuery(0) }, pollMs: opts.pollMs })
  const [extra, setExtra] = useState<T[]>([])
  const [pages, setPages] = useState(1)
  const [loadingMore, setLoadingMore] = useState(false)
  /** The server had no more rows, whatever `total` says. */
  const [ended, setEnded] = useState(false)
  const key = JSON.stringify([path, query])
  // Counts restarts: a page that was asked for before one does not belong in the new list.
  const run = useRef(0)

  // A new filter starts from page one.
  useEffect(() => { run.current++; setExtra([]); setPages(1); setEnded(false) }, [key])

  // Polling may shift rows from page one into the next pages: keep each id once.
  const seen = new Set<string>()
  const items = [...(first.data ? opts.pick(first.data) : []), ...extra].filter(x => {
    const id = (x as { id?: string }).id
    if (!id) return true
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  const total = first.data?.total ?? items.length
  const hasMore = !ended && items.length < total

  const loadMore = useCallback(async () => {
    if (!path || loadingMore || !hasMore) return
    setLoadingMore(true)
    const mine = run.current
    try {
      const r = await api<R>(path, { query: { ...query, ...pageQuery(pages, items.length) } })
      if (run.current !== mine) return
      const rows = opts.pick(r)
      if (!rows.length) setEnded(true)
      setExtra(prev => [...prev, ...rows])
      setPages(p => p + 1)
    } catch { /* the next scroll tries again */ } finally {
      setLoadingMore(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, pages, items.length, hasMore, loadingMore])

  // Rows of the further pages follow too: after an action on one of them, and on coming back from its screen.
  const loadAgain = async () => {
    if (!path || pages < 2) return
    const mine = run.current
    try {
      const answers = await Promise.all(Array.from({ length: pages - 1 }, (_, i) => api<R>(path, { query: { ...query, ...pageQuery(i + 1, opts.size * (i + 1)) } })))
      if (run.current === mine) setExtra(answers.flatMap(opts.pick))
    } catch { /* what is shown stays */ }
  }
  const again = useRef(loadAgain)
  again.current = loadAgain
  const left = useRef(false)
  useScreenFocus(useCallback(() => {
    if (left.current) void again.current()
    return () => { left.current = true }
  }, []))
  const silentReload = useCallback(async () => { await Promise.all([first.silentReload(), again.current()]) }, [first])

  const refresh = useCallback(async () => { run.current++; setExtra([]); setPages(1); setEnded(false); await first.refresh() }, [first])

  return { ...first, items, total, hasMore, loadingMore, loadMore, refresh, silentReload }
}

/**
 * Further answers of a list that names its next page itself (a cursor or a page number).
 * They stay while the first answer is asked for again (polling, coming back to the screen)
 * and are then asked for again as well, so nothing is missing between them.
 * `key` names the list: another filter starts from the first page.
 */
export function useMorePages<R extends object>(key: string, first: R | null, fetchNext: (last: R, page: number) => Promise<R> | null) {
  const [extra, setExtra] = useState<{ key: string; pages: R[] }>({ key, pages: [] })
  const [loading, setLoading] = useState(false)
  const pages = extra.key === key ? extra.pages : []
  const now = useRef({ key, pages, fetchNext })
  now.current = { key, pages, fetchNext }
  const run = useRef(0)

  useEffect(() => {
    const count = now.current.pages.length
    if (!first || !count) return
    const mine = ++run.current
    void (async () => {
      const list: R[] = []
      try {
        for (let last: R = first; list.length < count;) {
          const next = now.current.fetchNext(last, list.length + 2)
          if (!next) break
          last = await next
          list.push(last)
        }
      } catch { return /* what is shown stays */ }
      if (run.current === mine && now.current.key === key) setExtra({ key, pages: list })
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first])

  const loadMore = async () => {
    const last = pages[pages.length - 1] || first
    const next = !loading && last ? fetchNext(last, pages.length + 2) : null
    if (!next) return
    const mine = ++run.current
    setLoading(true)
    try {
      const page = await next
      if (run.current === mine) setExtra({ key, pages: [...pages, page] })
    } catch { /* the next tap or scroll tries again */ } finally { setLoading(false) }
  }
  /** Pull to refresh: from the first page again. */
  const reset = () => { run.current++; setExtra({ key, pages: [] }) }
  return { all: first ? [first, ...pages] : [], loadMore, loading, reset }
}
