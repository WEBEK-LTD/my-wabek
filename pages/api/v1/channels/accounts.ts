import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { v1Channels } from '@/lib/channels/v1'

// GET /api/v1/channels/accounts — the account's connected Instagram / Messenger /
// Telegram / SMS / email accounts (no secrets). Permission: contacts:read.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const g = await v1Channels(req, res, { permission: 'contacts:read', methods: ['GET'] })
  if (!g) return
  const { data, error } = await supabaseAdmin().from('channel_accounts')
    .select('id, channel, provider, name, external_id, status, last_inbound_at, created_at')
    .eq('user_id', g.auth.userId).order('created_at', { ascending: true })
  if (error) return res.status(500).json({ error: 'Failed to load channel accounts' })
  return res.status(200).json({ accounts: data || [] })
}
