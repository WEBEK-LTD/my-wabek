// WABEK API client of the side panel. The token is the scoped extension
// token (wbx_…) from pairing — never a password, never the dashboard session.
export const DEFAULT_SERVER = 'https://waabek.com'

export interface Stored { server: string; token: string | null; lang: string | null }

export async function loadStored(): Promise<Stored> {
  const s = await chrome.storage.local.get(['server', 'token', 'lang'])
  return { server: typeof s.server === 'string' && s.server ? s.server : DEFAULT_SERVER, token: typeof s.token === 'string' ? s.token : null, lang: typeof s.lang === 'string' ? s.lang : null }
}

export class ApiError extends Error {
  constructor(public status: number, public code: string | null, message: string) { super(message) }
}

/** https origin of a server URL typed by the person, or null. */
export function serverOrigin(v: string): string | null {
  try {
    const u = new URL(v.trim())
    return u.protocol === 'https:' ? u.origin : null
  } catch { return null }
}

/** Custom servers (white-label domains) need the person's OK for that host. */
export async function ensureHostPermission(origin: string): Promise<boolean> {
  if (origin === DEFAULT_SERVER) return true
  const origins = [`${origin}/*`]
  if (await chrome.permissions.contains({ origins })) return true
  return chrome.permissions.request({ origins })
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { server, token } = await loadStored()
  const r = await fetch(`${server}${path}`, {
    method: init.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: 'omit',
  })
  let data: Record<string, unknown> = {}
  try { data = await r.json() } catch { /* empty body */ }
  if (!r.ok) throw new ApiError(r.status, typeof data.code === 'string' ? data.code : null, typeof data.error === 'string' ? data.error : `HTTP ${r.status}`)
  return data as T
}
