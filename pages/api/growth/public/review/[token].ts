import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { rateLimitAsync } from '@/lib/middleware'
import { findByToken, laterStatus } from '@/lib/growth/reviews'
import { loadSettings } from '@/lib/growth/settings'
import { publicBrand } from '@/lib/growth/public'
import { reviewRoute } from '@/lib/growth/core/schedule'

const limiter = rateLimitAsync({ maxRequests: 60, windowMs: 60 * 1000 })

// Public review page data (/rv/<token>).
// GET  — business name / logo, the customer's earlier answer (if any)
// POST — { action: 'open' } · { action: 'rate', rating } → { route, google_url? }
//        { action: 'click' } (went to Google) · { action: 'feedback', feedback }
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limiter(req, res))) return
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  const row = await findByToken(String(req.query.token || ''))
  if (!row || row.status === 'scheduled' || row.status === 'skipped') return res.status(404).json({ error: 'Not found' })
  const settings = await loadSettings(row.user_id)
  const db = supabaseAdmin()
  const now = new Date().toISOString()

  if (req.method === 'GET') {
    return res.status(200).json({
      brand: await publicBrand(row.user_id, settings),
      language: row.language, name: row.name, rating: row.rating, feedback_sent: !!row.feedback,
      // Everybody who rated may go to Google; the route only decides what the page asks first.
      route: row.rating ? reviewRoute(row.rating, settings.reviews.threshold) : null,
      google_url: row.rating ? settings.reviews.google_review_url || null : null,
    })
  }
  const body = (req.body || {}) as Record<string, unknown>
  switch (body.action) {
    case 'open':
      if (!row.opened_at) await db.from('review_requests').update({ opened_at: now, status: laterStatus(row.status, 'opened') }).eq('id', row.id)
      return res.status(200).json({ ok: true })
    case 'rate': {
      const rating = Math.round(Number(body.rating))
      if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ error: 'rating must be 1–5' })
      await db.from('review_requests').update({ rating, rated_at: now, status: laterStatus(row.status, 'rated'), opened_at: row.opened_at || now }).eq('id', row.id)
      const route = reviewRoute(rating, settings.reviews.threshold)
      return res.status(200).json({ route, google_url: settings.reviews.google_review_url || null })
    }
    case 'click':
      await db.from('review_requests').update({ clicked_at: row.clicked_at || now, status: 'clicked' }).eq('id', row.id)
      return res.status(200).json({ ok: true, google_url: settings.reviews.google_review_url || null })
    case 'feedback': {
      const feedback = typeof body.feedback === 'string' ? body.feedback.trim().slice(0, 2000) : ''
      if (!feedback) return res.status(400).json({ error: 'feedback required' })
      await db.from('review_requests').update({ feedback, feedback_at: now, status: laterStatus(row.status, 'feedback') }).eq('id', row.id)
      return res.status(200).json({ ok: true })
    }
    default:
      return res.status(400).json({ error: 'Unknown action' })
  }
}
