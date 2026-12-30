import { useCallback, useEffect, useRef, useState } from 'react'
import { useScreenFocus } from '@/lib/layout'
import { applyLatest, applyOlder, olderCursor, type Page, type Thread, type ThreadRow } from './thread'

/**
 * An open chat: the newest page is asked for every `pollMs` while the screen is
 * in front, older pages on demand (rules in ./thread).
 * `key` names the chat; `fetchPage` gets `before` for an older page, null = not ready.
 */
export function useThread<T extends ThreadRow>(key: string, fetchPage: ((before?: string) => Promise<Page<T>>) | null, same: (server: T, mine: T) => boolean, pollMs: number) {
  const [state, setState] = useState<{ key: string; thread: Thread<T> | null }>({ key, thread: null })
  const [error, setError] = useState<unknown>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const now = useRef({ key, fetchPage, same })
  now.current = { key, fetchPage, same }
  /** Answers may arrive in another order than they were asked for: an older one is not used. */
  const seq = useRef(0), used = useRef(0)
  const thread = state.key === key ? state.thread : null

  const change = useCallback((k: string, fn: (t: Thread<T> | null) => Thread<T> | null) => {
    setState(s => (now.current.key !== k ? s : { key: k, thread: fn(s.key === k ? s.thread : null) }))
  }, [])

  const reload = useCallback(async () => {
    const { key: k, fetchPage: get, same: eq } = now.current
    if (!get) return
    const n = ++seq.current, started = Date.now()
    try {
      const page = await get()
      if (now.current.key !== k || n < used.current) return
      used.current = n
      change(k, t => applyLatest(t, page, started, eq))
      setError(null)
    } catch (e) {
      if (now.current.key === k) setError(e)
    }
  }, [change])

  const ready = !!fetchPage
  useEffect(() => { if (ready) void reload() }, [ready, key, reload])
  useScreenFocus(useCallback(() => {
    const id = setInterval(() => void reload(), pollMs)
    return () => clearInterval(id)
  }, [reload, pollMs]))

  /** Throws when the page cannot be loaded (the screen says so). */
  const older = useCallback(async () => {
    const { key: k, fetchPage: get } = now.current
    if (!get || !thread || loadingOlder) return
    setLoadingOlder(true)
    try {
      const have = new Set(thread.rows.map(m => m.id))
      let page = await get(olderCursor(thread.rows) || undefined)
      // A whole page of rows from one moment: go on before it.
      if (page.has_more && !(page.messages || []).some(m => !have.has(m.id))) page = await get(olderCursor(thread.rows, true) || undefined)
      change(k, t => (t ? applyOlder(t, page) : t))
    } finally {
      setLoadingOlder(false)
    }
  }, [thread, loadingOlder, change])

  const edit = useCallback((fn: (rows: T[]) => T[]) => change(now.current.key, t => ({ rows: fn(t?.rows || []), hasMore: !!t?.hasMore })), [change])
  const patch = useCallback((id: string, p: Partial<T>) => edit(rows => rows.map(m => (m.id === id ? { ...m, ...p } : m))), [edit])
  return {
    rows: thread?.rows || null,
    hasMore: !!thread?.hasMore,
    error,
    reload,
    older,
    loadingOlder,
    /** A message written here, shown at once. */
    add: useCallback((m: T) => edit(rows => [...rows, m]), [edit]),
    remove: useCallback((id: string) => edit(rows => rows.filter(m => m.id !== id)), [edit]),
    patch,
    /** The server took it: it stays until the server's own copy is here. */
    sent: useCallback((id: string) => { patch(id, { local: 'sent', sent_at: Date.now() } as Partial<T>); return reload() }, [patch, reload]),
  }
}
