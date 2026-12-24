import type { NextApiRequest, NextApiResponse } from 'next'
import { check, requireVoiceVideo, sendError } from '@/lib/voice-video/server'
import { signedCrmUrl } from '@/lib/crm-support/crm-storage'
import type { CallRow } from '@/lib/voice-video/voice/types'
import { recordVisible, type ScopedEntity } from '@/lib/governance/scope'

/**
 * GET  /api/voice/calls/{id}   transcript, summary, recording (signed URL, 15 min), linked records
 * POST /api/voice/calls/{id}   { action: 'retry_followup' }  send the failed follow-up again
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, 'voice')
  if (!ctx) return
  const { db, userId, records } = ctx
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const call = check(await db.from('voice_calls').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as CallRow | null
    if (!call || !(await recordVisible(records, 'contact', call.contact_id))) return res.status(404).json({ error: 'Not found' })
    if (req.method === 'POST') {
      if ((req.body || {}).action !== 'retry_followup') return res.status(400).json({ error: 'Unknown action' })
      if (call.followup_status !== 'failed') return res.status(409).json({ error: 'Nothing to retry', code: 'not_failed' })
      check(await db.from('voice_calls').update({ followup_status: 'pending', processed_at: null, process_attempts: 0, updated_at: new Date().toISOString() }).eq('id', id))
      return res.status(200).json({ ok: true })
    }
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
    const open = async (entity: ScopedEntity, linked: string | null) => !!linked && recordVisible(records, entity, linked)
    const [contact, number, appt, task, deal, order] = await Promise.all([
      call.contact_id ? db.from('contacts').select('id, name, phone').eq('id', call.contact_id).maybeSingle() : Promise.resolve({ data: null }),
      call.number_id ? db.from('voice_numbers').select('id, label, phone_number, business_name').eq('id', call.number_id).maybeSingle() : Promise.resolve({ data: null }),
      await open('appointment', call.appointment_id) ? db.from('appointments').select('id, starts_at, status').eq('id', call.appointment_id).maybeSingle() : Promise.resolve({ data: null }),
      await open('task', call.callback_task_id) ? db.from('crm_tasks').select('id, title, status, assignee_id').eq('id', call.callback_task_id).maybeSingle() : Promise.resolve({ data: null }),
      await open('deal', call.deal_id) ? db.from('crm_deals').select('id, title, status').eq('id', call.deal_id).maybeSingle() : Promise.resolve({ data: null }),
      await open('order', call.order_id) ? db.from('commerce_orders').select('id, number, total, currency, status').eq('id', call.order_id).eq('user_id', userId).maybeSingle() : Promise.resolve({ data: null }),
    ])
    const recording = call.recording_path ? await signedCrmUrl(call.recording_path, 900) : null
    const { state, recording_url, ...rest } = call
    return res.status(200).json({
      call: { ...rest, /** The number a caller with hidden caller ID gave on the phone. */ caller_phone: state?.caller_phone || null, recording: recording ? { url: recording, seconds: call.recording_seconds } : null, recording_pending: !!recording_url && !call.recording_path, agreed_list: Array.isArray(state?.agreed) ? state.agreed : [] },
      contact: contact.data, number: number.data, appointment: appt.data, task: task.data, deal: deal.data, order: order.data,
    })
  } catch (e) { return sendError(res, e) }
}
