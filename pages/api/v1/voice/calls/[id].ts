import type { NextApiRequest, NextApiResponse } from 'next'
import { v1Auth, callOut } from '@/lib/voice-video/api-v1'
import { check, sendError } from '@/lib/voice-video/server'
import { signedCrmUrl } from '@/lib/crm-support/crm-storage'
import { recordVisible } from '@/lib/governance/scope'

/** GET /api/v1/voice/calls/{id} — with the transcript and a 15-minute recording link. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await v1Auth(req, res, 'voice')
  if (!ctx) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(404).json({ error: 'Not found' })
  try {
    const c = check(await ctx.db.from('voice_calls').select('*').eq('id', id).eq('user_id', ctx.userId).maybeSingle()) as Record<string, any> | null
    if (!c || !(await recordVisible(ctx.records, 'contact', c.contact_id))) return res.status(404).json({ error: 'Not found' })
    const recording_url = c.recording_path ? await signedCrmUrl(c.recording_path, 900) : null
    return res.status(200).json({ call: { ...callOut(c), transcript: (c.transcript || []).map((e: any) => ({ role: e.role, text: e.text, at: e.at })), recording_url } })
  } catch (e) { return sendError(res, e) }
}
