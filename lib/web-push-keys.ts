// The keys browser notifications are sent with: Admin → Settings → Integrations
// (system_settings.push_settings), else the VAPID_* environment variables.
// The switch there turns the whole feature off: no browser gets a key, nothing
// is sent. Half a key, or a text that is no key, counts as "not set up".
import { supabaseAdmin } from './supabase'
import { settingObject } from './settings'

export interface PushKeys { publicKey: string; privateKey: string; subject: string }
export interface PushSetup { keys: PushKeys | null; enabled: boolean }

/** A key as `web-push generate-vapid-keys` writes it: 65 or 32 bytes in base64url. */
const isKey = (v: unknown, bytes: number): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]+={0,2}$/.test(v.trim()) && Buffer.from(v.trim(), 'base64url').length === bytes

export function readPushSetup(value: unknown): PushSetup {
  const s = settingObject(value) as { vapid_public?: unknown; vapid_private?: unknown; vapid_subject?: unknown; enabled?: unknown }
  const saved = !!s.vapid_public
  const pub = saved ? s.vapid_public : process.env.VAPID_PUBLIC_KEY
  const priv = saved ? s.vapid_private : process.env.VAPID_PRIVATE_KEY
  const subject = typeof s.vapid_subject === 'string' && /^(mailto:|https:)/.test(s.vapid_subject) ? s.vapid_subject : 'mailto:admin@waabek.com'
  const keys = isKey(pub, 65) && isKey(priv, 32) ? { publicKey: pub.trim(), privateKey: priv.trim(), subject } : null
  // Keys of the environment work without a switch until someone uses it.
  return { keys, enabled: s.enabled === undefined && !saved ? !!keys : s.enabled === true }
}

export async function pushSetup(): Promise<PushSetup> {
  const { data, error } = await supabaseAdmin().from('system_settings').select('value').eq('key', 'push_settings').maybeSingle()
  if (error) throw new Error(`push settings: ${error.message}`)
  return readPushSetup(data?.value)
}
