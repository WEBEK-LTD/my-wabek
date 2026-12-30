// Which database WABEK talks to. WABEK_DB_URL + WABEK_DB_KEY name our own database server
// (docs/database-server.md); without both, the Supabase project of the other variables is
// used. Taking the two away and deploying again is the way back.
//
// Sign-in with Google, Facebook and GitHub is separate: lib/social-login.ts, or the Supabase
// project for a provider whose keys are not saved in /admin/platform-keys.
import { wellFormedFetch } from './well-formed'

export interface DbServer { url: string; key: string; own: boolean }

export function dbServer(env: Record<string, string | undefined> = process.env): DbServer {
  const url = (env.WABEK_DB_URL || '').trim().replace(/\/+$/, ''), key = (env.WABEK_DB_KEY || '').trim()
  if (url && key) return { url, key, own: true }
  return {
    // The Netlify integration adds its own names.
    url: env.NEXT_PUBLIC_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_DATABASE_URL || env.SUPABASE_DATABASE_URL || '',
    key: env.SUPABASE_SERVICE_ROLE_KEY || '',
    own: false,
  }
}

/** Longest address sent as it is: the web server in front of our database refuses more than 8 KB. */
const MAX_ADDRESS = 7000

/**
 * fetch for our own database server. A request with hundreds of ids has an address longer
 * than its web server accepts, so the filter goes in the body and the server puts it back
 * (db-server/long-requests.js).
 */
export const ownDbFetch: typeof fetch = (input, init) => {
  const address = typeof input === 'string' ? input : input instanceof URL ? input.toString() : ''
  const cut = address.indexOf('?')
  if (address.length <= MAX_ADDRESS || cut < 0 || !address.includes('/rest/v1/')) return wellFormedFetch(input, init)
  if (init?.body != null && typeof init.body !== 'string') return wellFormedFetch(input, init)
  const headers = new Headers(init?.headers)
  headers.set('x-wabek-long', (init?.method || 'GET').toUpperCase())
  headers.set('content-type', 'application/json')
  return wellFormedFetch(address.slice(0, cut), { ...init, method: 'POST', headers, body: JSON.stringify({ query: address.slice(cut + 1), body: init?.body ?? null }) })
}
