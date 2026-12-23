import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { logAction, getClientIp } from '@/lib/middleware'
import { toPublicInstance } from '@/lib/whatsapp'
import { activateCloudNumber, problemText, readRegisterPin } from '@/lib/cloud-number'
import { toLatinDigits } from '@/lib/bot-text'

// Asks Meta for the status, registers the number and asks again.
export const config = { maxDuration: 26 }

// /api/whatsapp/instances/<id>/register — registration of a Cloud API number.
//   POST { pin? }  finish it; `pin` = the two-step PIN the number already has
//   GET            the PIN WABEK registered it with (account owner only)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'instances')
  if (!user) return
  const db = supabaseAdmin()
  const { data: inst } = await db.from('whatsapp_instances').select('*')
    .eq('id', typeof req.query.id === 'string' ? req.query.id : '').eq('user_id', user.userId).maybeSingle()
  if (!inst || !(await memberMayUseInstance(db, user, inst.id))) return res.status(404).json({ error: 'Instance not found', code: 'not_found' })

  const log = (action: string) => logAction({ userId: user.userId, action, resource: 'whatsapp_instance', resourceId: inst.id, details: { by: user.actualUserId || null }, ipAddress: getClientIp(req) })

  if (req.method === 'GET') {
    if (user.actualUserId) return res.status(403).json({ error: 'Only the account owner can do this', code: 'owner_only' })
    await log('view_register_pin')
    return res.status(200).json({ pin: readRegisterPin(inst) })
  }

  if ((inst.instance_type || inst.type) !== 'cloud_api' || !inst.phone_number_id || !inst.access_token) {
    return res.status(400).json({ error: 'Only Cloud API numbers are registered with Meta.', code: 'not_cloud' })
  }
  const pin = toLatinDigits(String(req.body?.pin ?? '')).trim()
  if (pin && !/^\d{6}$/.test(pin)) return res.status(400).json({ error: 'The PIN has 6 digits.', code: 'invalid_pin' })

  try {
    const problem = await activateCloudNumber(inst, pin || null)
    await log('register_number')
    const { data: row } = await db.from('whatsapp_instances').select('*').eq('id', inst.id).maybeSingle()
    const instance = toPublicInstance(row)
    if (problem) return res.status(409).json({ error: problemText(problem), code: problem.code, meta_reason: problem.message, instance })
    return res.status(200).json({ success: true, instance })
  } catch (e) {
    console.error(`[instances/register] ${inst.id} failed:`, (e as Error)?.message)
    return res.status(500).json({ error: 'Could not register the number', code: 'register_failed' })
  }
}
