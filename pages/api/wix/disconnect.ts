import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireWixCaller } from '@/lib/wix-auth'
import { disconnectWAWeb } from '@/lib/wa-web-state'
import { resolveProvider } from '@/lib/wa-smart-send'

// POST { wa_instance_id } — disconnect one of the account's WhatsApp numbers
// from the Wix app (signed instance) or the dashboard (session; team members
// need edit rights on Numbers). A WhatsApp Web number also ends its session
// on the WA server (otherwise it would stay logged in and keep receiving).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const caller = await requireWixCaller(req, res, 'instances', 'POST')
  if (!caller) return

  const { wa_instance_id } = req.body || {}
  if (!wa_instance_id || typeof wa_instance_id !== 'string') return res.status(400).json({ error: 'Missing params' })

  const db = supabaseAdmin()
  const { data: inst } = await db.from('whatsapp_instances')
    .select('id, user_id, instance_type, type')
    .eq('id', wa_instance_id).eq('user_id', caller.userId).maybeSingle()
  if (!inst) return res.status(404).json({ error: 'WhatsApp instance not found' })

  if (resolveProvider(inst) === 'wa_web') {
    try {
      await disconnectWAWeb(inst.id) // also marks the row disconnected
    } catch (e) {
      console.error('[wix disconnect] WA Web logout failed:', (e as Error)?.message)
      return res.status(503).json({ error: 'Cannot reach WA Web server', code: 'wa_server_unreachable' })
    }
    return res.status(200).json({ success: true })
  }
  await db.from('whatsapp_instances')
    .update({ status: 'disconnected', updated_at: new Date().toISOString() })
    .eq('id', inst.id)
    .eq('user_id', caller.userId)

  return res.status(200).json({ success: true })
}
