import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { checkWebhook, problemText } from '@/lib/cloud-number'

export const config = { maxDuration: 26 }

// POST /api/whatsapp/subscribe-webhook { instance_id }: subscribe WABEK to the
// messages of this number's WhatsApp Business Account. The result stays on the
// number (whatsapp_instances.webhook_error).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).end()
  const user = await requireMemberAccess(req, res, 'instances')
  if (!user) return

  const instanceId = req.body?.instance_id as string
  if (!instanceId) return res.status(400).json({ error: 'instance_id required' })

  const db = supabaseAdmin()
  const { data: instance } = await db
    .from('whatsapp_instances')
    .select('*')
    .eq('id', instanceId)
    .eq('user_id', user.userId)
    .maybeSingle()

  if (!instance || !(await memberMayUseInstance(db, user, instance.id))) return res.status(404).json({ error: 'Instance not found' })
  if ((instance.instance_type || instance.type) !== 'cloud_api') {
    return res.status(400).json({ error: 'Only Cloud API instances use Meta webhooks.' })
  }

  try {
    const problem = await checkWebhook(instance, { subscribe: true })
    if (!problem) return res.status(200).json({ success: true, message: 'Webhook subscription active. Incoming messages should now arrive.' })
    console.log(`[subscribe-webhook] ${instance.id} refused: ${problem.code} ${problem.message || ''}`)
    return res.status(problem.code === 'no_waba' ? 400 : 502).json({ success: false, error: problemText(problem), code: problem.code, meta_reason: problem.message })
  } catch (err) {
    console.error(`[subscribe-webhook] ${instance.id} failed:`, (err as Error)?.message)
    return res.status(502).json({ success: false, error: 'Request to Meta failed' })
  }
}
