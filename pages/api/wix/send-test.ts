import { smartSend, smartSendWAWeb, resolveProvider } from '@/lib/wa-smart-send'
import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { resolveWixCaller } from '@/lib/wix-auth'
import { getAuthUser, memberCan } from '@/lib/auth'
import { getAllowedInstances } from '@/lib/inbox-access'
import { typedPhone } from '@/lib/country-code'

// POST /api/wix/send-test { to, message, wa_instance_id? } — test message for
// the Wix notifications page (Wix app iframe or the WABEK dashboard).
// Without wa_instance_id the account's default connected number is used.
// Dashboard team members need edit rights on Integrations (Wix lives there).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const caller = await resolveWixCaller(req, res)
  if (!caller) return
  const userId = caller.userId
  if (caller.via === 'session') {
    const session = await getAuthUser(req)
    if (!session.ok || !memberCan(session.payload, 'integrations', 'POST')) {
      return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
    }
  }

  const { to, message, wa_instance_id } = req.body || {}
  if (!to || !message || typeof to !== 'string' || typeof message !== 'string') return res.status(400).json({ error: 'Missing params' })
  if (message.length > 4096) return res.status(400).json({ error: 'Message too long' })

  const db = supabaseAdmin()

  // Instance (must be the caller's): the one asked for, else the default
  // connected number, else the oldest connected one. Members limited to some
  // numbers send from those only.
  const allowed = await getAllowedInstances(db, caller.session?.actualUserId || userId, userId)
  let q = db.from('whatsapp_instances')
    .select('id, user_id, status, is_default, instance_type, type, phone_number_id, access_token, created_at')
    .eq('user_id', userId)
  if (wa_instance_id) q = q.eq('id', String(wa_instance_id))
  else q = q.eq('status', 'connected')
  if (allowed) q = q.in('id', allowed)
  const { data: rows } = await q.order('created_at', { ascending: true }).limit(wa_instance_id ? 1 : 20)
  const inst = rows?.find(r => r.is_default && r.status === 'connected') || rows?.[0]

  if (!inst) return res.status(wa_instance_id ? 404 : 400).json(wa_instance_id
    ? { error: 'WhatsApp instance not found' }
    : { error: 'No connected WhatsApp instance', code: 'no_instance' })
  if (inst.status !== 'connected') return res.status(400).json({ error: 'WhatsApp not connected' })

  const phone = await typedPhone(db, userId, to)
  if (!phone) return res.status(400).json({ error: 'Enter the phone number with its country code', code: 'invalid_phone' })

  // smartSend / smartSendWAWeb already insert the outbound message row
  const r = resolveProvider(inst) === 'wa_web'
    ? await smartSendWAWeb({ userId, instanceId: inst.id, to: phone, text: message, source: 'notification' })
    : await smartSend({ userId, instanceId: inst.id, phoneNumberId: inst.phone_number_id, accessToken: inst.access_token, to: phone, text: message, forceTemplate: false, source: 'notification' })

  if (r.error === 'outside_window') return res.status(422).json({ error: r.error, code: 'outside_window' })
  if (r.error) return res.status(r.blocked ? 403 : 502).json({ error: r.error, code: r.errorCode || r.blocked })
  return res.status(200).json({ success: true, instance_id: inst.id })
}
