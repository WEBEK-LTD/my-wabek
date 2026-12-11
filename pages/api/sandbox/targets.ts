import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError } from '@/lib/journeys/server'

/** GET /api/sandbox/targets — what can be tested: journeys (drafts), automation flows, chatbots. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireJourneys(req, res, 'sandbox')
  if (!ctx) return
  const { db, userId } = ctx
  const list = async (p: PromiseLike<{ data: unknown[] | null; error: unknown }>) => { try { const r = await p; return r.error ? [] : r.data || [] } catch { return [] } }
  try {
    const [journeys, automation, chatbots] = await Promise.all([
      list(db.from('journeys').select('id, name, status, published_version').eq('user_id', userId).neq('status', 'archived').order('updated_at', { ascending: false }).limit(200)),
      list(db.from('automation_flows').select('id, name, is_active, trigger_type').eq('user_id', userId).order('created_at', { ascending: false }).limit(200)),
      list(db.from('chatbot_flows').select('id, name, is_active, trigger_type').eq('user_id', userId).order('created_at', { ascending: false }).limit(200)),
    ])
    const { data: me } = await db.from('users').select('phone').eq('id', ctx.actorId).maybeSingle()
    const since = new Date(Date.now() - 86_400_000).toISOString()
    const { count } = await db.from('sandbox_test_sends').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since)
    return res.status(200).json({
      journeys, automation, chatbots,
      my_phone: (me?.phone as string) || null,
      test_sends: { used: count || 0, limit: ctx.access.maxTestSendsDay },
    })
  } catch (e) { return sendError(res, e) }
}
