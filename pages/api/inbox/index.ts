import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { escapeFilterValue, phoneSearch } from '@/lib/security'
import { getAllowedInstances, canUseInstance, ownsContact, isValidAssignee, saveConversationAssignment } from '@/lib/inbox-access'
import { unreadByConversation } from '@/lib/inbox-unread'
import { ofFormerNumber, withFormerNumbers } from '@/lib/number-removal'
import { v4 as uuidv4 } from 'uuid'
import { isChannel, isExtraChannel } from '@/lib/channels/types'
import { channelEnrichment } from '@/lib/channels/inbox'
import { recordScopeFor, scopeOrFilter, SCOPE_COLUMNS } from '@/lib/governance/scope'
import { applyBranch, branchScope } from '@/lib/crm-branches/scope'
import { featureOn, loadSettings, planAccess } from '@/lib/ai-crm/server'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'

const STATUSES = ['open', 'pending', 'resolved', 'spam']
const PRIORITIES = ['low', 'normal', 'high', 'urgent']
/** `ai=` filters: the column (a function of the conversation row, migration 420) and the value it must have. */
const AI_FILTERS: Record<string, [column: string, value: string | boolean]> = {
  ai: ['inbox_last_from', 'ai'],
  awaiting: ['inbox_last_from', 'customer'],
  unhappy: ['inbox_unhappy', true],
  hot: ['inbox_hot', true],
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  const db = supabaseAdmin()

  // The effective owner is either the user themselves or their owner (sub-account)
  const ownerId = user.userId  // requireAuth already resolves sub_account_of
  const actingUserId = user.actualUserId || user.userId

  if (req.method === 'GET') {
    const status = typeof req.query.status === 'string' ? req.query.status : 'open'
    const assigned_to = typeof req.query.assigned_to === 'string' ? req.query.assigned_to : undefined
    const instance_id = typeof req.query.instance_id === 'string' ? req.query.instance_id : undefined
    const search = typeof req.query.search === 'string' ? escapeFilterValue(req.query.search) : ''
    // Deep link from a contact page: only this contact's conversation(s).
    const contactFilter = typeof req.query.contact_id === 'string' && /^[0-9a-f-]{36}$/i.test(req.query.contact_id) ? req.query.contact_id : undefined
    // Unified inbox (lib/channels, migration 250): only this channel's conversations.
    const channelFilter = typeof req.query.channel === 'string' && isChannel(req.query.channel) ? req.query.channel : undefined
    // Comma list, all of them must match. Mood and buying intent only while the account has them.
    const wantedAi = String(req.query.ai || '').split(',')
    let aiFilters = Object.keys(AI_FILTERS).filter(f => wantedAi.includes(f))
    if (aiFilters.some(f => f === 'unhappy' || f === 'hot')) {
      const moods = await Promise.all([planAccess(ownerId), loadSettings(db, ownerId)])
        .then(([access, settings]) => featureOn(access, settings, 'sentiment')).catch(() => false)
      if (!moods) aiFilters = aiFilters.filter(f => f !== 'unhappy' && f !== 'hot')
    }
    const page = Math.min(Math.max(parseInt(String(req.query.page || '1'), 10) || 1, 1), 1000)
    const limit = 30
    // `offset` instead of `page`: rows the caller has that still match. Answering or closing
    // some of them moves the rest up, and the next page would skip as many.
    const offset = /^\d{1,6}$/.test(String(req.query.offset)) ? Number(req.query.offset) : (page - 1) * limit

    // ── Permission check ────────────────────────────────────────
    const allowedInstances = await getAllowedInstances(db, actingUserId, ownerId)

    if (instance_id && instance_id !== 'all') {
      if (allowedInstances && !allowedInstances.includes(instance_id)) {
        return res.status(403).json({ error: 'Access denied to this inbox' })
      }
    }

    // Record scope (#99): restricted members see conversations assigned to
    // them (or their team) plus unassigned ones. Branch scope (#98): members assigned to branches
    // see conversations of customers in those branches (contacts.branch_id;
    // the contact embed becomes an inner join only then).
    const [recScope, bScope] = await Promise.all([recordScopeFor(user), branchScope(db, ownerId, user)])

    // ── Build query ─────────────────────────────────────────────
    let query = db.from('conversation_assignments')
      .select(`
        *,
        contacts${bScope ? '!inner' : ''}(id, name, phone, tags, branch_id),
        assigned_user:assigned_to(id, name, email)
      `, { count: 'exact' })
      .eq('owner_id', ownerId)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .order('id')
      .range(offset, offset + limit - 1)

    if (instance_id && instance_id !== 'all') {
      query = query.eq('instance_id', instance_id)
    } else if (allowedInstances) {
      query = query.in('instance_id', allowedInstances)
    }

    // Restricted members also see the unassigned queue so they can pick it up.
    const recOr = scopeOrFilter(recScope, SCOPE_COLUMNS.conversation)
    if (recOr) query = query.or(`${recOr},assigned_to.is.null`)
    if (bScope) query = applyBranch(query, bScope, null, 'contacts.branch_id')
    if (status !== 'all') query = query.eq('status', status)
    // assigned_to: a user id, 'me' (the signed-in person) or 'none' (unassigned)
    if (assigned_to === 'none') query = query.is('assigned_to', null)
    else if (assigned_to === 'me') query = query.eq('assigned_to', actingUserId)
    else if (assigned_to && /^[0-9a-f-]{36}$/i.test(assigned_to)) query = query.eq('assigned_to', assigned_to)
    if (contactFilter) query = query.eq('contact_id', contactFilter)
    if (channelFilter) query = query.eq('channel', channelFilter)
    for (const f of aiFilters) query = query.eq(...AI_FILTERS[f])
    if (search.startsWith('#')) {
      // "#tag" → conversations carrying that tag
      const tag = search.slice(1).trim().replace(/[{}]/g, '')
      if (tag) query = query.contains('tags', [tag])
    } else if (search) {
      // An `or` on the embedded contacts table is not a valid top-level
      // filter; find the matching contacts first, then filter by contact_id.
      const { data: matches, error: searchErr } = await db.from('contacts')
        .select('id')
        .eq('user_id', ownerId)
        .or(`name.ilike.%${search}%,phone.ilike.%${phoneSearch(search) || search}%`)
        .limit(300) // keeps the contact_id=in.(…) URL short
      if (searchErr) {
        console.error('[inbox] search error:', searchErr.message)
        return res.status(500).json({ error: 'Failed to load conversations' })
      }
      const ids = (matches || []).map(c => c.id as string)
      // No match → a filter nothing satisfies, so the response shape stays the same.
      query = query.in('contact_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
    }

    const { data, error, count } = await query
    if (error && aiFilters.length && isMissingDbObject(error)) {
      // Before migration 420: the list without these filters (the page then checks the rows it has).
      warnMissingOnce('inbox_last_from() (migration 420)', error)
      delete req.query.ai
      return handler(req, res)
    }
    // The `ai` filters this list was made with (the others were not available).
    const applied = aiFilters.length ? { ai: aiFilters } : {}
    // Past the last row (others answered the rest meanwhile): the end of the list.
    if (error?.code === 'PGRST103') return res.status(200).json({ conversations: [], page, has_more: false, ...applied })
    if (error) {
      console.error('[inbox] list error:', error.message)
      return res.status(500).json({ error: 'Failed to load conversations' })
    }

    // ── Last message per conversation ──────────────────────────
    // One indexed `limit 1` query per conversation instead of loading every
    // message of every listed contact. Same rule as the thread and as
    // inbox_in_thread() in the database: the conversation's own channel, and on it
    // its number / account (null: a removed channel account, no number).
    const rows = data || []
    const lastMessages = await Promise.all(rows.map(async conv => {
      if (!conv.contact_id) return null
      let q = db.from('messages')
        .select('contact_id, instance_id, channel, channel_account_id, content, direction, created_at, type, media_url, source:meta->>source')
        .eq('user_id', ownerId).eq('contact_id', conv.contact_id).eq('channel', conv.channel || 'whatsapp')
      if (isExtraChannel(conv.channel)) q = conv.channel_account_id ? q.eq('channel_account_id', conv.channel_account_id) : q.is('channel_account_id', null)
      else if (conv.instance_id) q = q.eq('instance_id', conv.instance_id)
      else if (conv.former_instance_id) q = q.or(ofFormerNumber(conv.former_instance_id))
      const { data: m } = await q.order('created_at', { ascending: false }).limit(1)
      if (!m?.[0]) return null
      const { source, ...last } = m[0]
      return { ...last, meta: { source } }
    }))

    // Enrich with instance data (owner-scoped)
    const instanceIds = [...new Set(rows.map(c => c.instance_id).filter(Boolean))]
    const instanceMap: Record<string, unknown> = {}
    if (instanceIds.length > 0) {
      const { data: instances } = await db.from('whatsapp_instances')
        .select('id, phone_number, display_name, instance_type, type')
        .eq('user_id', ownerId)
        .in('id', instanceIds)
      for (const inst of instances || []) instanceMap[inst.id] = inst
    }

    // Unread since the conversation was last opened by any agent (migration
    // 047). Without it, `unread` is left out and the client shows none.
    const unreadRows = rows.length ? await unreadByConversation(db, ownerId, allowedInstances) : []
    const unreadMap = new Map((unreadRows || []).map(r => [r.conversation_id, r.unread]))

    // Channel conversations: the connected account and the customer's handle there.
    const channelInfo = await channelEnrichment(db, ownerId, rows)

    // Conversations of a deleted number keep their history; there is no number to reply from.
    const conversations = (await withFormerNumbers(db, ownerId, rows)).map((conv, i) => ({
      ...conv,
      ...(conv.channel_account_id ? channelInfo(conv) : {}),
      last_message:       lastMessages[i] || null,
      whatsapp_instances: conv.instance_id ? (instanceMap[conv.instance_id] || null) : null,
      ...(unreadRows ? { unread: unreadMap.get(conv.id) || 0 } : {}),
    }))

    return res.status(200).json({
      conversations, total: count, page,
      has_more: (count || 0) > offset + rows.length, ...applied,
    })
  }

  if (req.method === 'POST') {
    const { contact_id, assigned_to, status, priority, tags, notes, instance_id } = req.body || {}
    if (!contact_id || typeof contact_id !== 'string') return res.status(400).json({ error: 'contact_id required' })
    if (status && !STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' })
    if (priority && !PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Invalid priority' })
    if (tags !== undefined && (!Array.isArray(tags) || tags.some((t: unknown) => typeof t !== 'string'))) {
      return res.status(400).json({ error: 'tags must be an array of strings' })
    }

    if (!(await ownsContact(db, ownerId, contact_id))) return res.status(404).json({ error: 'Contact not found' })

    const allowed = await getAllowedInstances(db, actingUserId, ownerId)
    if (instance_id) {
      if (typeof instance_id !== 'string' || !(await canUseInstance(db, ownerId, instance_id, allowed))) {
        return res.status(403).json({ error: 'Access denied to this inbox' })
      }
    } else if (allowed) {
      // Restricted team members may only create conversations in their inboxes
      return res.status(400).json({ error: 'instance_id required' })
    }

    if (assigned_to && (typeof assigned_to !== 'string' || !(await isValidAssignee(db, ownerId, assigned_to)))) {
      return res.status(400).json({ error: 'Invalid assignee' })
    }

    // Only the fields that were sent: opening an existing conversation (e.g.
    // a deep link from a contact) must not reset its assignee, tags or notes.
    // A new row gets the table defaults (open, normal, no tags).
    const upsertData: Record<string, unknown> = {
      id: uuidv4(),
      owner_id: ownerId,
      contact_id,
      instance_id: instance_id || null,
      updated_at: new Date().toISOString(),
    }
    if (assigned_to !== undefined) upsertData.assigned_to = assigned_to || null
    if (status) upsertData.status = status
    if (priority) upsertData.priority = priority
    if (tags !== undefined) upsertData.tags = tags
    if (notes !== undefined) upsertData.notes = notes ? String(notes).slice(0, 5000) : null

    // Upsert with the correct conflict target based on whether instance_id is set
    // Select-then-update/insert (022's unique key includes instance_id, and
    // NULL instance_ids never conflict, so a plain upsert can't be used).
    const { data, error } = await saveConversationAssignment(db, upsertData as typeof upsertData & { owner_id: string; contact_id: string })

    if (error) {
      console.error('[inbox] upsert error:', error.message)
      return res.status(500).json({ error: 'Failed to save conversation' })
    }
    return res.status(201).json({ conversation: data })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
