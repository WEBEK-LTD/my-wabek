import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useApi } from './useApi'

/**
 * A list API with pages: the first page through useApi (pull-to-refresh, polling),
 * further pages appended on demand. `style` says how the server counts pages:
 *  - 'page1' → ?page=1,2,… &limit   (commerce)
 *  - 'page0' → ?page=0,1,…          (COD queue, fixed page size)
 *  - 'offset' → ?offset=&limit       (tickets, deals)
 */
export function usePaged<R extends { total?: number }, T>(
  path: string | null,
  query: Record<string, string | number | undefined | null>,
  opts: { pick: (r: R) => T[]; style: 'page1' | 'page0' | 'offset'; size: number; pollMs?: number },
) {
  const pageQuery = (n: number): Record<string, string | number> =>
    opts.style === 'offset' ? { offset: n * opts.size, limit: opts.size } : opts.style === 'page1' ? { page: n + 1, limit: opts.size } : { page: n }
  const first = useApi<R>(path, { query: { ...query, ...pageQuery(0) }, pollMs: opts.pollMs })
  const [extra, setExtra] = useState<T[]>([])
  const [pages, setPages] = useState(1)
  const [loadingMore, setLoadingMore] = useState(false)
  const key = JSON.stringify([path, query])
  // Counts restarts: a page that was asked for before one does not belong in the new list.
  const run = useRef(0)

  // A new filter starts from page one.
  useEffect(() => { run.current++; setExtra([]); setPages(1) }, [key])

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
  const hasMore = items.length < total

  const loadMore = useCallback(async () => {
    if (!path || loadingMore || !hasMore) return
    setLoadingMore(true)
    const mine = run.current
    try {
      const r = await api<R>(path, { query: { ...query, ...pageQuery(pages) } })
      if (run.current !== mine) return
      setExtra(prev => [...prev, ...opts.pick(r)])
      setPages(p => p + 1)
    } catch { /* the next scroll tries again */ } finally {
      setLoadingMore(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key, pages, hasMore, loadingMore])

  const refresh = useCallback(async () => { run.current++; setExtra([]); setPages(1); await first.refresh() }, [first])

  return { ...first, items, total, hasMore, loadingMore, loadMore, refresh }
}
