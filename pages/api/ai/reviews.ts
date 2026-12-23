import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getReviewQueue, reviewsEnabled } from '@/lib/ai-review-engine'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  const db = supabaseAdmin()
  const isOwner = !user.actualUserId
  const ownerId = user.userId

  // ── GET: fetch reviews ───────────────────────────────────
  if (req.method === 'GET') {
    const pageNum = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
    const limitNum = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20))
    const offset = (pageNum - 1) * limitNum
    // Aggregates are computed over the most recent items only
    const STATS_SAMPLE = 1000

    if (isOwner) {
      const [list, sample, queue] = await Promise.all([
        // Owner sees all reviews
        db.from('ai_reviews')
          .select(`
            id, conversation_key, review_version, overall_summary, overall_score,
            status, created_at, reviewed_at, message_count, message_range_start, message_range_end,
            contacts(id, name, phone),
            ai_review_items(
              id, member_user_id, member_name, messages_count,
              score_overall, score_accuracy, score_professionalism, score_clarity,
              score_empathy, score_helpfulness, score_completeness, score_grammar,
              score_sales, score_compliance,
              strengths, issues, suggested_reply, coaching_notes,
              manual_comment, manual_comment_at, created_at
            )
          `, { count: 'exact' })
          .eq('owner_id', ownerId)
          .eq('status', 'completed')
          .order('created_at', { ascending: false })
          .range(offset, offset + limitNum - 1),
        // Stats for owner dashboard
        db.from('ai_review_items')
          .select('member_user_id, member_name, score_overall, issues, strengths')
          .eq('owner_id', ownerId)
          .order('created_at', { ascending: false })
          .limit(STATS_SAMPLE),
        // Replies still waiting for a review
        getReviewQueue(ownerId),
      ])
      if (list.error || sample.error) return failed(res, list.error || sample.error)

      const memberStats: Record<string, any> = {}
      for (const item of sample.data || []) {
        const mid = item.member_user_id || 'unknown'
        if (!memberStats[mid]) memberStats[mid] = {
          member_user_id: mid,
          member_name: item.member_name,
          reviews: 0, scores: [], issues: [], strengths: [],
        }
        memberStats[mid].reviews++
        if (item.score_overall !== null) memberStats[mid].scores.push(Number(item.score_overall))
        if (item.issues) memberStats[mid].issues.push(...item.issues)
        if (item.strengths) memberStats[mid].strengths.push(...item.strengths)
      }

      const memberSummary = Object.values(memberStats).map((m: any) => ({
        member_user_id: m.member_user_id,
        member_name: m.member_name,
        avg_score: m.scores.length > 0
          ? Math.round((m.scores.reduce((a: number, b: number) => a + b, 0) / m.scores.length) * 10) / 10
          : null,
        review_count: m.reviews,
        top_issues: getTopN(m.issues, 5),
        top_strengths: getTopN(m.strengths, 5),
      })).sort((a: any, b: any) => (b.avg_score || 0) - (a.avg_score || 0))

      return res.status(200).json({ reviews: list.data, total: list.count, member_summary: memberSummary, queue })
    } else {
      // Member sees only their own review items
      const memberId = user.actualUserId!
      const { data: items, count, error } = await db.from('ai_review_items')
        .select(`
          id, member_name, messages_count,
          score_overall, score_accuracy, score_professionalism, score_clarity,
          score_empathy, score_helpfulness, score_completeness, score_grammar,
          score_sales, score_compliance,
          strengths, issues, suggested_reply, coaching_notes,
          manual_comment, manual_comment_at, created_at,
          ai_reviews(id, overall_summary, message_count, message_range_start, message_range_end, reviewed_at,
            contacts(name, phone))
        `, { count: 'exact' })
        .eq('owner_id', ownerId)
        .eq('member_user_id', memberId)
        .order('created_at', { ascending: false })
        .range(offset, offset + limitNum - 1)
      if (error) return failed(res, error)

      // Member stats
      const { data: allItems } = await db.from('ai_review_items')
        .select('score_overall, score_professionalism, score_clarity, score_empathy, issues, strengths, created_at')
        .eq('owner_id', ownerId)
        .eq('member_user_id', memberId)
        .order('created_at', { ascending: false })
        .limit(STATS_SAMPLE)
      allItems?.reverse() // chronological for the trend

      const scores = (allItems || []).filter(i => i.score_overall !== null).map(i => Number(i.score_overall))
      const avgScore = scores.length > 0
        ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10
        : null

      // Trend: last 10 scores
      const trend = (allItems || []).slice(-10).map(i => ({
        date: i.created_at,
        score: i.score_overall,
      }))

      return res.status(200).json({
        items,
        total: count,
        queue: { enabled: await reviewsEnabled() },
        stats: {
          avg_score: avgScore,
          review_count: (allItems || []).length,
          top_issues: getTopN((allItems || []).flatMap(i => i.issues || []), 5),
          top_strengths: getTopN((allItems || []).flatMap(i => i.strengths || []), 5),
          trend,
        },
      })
    }
  }

  // ── PUT: add manual comment ──────────────────────────────
  if (req.method === 'PUT') {
    if (!isOwner) return res.status(403).json({ error: 'Owner only' })
    const { item_id, manual_comment } = req.body || {}
    if (!item_id) return res.status(400).json({ error: 'item_id required' })
    const comment = manual_comment ? String(manual_comment).slice(0, 5000) : null

    const { data, error } = await db.from('ai_review_items')
      .update({ manual_comment: comment, manual_comment_at: new Date().toISOString() })
      .eq('id', String(item_id))
      .eq('owner_id', ownerId)
      .select().single()

    if (error) {
      console.error('[ai/reviews] update error:', error.message)
      return res.status(500).json({ error: 'Failed to save comment' })
    }
    return res.status(200).json({ item: data })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}

function failed(res: NextApiResponse, error: { message: string } | null) {
  console.error('[ai/reviews] read error:', error?.message)
  return res.status(500).json({ error: 'Failed to load reviews' })
}

function getTopN(arr: string[], n: number): { text: string; count: number }[] {
  const freq = new Map<string, { text: string; count: number }>()
  for (const item of arr) {
    const text = item.trim()
    const seen = freq.get(text.toLowerCase())
    if (seen) seen.count++
    else freq.set(text.toLowerCase(), { text, count: 1 })
  }
  return [...freq.values()].sort((a, b) => b.count - a.count).slice(0, n)
}
