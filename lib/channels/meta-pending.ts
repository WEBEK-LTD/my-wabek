// Pages found by the Meta OAuth callback, kept for 30 minutes until the person
// picks which Pages / Instagram accounts to connect. Stored in system_settings
// (`channels_meta_<key>`) with every page token sealed. Server-side only.
import { randomBytes } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { decryptSecret, encryptSecret } from '@/lib/secret-box'
import type { MetaPage } from './providers/meta'

const TTL_MS = 30 * 60 * 1000
const aad = (key: string, pageId: string) => `channels_meta_pending:${key}:${pageId}`
export const PENDING_KEY_RE = /^[a-f0-9]{32}$/

interface Stored { userId: string; created_at: string; pages: (Omit<MetaPage, 'access_token'> & { token: string })[] }

export async function savePendingPages(userId: string, pages: MetaPage[]): Promise<string> {
  const key = randomBytes(16).toString('hex')
  const value: Stored = {
    userId, created_at: new Date().toISOString(),
    pages: pages.slice(0, 100).map(p => ({ id: p.id, name: p.name, picture: p.picture, instagram: p.instagram, token: encryptSecret(p.access_token, aad(key, p.id)) })),
  }
  await supabaseAdmin().from('system_settings').upsert({ key: `channels_meta_${key}`, value, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  return key
}

/** Pages of a pending selection (tokens decrypted only when `withTokens`). Null when missing / expired / not this owner's. */
export async function loadPendingPages(key: unknown, userId: string, withTokens = false): Promise<MetaPage[] | null> {
  if (typeof key !== 'string' || !PENDING_KEY_RE.test(key)) return null
  const { data } = await supabaseAdmin().from('system_settings').select('value').eq('key', `channels_meta_${key}`).maybeSingle()
  const v = data?.value as Stored | undefined
  if (!v || v.userId !== userId || !v.created_at || Date.now() - Date.parse(v.created_at) > TTL_MS) return null
  return v.pages.map(p => ({ id: p.id, name: p.name, picture: p.picture, instagram: p.instagram, access_token: withTokens ? (decryptSecret(p.token, aad(key, p.id)) || '') : '' }))
}

export async function dropPendingPages(key: string): Promise<void> {
  await supabaseAdmin().from('system_settings').delete().eq('key', `channels_meta_${key}`)
}
