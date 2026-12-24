import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { safeEqual } from '@/lib/security'
import { withTimeout } from '@/lib/raw-body'
import { parseTelegramUpdate } from '@/lib/channels/core'
import { accountByToken, askAgain, handleChannelInbound, secretOf } from '@/lib/channels/server'

// Telegram Bot API webhook of one connected bot (set by /api/channels/accounts
// with setWebhook). The URL token identifies the account; Telegram echoes the
// secret_token we registered in X-Telegram-Bot-Api-Secret-Token.
export const config = { api: { bodyParser: { sizeLimit: '1mb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const acc = await accountByToken(db, String(req.query.token || ''))
  if (!acc || acc.channel !== 'telegram') return res.status(404).json({ error: 'Not found' })
  const secret = secretOf(acc, 'webhook_secret')
  if (!secret || !safeEqual(String(req.headers['x-telegram-bot-api-secret-token'] || ''), secret)) return res.status(401).json({ error: 'Unauthorized' })
  const msg = parseTelegramUpdate(req.body, acc.external_id)
  // Telegram repeats what is not answered with 200, and holds the messages after it back until then.
  const outcome = msg ? await withTimeout(handleChannelInbound(acc, msg).catch(e => { console.error('[channels/telegram]', (e as Error)?.message); return 'failed' as const }), 8000, 'failed' as const) : 'ignored'
  if (msg && askAgain(outcome, msg)) return res.status(503).json({ error: 'Not stored yet, send again' })
  return res.status(200).json({ ok: true })
}
