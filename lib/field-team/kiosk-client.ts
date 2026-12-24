// Browser side of the shop tablet (/kiosk): token + config cache and the
// offline submission queue (localStorage). Every submission carries a client
// id, so a replay after a lost response is applied once by the server.
import { pruneQueue, retryDelay, type KioskMode, type QueuedSubmission } from './core/kiosk'
import type { KioskConfig, KioskProduct } from './kiosk'

const K = { token: 'wabek_kiosk_token', config: 'wabek_kiosk_config', queue: 'wabek_kiosk_queue_v1' }

const ls = (): Storage | null => { try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null } }
export const getToken = () => ls()?.getItem(K.token) || null
export const setToken = (t: string | null) => { try { if (t) ls()?.setItem(K.token, t); else ls()?.removeItem(K.token) } catch { /* storage full / blocked */ } }
export function getCachedConfig(): KioskConfig | null { try { const r = ls()?.getItem(K.config); return r ? JSON.parse(r) as KioskConfig : null } catch { return null } }
export const setCachedConfig = (c: KioskConfig | null) => { try { if (c) ls()?.setItem(K.config, JSON.stringify(c)); else ls()?.removeItem(K.config) } catch { /* ignore */ } }

type Item = QueuedSubmission & { next_at?: number }
function readQueue(): Item[] { try { return pruneQueue(JSON.parse(ls()?.getItem(K.queue) || '[]')) as Item[] } catch { return [] } }
function writeQueue(q: Item[]) { try { ls()?.setItem(K.queue, JSON.stringify(q)) } catch { /* ignore */ } }
export const queueSize = () => readQueue().length

export const newClientId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '') : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`)

export class KioskHttpError extends Error {
  status: number
  code: string | null
  constructor(status: number, code: string | null) { super(code || `HTTP ${status}`); this.status = status; this.code = code }
}

async function call<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), init.timeoutMs ?? 10000)
  try {
    const token = getToken()
    const res = await fetch(path, {
      ...init, signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Kiosk ${token}` } : {}), ...(init.headers || {}) },
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new KioskHttpError(res.status, (data as { code?: string }).code || null)
    return data as T
  } finally { clearTimeout(timer) }
}

export async function pair(code: string): Promise<KioskConfig> {
  const r = await call<{ token: string; config: KioskConfig }>('/api/kiosk/pair', { method: 'POST', body: JSON.stringify({ code, app_version: 'web-1' }) })
  setToken(r.token)
  setCachedConfig(r.config)
  return r.config
}

export async function refreshConfig(): Promise<KioskConfig> {
  const c = await call<KioskConfig>('/api/kiosk/config?v=web-1')
  setCachedConfig(c)
  return c
}

export const loadProducts = (category: string | null, from: number) =>
  call<{ products: KioskProduct[]; total: number }>(`/api/kiosk/products?from=${from}${category ? `&category=${encodeURIComponent(category)}` : ''}`)

export type SubmitOutcome = { kind: 'done'; result: Record<string, unknown> } | { kind: 'queued'; item: QueuedSubmission } | { kind: 'invalid'; code: string | null; field?: string }

/** Network or server trouble (retry later) vs. a request the server refused (do not retry). */
const retryable = (e: unknown) => !(e instanceof KioskHttpError) || e.status >= 500 || e.status === 429 || e.status === 408

type Result = Record<string, unknown>
/** One attempt. The server is still working on an earlier one → thrown as "try again later". */
async function send(it: QueuedSubmission): Promise<Result> {
  const r = await call<{ ok: boolean; result: Result }>('/api/kiosk/submit', { method: 'POST', body: JSON.stringify({ client_id: it.client_id, mode: it.mode, created_at: it.created_at, payload: it.payload }), timeoutMs: 12000 })
  if (r.result?.pending) throw new KioskHttpError(503, 'pending')
  return r.result || {}
}

/** The customer is still in front of the tablet: try the waiting submission again (null = not yet). */
export async function retryNow(item: QueuedSubmission): Promise<SubmitOutcome | null> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null
  const drop = () => writeQueue(readQueue().filter(x => x.client_id !== item.client_id))
  try {
    const result = await send(item)
    drop()
    return { kind: 'done', result }
  } catch (e) {
    if (retryable(e) || (e as KioskHttpError).status === 401) return null
    drop()
    return { kind: 'invalid', code: (e as KioskHttpError).code }
  }
}

/** Send now when possible; on a network / server failure keep it for later. */
export async function submit(mode: KioskMode, payload: Record<string, unknown>): Promise<SubmitOutcome> {
  const item: Item = { client_id: newClientId(), mode, created_at: new Date().toISOString(), payload, tries: 0 }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { writeQueue([...readQueue(), item]); return { kind: 'queued', item } }
  try {
    return { kind: 'done', result: await send(item) }
  } catch (e) {
    if (retryable(e)) { writeQueue([...readQueue(), { ...item, tries: 1, next_at: Date.now() + retryDelay(0) }]); return { kind: 'queued', item } }
    return { kind: 'invalid', code: (e as KioskHttpError).code }
  }
}

/** Replay queued submissions whose retry time has come. Returns how many are still waiting. */
export async function flushQueue(force = false): Promise<number> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return queueSize()
  const q = readQueue()
  const keep: Item[] = []
  for (const it of q) {
    if (!force && it.next_at && it.next_at > Date.now()) { keep.push(it); continue }
    try {
      await send(it)
    } catch (e) {
      if (e instanceof KioskHttpError && e.status === 401) { keep.push(it); continue } // unpaired: keep until paired again
      if (retryable(e)) keep.push({ ...it, tries: it.tries + 1, next_at: Date.now() + retryDelay(it.tries + 1) })
      // refused for good (validation / mode turned off): dropped
    }
  }
  // Keep anything queued while we were flushing; what arrived meanwhile on the result screen stays gone.
  const now = readQueue()
  const added = now.filter(x => !q.some(y => y.client_id === x.client_id))
  const left = keep.filter(x => now.some(y => y.client_id === x.client_id))
  writeQueue([...left, ...added])
  return left.length + added.length
}

/** sha256 hex in the browser (for the offline staff-PIN check). */
export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}
export const pinMatches = async (deviceId: string, pin: string, digest: string) => (await sha256Hex(`wabek-kiosk-pin:${deviceId}:${pin}`)) === digest
