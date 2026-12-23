import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAutomation, autoDbError, check, accountPeople } from '@/lib/crm-automation/server'
import { applyAccess, innerContact, recordAccess } from '@/lib/governance/scope'

/**
 * GET /api/crm/automation/noreply — conversations still waiting for our reply
 * (crm_noreply_watch), oldest wait first, up to 100. Read-only; for the mobile app's
 * "no-reply alerts" list. crm_automation section + allow_noreply_alerts.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireAutomation(req, res, { feature: 'allow_noreply_alerts' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const access = await recordAccess(ctx.user)
    const cols = 'conversation_id, contact_id, waiting_since, alert_due_at, alerted_at, alerted_to, escalate_due_at, escalated_at, escalated_to'
    const rows = (check(await applyAccess(db.from('crm_noreply_watch')
      .select(access.limited ? innerContact(`${cols}, conversation:conversation_assignments!inner(assigned_to)`, access) : cols)
      .eq('user_id', ownerId), access, 'conversation', 'contacts', 'conversation').order('waiting_since', { ascending: true }).limit(100)) || []) as unknown as Record<string, unknown>[]
    const contactIds = Array.from(new Set(rows.map(r => r.contact_id).filter(Boolean))) as string[]
    const [contacts, people] = await Promise.all([
      contactIds.length ? db.from('contacts').select('id, name, phone').eq('user_id', ownerId).in('id', contactIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
      accountPeople(db, ownerId),
    ])
    const c = new Map((contacts.data || []).map(x => [x.id as string, { name: (x.name as string) || null, phone: (x.phone as string) || null }]))
    const p = new Map(people.map(x => [x.id, x.name]))
    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({
      items: rows.map(r => ({
        ...r,
        contact: r.contact_id ? c.get(r.contact_id as string) ?? null : null,
        alerted_to_name: r.alerted_to ? p.get(r.alerted_to as string) ?? null : null,
        escalated_to_name: r.escalated_to ? p.get(r.escalated_to as string) ?? null : null,
      })),
    })
  } catch (e) {
    return autoDbError(res, e, 'noreply')
  }
}
