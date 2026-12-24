import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction, getClientIp } from '@/lib/middleware'
import { platformBrand } from '@/lib/email'
import { getSupportHours } from '@/lib/support-hours'

const MAX_LENGTH = 50000

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('system_settings').select('value').eq('key', 'support_ai_knowledge').maybeSingle()
    if (error) {
      console.error('[admin/support/knowledge] load failed:', error.message)
      return res.status(500).json({ error: 'Failed to load knowledge' })
    }
    return res.status(200).json({
      knowledge: typeof data?.value === 'string' ? data.value : '',
      // What the assistant is told anyway (pages/api/support/ai-reply.ts).
      built_in: { hours: await getSupportHours(), support_email: (await platformBrand()).supportEmail },
    })
  }

  if (req.method === 'POST') {
    const { knowledge } = req.body || {}
    if (knowledge !== undefined && knowledge !== null && typeof knowledge !== 'string') {
      return res.status(400).json({ error: 'knowledge must be text' })
    }
    const text = (knowledge || '') as string
    if (text.length > MAX_LENGTH) return res.status(400).json({ error: `Knowledge is too long (max ${MAX_LENGTH} characters)` })
    const { error } = await db.from('system_settings').upsert(
      { key: 'support_ai_knowledge', value: text, updated_at: new Date().toISOString() },
      { onConflict: 'key' }
    )
    if (error) {
      console.error('[admin/support/knowledge] save failed:', error.message)
      return res.status(500).json({ error: 'Failed to save knowledge' })
    }
    await logAction({
      userId: admin.userId, action: 'admin_update_support_knowledge', resource: 'system_settings', resourceId: 'support_ai_knowledge',
      details: { length: text.length }, ipAddress: getClientIp(req),
    })
    return res.status(200).json({ success: true })
  }

  return res.status(405).end()
}
