import type { NextApiRequest, NextApiResponse } from 'next'
import { v1JourneysAuth } from '@/lib/journeys/api-v1'
import { sendError, check } from '@/lib/journeys/server'

/** GET /api/v1/journeys — journeys with status, live version, trigger and totals. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await v1JourneysAuth(req, res, 'journeys', '/api/v1/journeys')
  if (!ctx) return
  try {
    const rows = check(await ctx.db.from('journeys').select('id, name, status, published_version, trigger_type, trigger_config, enrolled_total, converted_total, created_at, updated_at')
      .eq('user_id', ctx.userId).neq('status', 'archived').order('updated_at', { ascending: false }).limit(200)) as Array<Record<string, unknown>>
    return res.status(200).json({
      journeys: rows.map(r => ({
        id: r.id, name: r.name, status: r.status, version: r.published_version || null,
        trigger: r.trigger_type ? { type: String(r.trigger_type).replace(/^trigger\./, ''), ...(r.trigger_type === 'trigger.api_event' ? { event: (r.trigger_config as Record<string, unknown>)?.event } : {}) } : null,
        enrolled: r.enrolled_total, converted: r.converted_total, created_at: r.created_at, updated_at: r.updated_at,
      })),
    })
  } catch (e) { return sendError(res, e) }
}
