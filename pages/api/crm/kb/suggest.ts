// GET /api/crm/kb/suggest?conversation_id=… | ?q=… — knowledge base answers
// an agent can insert into the inbox composer. Open to anyone who may view
// the inbox or the support desk; the plan must include the knowledge base.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { getAllowedInstances } from '@/lib/inbox-access'
import { getUserPlan } from '@/lib/middleware'
import { supabaseAdmin } from '@/lib/supabase'
import { effectivePermissions, levelAllows } from '@/lib/team-permissions'
import { dbFail, getHelpdeskSettings, isUuid, planAllows, str } from '@/lib/crm-support/server'
import { readableText, rankArticles } from '@/lib/crm-support/kb-search'
import { KB_CONTEXT_MIN_SCORE } from '@/lib/crm-support/kb-answer'
import { loadPublishedArticles, publicArticleUrl } from '@/lib/crm-support/kb'

const MEDIA = /^\[(image|video|audio|document|sticker|ptt|interactive|location|contacts)\]$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const user = await requireAuth(req, res)
  if (!user) return
  if (user.actualUserId && user.memberRole !== 'admin') {
    const perms = user.memberPermissions || effectivePermissions(user.memberRole || 'viewer', null)
    if (!levelAllows(perms.inbox, 'view') && !levelAllows(perms.support, 'view')) {
      return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
    }
  }
  const ownerId = user.userId
  res.setHeader('Cache-Control', 'no-store')
  // Not in the plan: no suggestions (not an error for the inbox).
  if (!planAllows(await getUserPlan(ownerId), 'allow_knowledge_base')) return res.status(200).json({ suggestions: [], query: null, available: false })

  let q = str(req.query.q, 1000)
  const conversationId = req.query.conversation_id
  if (!q && isUuid(conversationId)) {
    const db = supabaseAdmin()
    const { data: conv } = await db.from('conversation_assignments').select('contact_id, instance_id').eq('id', conversationId).eq('owner_id', ownerId).maybeSingle()
    const allowed = await getAllowedInstances(db, user.actualUserId || ownerId, ownerId)
    if (!conv || (allowed && !allowed.includes(conv.instance_id))) return res.status(404).json({ error: 'Conversation not found' })
    let mq = db.from('messages').select('content, direction').eq('user_id', ownerId).eq('contact_id', conv.contact_id)
      .order('created_at', { ascending: false }).limit(10)
    if (conv.instance_id) mq = mq.eq('instance_id', conv.instance_id)
    const { data: msgs } = await mq
    // The customer's latest question (only when they spoke last).
    const latest = (msgs || [])[0]
    if (latest?.direction === 'inbound') {
      q = (msgs || []).filter((m, i, all) => m.direction === 'inbound' && all.slice(0, i).every(x => x.direction === 'inbound'))
        .map(m => String(m.content || '').trim()).filter(t => t && !MEDIA.test(t)).slice(0, 3).reverse().join('\n') || null
    }
  }
  if (!q) return res.status(200).json({ suggestions: [], query: null, available: true })

  const { docs, error } = await loadPublishedArticles(ownerId, { aiOnly: false })
  if (error) return dbFail(res, 'kb-suggest', error)
  const settings = await getHelpdeskSettings(ownerId)
  const hits = rankArticles(docs, q, { limit: 3, minScore: KB_CONTEXT_MIN_SCORE })
  return res.status(200).json({
    available: true,
    query: q.slice(0, 300),
    suggestions: hits.map(h => {
      const body = readableText(h.doc.body)
      const url = publicArticleUrl(settings, h.doc)
      return {
        id: h.doc.id,
        title: h.doc.title,
        snippet: h.snippet,
        text: `${body.length > 900 ? body.slice(0, 900).replace(/\s+\S*$/, '') + ' …' : body}${url ? `\n\n${url}` : ''}`,
        url,
      }
    }),
  })
}
