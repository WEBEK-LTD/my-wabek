import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { checkAILimit } from '@/lib/ai-engine'

// AI auto-replies are stored as ordinary outbound messages (type 'text')
// tagged meta.source = 'ai_assistant' by lib/wa-smart-send.ts (very old rows:
// type 'ai_reply') — the same reading as /api/dashboard/stats.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).end()
  const user = await requireMemberAccess(req, res, 'ai')
  if (!user) return
  const db = supabaseAdmin()

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString()

  const aiReplies = () => db
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', user.userId)
    .eq('direction', 'outbound')
    .or('type.eq.ai_reply,meta->>source.eq.ai_assistant') // legacy rows: type 'ai_reply'

  const [{ count: totalReplies }, { count: repliesThisMonth }, limitInfo] = await Promise.all([
    aiReplies(),
    aiReplies().gte('created_at', monthStart),
    checkAILimit(user.userId),
  ])

  return res.status(200).json({
    total_replies: totalReplies || 0,
    replies_this_month: repliesThisMonth || 0,
    // `used` is what the plan quota counts (ai_settings.replies_this_month).
    ...limitInfo,
  })
}
