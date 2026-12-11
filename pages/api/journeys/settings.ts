import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, check, ensureWebhookSecret, loadAccountSettings, normalizeAccountSettings, isUuid } from '@/lib/journeys/server'
import { randomBytes } from 'crypto'

/**
 * GET /api/journeys/settings   account-wide journey settings (frequency caps, quiet hours, budget, number, webhook secret)
 * PUT /api/journeys/settings   update; { rotate_secret: true } makes a new webhook signing secret
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const write = req.method === 'PUT'
  const ctx = await requireJourneys(req, res, 'journeys', { write })
  if (!ctx) return
  const { db, userId } = ctx
  try {
    if (req.method === 'PUT') {
      const b = (req.body || {}) as Record<string, unknown>
      const cur = await loadAccountSettings(db, userId)
      const next = normalizeAccountSettings({ ...cur, ...b })
      if (next.instance_id && next.instance_id !== cur.instance_id) {
        const { data } = await db.from('whatsapp_instances').select('id').eq('id', next.instance_id).eq('user_id', userId).maybeSingle()
        if (!data) return res.status(400).json({ error: 'Unknown number', code: 'invalid_fields', fields: ['instance_id'] })
      }
      if (b.instance_id === null || b.instance_id === '') next.instance_id = null
      else if (b.instance_id !== undefined && !isUuid(b.instance_id)) return res.status(400).json({ error: 'Unknown number', code: 'invalid_fields', fields: ['instance_id'] })
      const row: Record<string, unknown> = { user_id: userId, ...next, updated_at: new Date().toISOString() }
      if (b.rotate_secret === true) row.webhook_secret = `jwh_${randomBytes(24).toString('hex')}`
      check(await db.from('journey_settings').upsert(row, { onConflict: 'user_id' }))
    } else if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET, PUT')
      return res.status(405).json({ error: 'Method not allowed' })
    }
    const secret = write || ctx.user.memberRole !== 'viewer' ? await ensureWebhookSecret(db, userId) : null
    const s = await loadAccountSettings(db, userId)
    return res.status(200).json({ settings: { ...s, webhook_secret: secret } })
  } catch (e) { return sendError(res, e) }
}
