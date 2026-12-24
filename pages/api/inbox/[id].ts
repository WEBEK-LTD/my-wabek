import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getAllowedInstances, isValidAssignee } from '@/lib/inbox-access'
import { isMissingDbObject } from '@/lib/db-compat'
import { maybeSendSurvey } from '@/lib/crm-support/surveys'
import { endHandoff } from '@/lib/ai-crm/pause'
import { outOfScope } from '@/lib/governance/scope'

const STATUSES = ['open', 'pending', 'resolved', 'spam']
const PRIORITIES = ['low', 'normal', 'high', 'urgent']
/** The changed conversation, with the person it is assigned to. */
const ROW = '*, assigned_user:assigned_to(id, name, email)'
const isTags = (v: unknown): v is string[] => Array.isArray(v) && v.every(t => typeof t === 'string')

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  const db = supabaseAdmin()
  const id = typeof req.query.id === 'string' ? req.query.id : ''
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return res.status(400).json({ error: 'Invalid conversation id', code: 'invalid_id' })
  const ownerId = user.userId

  if (req.method === 'PUT') {
    const { data: conv } = await db.from('conversation_assignments').select('id, instance_id')
      .eq('id', id).eq('owner_id', ownerId).maybeSingle()
    if (!conv || await outOfScope(user, 'conversation', id)) return res.status(404).json({ error: 'Conversation not found' })

    // Team members restricted to specific inboxes may only touch those
    const allowed = await getAllowedInstances(db, user.actualUserId || user.userId, ownerId)
    if (allowed && (!conv.instance_id || !allowed.includes(conv.instance_id))) {
      return res.status(403).json({ error: 'Access denied to this inbox' })
    }

    const { assigned_to, status, priority, tags, tags_was, notes, notes_was, append_note } = req.body || {}

    // Internal note added from the composer: appended server-side to the
    // current notes (a client copy may be stale and would drop other agents' notes).
    if (append_note !== undefined) {
      const entry = typeof append_note === 'string' ? append_note.trim().slice(0, 2000) : ''
      if (!entry) return res.status(400).json({ error: 'append_note must be a non-empty string' })
      const rpc = await db.rpc('inbox_append_note', { p_id: id, p_owner: ownerId, p_entry: entry })
      if (!rpc.error) {
        const row = Array.isArray(rpc.data) ? rpc.data[0] : rpc.data
        if (row) {
          const { data: full } = await db.from('conversation_assignments').select(ROW).eq('id', id).eq('owner_id', ownerId).maybeSingle()
          return res.status(200).json({ conversation: full || row })
        }
      } else if (!isMissingDbObject(rpc.error)) {
        console.error('[inbox] append note error:', rpc.error.message)
        return res.status(500).json({ error: 'Failed to update conversation' })
      }
      // Before migration 047: read-then-write.
      const { data: cur } = await db.from('conversation_assignments').select('notes').eq('id', id).eq('owner_id', ownerId).maybeSingle()
      const next = (((cur?.notes as string | null) ? `${cur!.notes}\n` : '') + entry).slice(-20000)
      const { data, error } = await db.from('conversation_assignments')
        .update({ notes: next, updated_at: new Date().toISOString() }).eq('id', id).eq('owner_id', ownerId).select(ROW).single()
      if (error) {
        console.error('[inbox] append note error:', error.message)
        return res.status(500).json({ error: 'Failed to update conversation' })
      }
      return res.status(200).json({ conversation: data })
    }

    const update: Record<string, unknown> = { updated_at: new Date().toISOString() }

    if (assigned_to !== undefined) {
      if (assigned_to !== null && assigned_to !== '') {
        if (typeof assigned_to !== 'string' || !(await isValidAssignee(db, ownerId, assigned_to))) {
          return res.status(400).json({ error: 'Invalid assignee' })
        }
        update.assigned_to = assigned_to
      } else {
        update.assigned_to = null
      }
    }
    if (status) {
      if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' })
      update.status = status
    }
    if (priority) {
      if (!PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Invalid priority' })
      update.priority = priority
    }
    if (tags && !isTags(tags)) return res.status(400).json({ error: 'tags must be an array of strings' })
    if (tags) update.tags = tags.slice(0, 50)
    if (notes !== undefined) update.notes = notes === null ? null : String(notes).slice(0, 20000)
    if (status) update.resolved_at = status === 'resolved' ? new Date().toISOString() : null

    // `notes_was` / `tags_was`: what the person had before the change. Somebody else may have
    // changed them since: other people's tags stay, and other notes are never overwritten unseen.
    const checked = (notes !== undefined && notes_was !== undefined) || (tags && isTags(tags_was))
    let data: any = null, error: { message: string } | null = null // eslint-disable-line @typescript-eslint/no-explicit-any
    for (let tries = 0; tries < 5 && !data && !error; tries++) {
      let q = db.from('conversation_assignments').update(update).eq('id', id).eq('owner_id', ownerId)
      if (checked) {
        const { data: cur, error: readErr } = await db.from('conversation_assignments').select('notes, tags, updated_at').eq('id', id).eq('owner_id', ownerId).maybeSingle()
        if (readErr) { error = readErr; break }
        if (!cur) return res.status(404).json({ error: 'Conversation not found' })
        if (notes !== undefined && notes_was !== undefined && (cur.notes || '') !== String(notes_was || '')) {
          return res.status(409).json({ error: 'The notes were changed by someone else meanwhile', code: 'notes_changed', notes: cur.notes || '' })
        }
        if (tags && isTags(tags_was)) {
          const now: string[] = cur.tags || []
          update.tags = [...now.filter(t => tags.includes(t) || !tags_was.includes(t)), ...tags.filter((t: string) => !now.includes(t) && !tags_was.includes(t))].slice(0, 50)
        }
        q = cur.updated_at ? q.eq('updated_at', cur.updated_at) : q.is('updated_at', null)
      }
      const r = await q.select(ROW).maybeSingle()
      data = r.data; error = r.error
      if (!checked && !data && !error) return res.status(404).json({ error: 'Conversation not found' })
    }
    if (!data && !error) error = { message: 'changed again and again while saving' }
    if (error || !data) {
      console.error('[inbox] update error:', error?.message)
      return res.status(500).json({ error: 'Failed to update conversation' })
    }
    if (status === 'resolved' && data?.contact_id) await endHandoff(db, ownerId, data).catch(e => console.error('[inbox] AI resume error:', e?.message))
    // CRM: CSAT / NPS survey after a closed conversation (when the account turned it on).
    // (WhatsApp conversations only: a closed Instagram / Telegram / SMS / email thread gets no WhatsApp message.)
    const onWhatsApp = !data?.channel || data.channel === 'whatsapp'
    if (status === 'resolved' && data?.contact_id && onWhatsApp) {
      await maybeSendSurvey({ ownerId, trigger: 'conversation', conversationId: id as string, contactId: data.contact_id, instanceId: data.instance_id, agentId: data.assigned_to || user.actualUserId || ownerId })
    }
    // CRM growth: optional review request after a closed conversation (lib/growth).
    if (status === 'resolved' && data?.contact_id && onWhatsApp) await (await import('@/lib/growth/inbound')).onConversationClosed({ userId: ownerId, contactId: data.contact_id })
    return res.status(200).json({ conversation: data })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
