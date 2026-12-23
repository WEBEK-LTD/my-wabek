// Every minute (netlify/functions/crm-reminders.mts → POST /api/crm/reminders/run):
//  1. due task reminders → bell + push + email to the assignee (claimed
//     atomically, so overlapping runs send each reminder once);
//  2. lead scores of contacts that wrote in recently (Pro plans), plus a few
//     stale scores (recent-activity points expire), within the time budget.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { sendTaskReminder, type ReminderTask } from './notify'
import { crmPlanFor } from './server'
import { loadScoreRules, rescoreContact } from './score'

export async function runCrmJobs(opts: { budgetMs: number }): Promise<Record<string, number>> {
  const db = supabaseAdmin()
  const until = Date.now() + opts.budgetMs
  const out = { reminders: 0, reminder_errors: 0, scored: 0 }

  // ── 1. Reminders ──
  const nowIso = new Date().toISOString()
  const { data: due, error } = await db.from('crm_tasks')
    .select('id, user_id, title, description, due_at, remind_at, assignee_id, created_by, contact_id')
    .eq('status', 'open').is('reminder_sent_at', null).not('remind_at', 'is', null).lte('remind_at', nowIso)
    .order('remind_at', { ascending: true }).limit(50)
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('crm_tasks (migration 110)', error); return out }
    throw error
  }
  const planOk = new Map<string, boolean>()
  const allowed = async (ownerId: string, key: 'allow_crm_customers' | 'allow_lead_scoring') => {
    const k = `${ownerId}:${key}`
    if (!planOk.has(k)) {
      try { planOk.set(k, (await crmPlanFor(ownerId))[key]) } catch { planOk.set(k, false) }
    }
    return planOk.get(k)!
  }
  for (const t of (due || []) as Array<ReminderTask & { remind_at: string }>) {
    if (Date.now() > until) break
    // Claim: only one run sends it.
    const { data: claimed } = await db.from('crm_tasks').update({ reminder_sent_at: new Date().toISOString() })
      .eq('id', t.id).is('reminder_sent_at', null).eq('remind_at', t.remind_at).select('id')
    if (!claimed?.length) continue
    if (!(await allowed(t.user_id, 'allow_crm_customers'))) continue // plan downgraded: no reminder
    const r = await sendTaskReminder(t)
    if (r.bell) out.reminders++
    else out.reminder_errors++
  }

  // ── 2. Lead scores ──
  if (Date.now() > until - 1500) return out
  const since = new Date(Date.now() - 3 * 60_000).toISOString()
  const { data: recent } = await db.from('messages').select('user_id, contact_id')
    .eq('direction', 'inbound').gte('created_at', since).not('contact_id', 'is', null).limit(300)
  const targets = new Map<string, string>() // contact → owner
  for (const m of recent || []) if (m.contact_id && !targets.has(m.contact_id)) targets.set(m.contact_id as string, m.user_id as string)
  // Without a date: the score rules were changed since (pages/api/crm/customers/settings.ts). They come first.
  const { data: stale } = await db.from('contacts').select('id, user_id')
    .or(`lead_score_updated_at.is.null,lead_score_updated_at.lt.${new Date(Date.now() - 7 * 86400_000).toISOString()}`).gt('lead_score', 0)
    .order('lead_score_updated_at', { ascending: true, nullsFirst: true }).limit(20)
  for (const c of stale || []) if (!targets.has(c.id)) targets.set(c.id as string, c.user_id as string)
  // Skipped or failed: back of the queue, or these contacts would come up in every run.
  const staleIds = new Set((stale || []).map(c => c.id as string))
  const later = async (id: string) => { if (staleIds.has(id)) await db.from('contacts').update({ lead_score_updated_at: new Date().toISOString() }).eq('id', id) }

  const rulesBy = new Map<string, Awaited<ReturnType<typeof loadScoreRules>>>()
  for (const [contactId, ownerId] of Array.from(targets)) {
    if (Date.now() > until) break
    if (!(await allowed(ownerId, 'allow_lead_scoring'))) { await later(contactId); continue }
    try {
      if (!rulesBy.has(ownerId)) rulesBy.set(ownerId, await loadScoreRules(db, ownerId))
      const { data: c } = await db.from('contacts').select('id, phone, email, lifecycle_stage, opted_out, is_blocked').eq('id', contactId).eq('user_id', ownerId).maybeSingle()
      if (!c) continue
      await rescoreContact(db, ownerId, c as never, rulesBy.get(ownerId))
      out.scored++
    } catch (e) {
      if (isMissingDbObject(e)) { warnMissingOnce('contacts.lead_score (migration 110)', e); break }
      console.error('[crm] score job failed:', (e as Error).message)
      await later(contactId)
    }
  }
  return out
}
