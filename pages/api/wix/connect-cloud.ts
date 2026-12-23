import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { toPublicInstance } from '@/lib/whatsapp'
import { saveMetaInstance } from '@/lib/meta-instance'
import { requireWixCaller } from '@/lib/wix-auth'

export const config = { maxDuration: 26 }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const caller = await requireWixCaller(req, res, 'instances', 'POST')
  if (!caller) return
  const userId = caller.userId

  const { access_token, phone_number_id, phone_number, waba_id } = req.body || {}
  if (!access_token || !phone_number_id || !phone_number) {
    return res.status(400).json({ error: 'access_token, phone_number_id, and phone_number are required' })
  }
  if (!/^\d{5,30}$/.test(String(phone_number_id)) || (waba_id && !/^\d{5,30}$/.test(String(waba_id)))) {
    return res.status(400).json({ error: 'Invalid Phone Number ID or WABA ID' })
  }

  const saved = await saveMetaInstance({
    userId, token: String(access_token), typed: true,
    phoneNumberId: String(phone_number_id), wabaId: waba_id ? String(waba_id) : undefined, phoneNumber: String(phone_number),
  })
  if (!saved.ok) {
    if (saved.code !== 'meta_lookup_failed') return res.status(saved.status).json({ error: saved.error, code: saved.code })
    const reason = saved.problem?.message
    return res.status(400).json({ error: `Meta rejected these credentials: ${reason}`, code: 'meta_rejected', meta_reason: reason })
  }

  // The number of the Wix store becomes the account's default.
  const db = supabaseAdmin()
  await db.from('whatsapp_instances').update({ is_default: false }).eq('user_id', userId).neq('id', saved.instanceId)
  await db.from('whatsapp_instances').update({ is_default: true }).eq('id', saved.instanceId).eq('user_id', userId)
  return res.status(200).json({ success: true, instance: toPublicInstance({ ...saved.instance, is_default: true }) })
}
