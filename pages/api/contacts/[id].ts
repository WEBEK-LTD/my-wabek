import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess, memberCan } from '@/lib/auth'
import { getAllowedInstances } from '@/lib/inbox-access'
import { onSubscriptionChanged } from '@/lib/opt-out'
import { readOnlyGuard } from '@/lib/platform-growth/trial/server'
import { z } from 'zod'
import { auditChange, deleteFailed, governDelete } from '@/lib/governance/audit'
import { cleanEmail, contactFieldError } from '@/lib/contact-input'
import { chunks } from '@/lib/contacts-query'
import { messageFilter, recordAccess, recordVisible, rowInAccess } from '@/lib/governance/scope'

const updateSchema = z.object({
  name: z.string().max(200).nullable().optional(),
  email: z.preprocess(v => (typeof v === 'string' ? cleanEmail(v) : v), z.string().email().max(254).nullable().optional().or(z.literal(''))),
  tags: z.array(z.string().max(100)).max(100).optional(),
  variables: z.record(z.string().max(1000)).optional(),
  is_blocked: z.boolean().optional(),
  opted_out: z.boolean().optional(),
})

interface Received { id: string; count: number; last: string; status: string; name: string | null; template_name: string | null; campaign_status: string | null; deleted: boolean }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'contacts')
  if (!user) return
  const db = supabaseAdmin()
  const id = typeof req.query.id === 'string' ? req.query.id : ''

  const { data: contact } = await db
    .from('contacts').select('*').eq('id', id).eq('user_id', user.userId).maybeSingle()
  const access = await recordAccess(user)
  if (!contact || !(await recordVisible(access, 'contact', id))) return res.status(404).json({ error: 'Contact not found' })

  if (req.method === 'GET') {
    // Message content is inbox data: a member with Contacts but without Inbox
    // access gets the contact and the counts, not the conversation; a member
    // limited to some numbers only the messages on those numbers.
    const canInbox = memberCan(user, 'inbox', 'GET')
    const canCampaigns = memberCan(user, 'campaigns', 'GET')
    const allowed = await getAllowedInstances(db, user.actualUserId || user.userId, user.userId)
    // Conversations somebody else has stay out, as in the inbox.
    const threads = await messageFilter(access, id) || (<Q>(q: Q) => q)
    const own = () => threads(db.from('messages').select('id', { count: 'exact', head: true }).eq('contact_id', id).eq('user_id', user.userId))
    const list = threads(db.from('messages').select('*').eq('contact_id', id).eq('user_id', user.userId)).order('created_at', { ascending: false }).limit(50)

    const [msgs, total, outbound, latest, campRows] = await Promise.all([
      canInbox
        ? allowed ? list.in('instance_id', allowed) : list
        : Promise.resolve({ data: [] as Record<string, unknown>[], error: null }),
      own(),
      own().eq('direction', 'outbound'),
      // Newest message: last activity + the number this contact last talked to.
      threads(db.from('messages').select('created_at, instance_id').eq('contact_id', id).eq('user_id', user.userId))
        .order('created_at', { ascending: false }).limit(1),
      canInbox || canCampaigns
        ? threads(db.from('messages').select('campaign_id, created_at, status').eq('contact_id', id).eq('user_id', user.userId))
          .not('campaign_id', 'is', null).order('created_at', { ascending: false }).limit(2000)
        : Promise.resolve({ data: null, error: null }),
    ])

    // Campaigns this contact received (newest first), counted over all their messages.
    let receivedCampaigns: Received[] | undefined
    if (campRows.data) {
      const byId = new Map<string, Received>()
      for (const m of campRows.data as { campaign_id: string; created_at: string; status: string }[]) {
        const cur = byId.get(m.campaign_id)
        if (!cur) byId.set(m.campaign_id, { id: m.campaign_id, count: 1, last: m.created_at, status: m.status, name: null, template_name: null, campaign_status: null, deleted: true })
        else cur.count++
      }
      for (const part of chunks(Array.from(byId.keys()), 200)) {
        const { data: found, error } = await db.from('campaigns').select('id, name, status, template_name').eq('user_id', user.userId).in('id', part)
        if (error) { console.error('[contacts] campaigns of a contact:', error.message); return res.status(500).json({ error: 'Failed to load contact' }) }
        for (const c of found || []) Object.assign(byId.get(c.id)!, { name: c.name, template_name: c.template_name || null, campaign_status: c.status, deleted: false })
      }
      receivedCampaigns = Array.from(byId.values())
    }

    // Pinned notes belong to the CRM section.
    const pinned = memberCan(user, 'crm', 'GET')
      ? await db.from('crm_notes').select('*').eq('user_id', user.userId).eq('contact_id', id).eq('pinned', true).order('created_at', { ascending: false }).limit(50)
      : null

    const totalCount = total.count ?? 0
    const outboundCount = outbound.count ?? 0
    const newest = (latest.data?.[0] || null) as { created_at?: string; instance_id?: string | null } | null
    let lastInstanceId: string | null = newest?.instance_id || null
    if (!lastInstanceId || (allowed && !allowed.includes(lastInstanceId))) {
      const withInstance = threads(db.from('messages').select('instance_id').eq('contact_id', id).eq('user_id', user.userId)).order('created_at', { ascending: false }).limit(1)
      const { data: lastWithInstance } = await (allowed ? withInstance.in('instance_id', allowed) : withInstance.not('instance_id', 'is', null))
      lastInstanceId = (lastWithInstance?.[0]?.instance_id as string | undefined) || null
    }

    return res.status(200).json({
      contact,
      messages: msgs.data || [],
      messages_hidden: !canInbox,
      stats: {
        total: totalCount,
        outbound: outboundCount,
        inbound: Math.max(0, totalCount - outboundCount),
        last_activity: newest?.created_at || null,
      },
      received_campaigns: receivedCampaigns,
      last_instance_id: lastInstanceId,
      pinned_notes: pinned?.data || [],
      campaigns_open: canCampaigns,
    })
  }

  if (req.method === 'PUT') {
    if (await readOnlyGuard(res, user.userId, 'contacts', id, { body: req.body, allowKeys: ['opted_out', 'is_blocked'] })) return // platform growth: over the Free limit after a trial
    const parsed = updateSchema.safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json(contactFieldError(parsed.error.errors))
    const { data, error } = await db.from('contacts').update({ ...parsed.data, updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', user.userId).select().single()
    if (error) {
      console.error('[contacts] update error:', error.message)
      return res.status(500).json({ error: 'Failed to update contact' })
    }
    await auditChange(req, user, 'contact', id, contact, data)
    // opted_out toggled → opt_out / opt_in webhook (+ opt_in automations)
    if (parsed.data.opted_out !== undefined && (contact.opted_out === true) !== parsed.data.opted_out) {
      await onSubscriptionChanged({ userId: user.userId, phone: contact.phone, contactId: contact.id, optedOut: parsed.data.opted_out, source: 'dashboard' })
    }
    return res.status(200).json({ contact: data })
  }

  if (req.method === 'DELETE') {
    // Handling a customer's conversation is not enough to delete them: they must be in the person's own list.
    if (!rowInAccess(access, 'contact', contact)) return res.status(404).json({ error: 'Contact not found' })
    if (!(await governDelete(req, user, 'contact', id, contact))) return deleteFailed(res) // recycle bin + audit (governance)
    const { error } = await db.from('contacts').delete().eq('id', id).eq('user_id', user.userId)
    if (error) {
      console.error('[contacts] delete error:', error.message)
      return res.status(500).json({ error: 'Failed to delete contact' })
    }
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
