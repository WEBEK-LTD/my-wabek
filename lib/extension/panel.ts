// Chrome extension — what the side panel shows for the open WhatsApp chat.
// Reuses lib/crm (deals, pipelines, lifecycle, score) and reads the other
// areas' tables directly, each limited to this account and this contact and
// to the sections the person may view.
import { phoneForms } from '@/lib/portal/core'
import { contactDeals } from '@/lib/crm/contact-deals'
import { listPipelines } from '@/lib/crm/deals'
import { getCrmLimits } from '@/lib/crm/plan'
import { getMessageTemplates } from '@/lib/whatsapp'
import { SCOPE_COLUMNS, applyAccess, applyScope, recordVisible } from '@/lib/governance/scope'
import type { ExtCtx } from './server'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

async function safe<T>(fn: () => Promise<T>, empty: T): Promise<T> {
  try { return await fn() } catch (e) {
    console.error('[extension] panel section failed:', (e as Error)?.message)
    return empty
  }
}

const list = (r: { data: unknown; error: unknown }): Row[] => {
  if (r.error) throw r.error
  return (r.data as Row[] | null) || []
}

export async function findContactByPhone(ctx: ExtCtx, phone: string): Promise<Row | null> {
  const rows = list(await ctx.db.from('contacts')
    .select('id, name, phone, email, tags, lifecycle_stage, lead_score, opted_out, is_blocked, owner_id, source, created_at, last_message_at')
    .eq('user_id', ctx.ownerId).in('phone', phoneForms(phone)).limit(1))
  return rows[0] || null
}

export interface PanelData {
  contact: Row | null
  phone: string
  can: { crm_view: boolean; crm_edit: boolean; contacts_edit: boolean; commerce: boolean; support: boolean; appointments: boolean }
  crm_enabled: boolean
  deals: Awaited<ReturnType<typeof contactDeals>>
  pipelines: { id: string; name: string; currency: string | null; stages: { id: string; name: string; color: string | null }[] }[]
  tasks: Row[]
  notes: Row[]
  orders: { count: number; recent: Row[] } | null
  tickets: { open: number; recent: Row[] } | null
  appointments: { upcoming: Row[] } | null
}

export async function panelFor(ctx: ExtCtx, phone: string): Promise<PanelData> {
  const crmEnabled = await getCrmLimits(ctx.ownerId).then(l => l.allowCrm).catch(() => false)
  const can = {
    crm_view: ctx.can('crm', 'view'), crm_edit: ctx.can('crm', 'edit'), contacts_edit: ctx.can('contacts', 'edit'),
    commerce: ctx.can('commerce', 'view'), support: ctx.can('support', 'view'), appointments: ctx.can('appointments', 'view'),
  }
  const found = ctx.can('contacts', 'view') || can.crm_view ? await findContactByPhone(ctx, phone) : null
  const contact = found && await recordVisible(ctx.access, 'contact', found.id) ? found : null
  const base: PanelData = { contact, phone, can, crm_enabled: crmEnabled, deals: [], pipelines: [], tasks: [], notes: [], orders: null, tickets: null, appointments: null }
  if (!contact) return base
  const cid = String(contact.id)
  const crm = can.crm_view && base.crm_enabled
  const [deals, pipelines, tasks, notes, orders, tickets, appointments] = await Promise.all([
    crm ? safe(() => contactDeals(ctx.db, ctx.ownerId, cid, ctx.access), []) : [],
    crm ? safe(async () => (await listPipelines(ctx.ownerId)).map(p => ({
      id: p.id, name: p.name, currency: p.currency || null,
      stages: (p.stages || []).map(s => ({ id: s.id, name: s.name, color: s.color || null })),
    })), []) : [],
    crm ? safe(async () => list(await applyAccess(ctx.db.from('crm_tasks').select('id, title, status, priority, due_at, assignee_id, created_at')
      .eq('user_id', ctx.ownerId).eq('contact_id', cid).eq('status', 'open'), ctx.access, 'task').order('due_at', { ascending: true, nullsFirst: false }).limit(20)), []) : [],
    crm ? safe(async () => list(await ctx.db.from('crm_notes').select('id, body, pinned, author_id, created_at')
      .eq('user_id', ctx.ownerId).eq('contact_id', cid).order('created_at', { ascending: false }).limit(10)), []) : [],
    can.commerce ? safe(async () => {
      const r = await applyAccess(ctx.db.from('commerce_orders').select('id, number, status, payment_status, total, currency, created_at', { count: 'exact' })
        .eq('user_id', ctx.ownerId).eq('contact_id', cid), ctx.access, 'order').order('created_at', { ascending: false }).limit(5)
      return { count: r.count || 0, recent: list(r) }
    }, null) : null,
    can.support ? safe(async () => {
      const r = list(await applyScope(ctx.db.from('helpdesk_tickets').select('id, number, subject, status, priority, created_at')
        .eq('user_id', ctx.ownerId).eq('contact_id', cid), ctx.access.scope, SCOPE_COLUMNS.ticket).order('created_at', { ascending: false }).limit(10))
      return { open: r.filter(t => !['resolved', 'closed'].includes(t.status)).length, recent: r.slice(0, 5) }
    }, null) : null,
    can.appointments ? safe(async () => ({
      upcoming: list(await applyAccess(ctx.db.from('appointments').select('id, status, starts_at, ends_at, service_id')
        .eq('user_id', ctx.ownerId).eq('contact_id', cid).gte('starts_at', new Date().toISOString())
        .in('status', ['pending', 'confirmed', 'pending_payment']), ctx.access, 'appointment').order('starts_at', { ascending: true }).limit(5)),
    }), null) : null,
  ])
  return { ...base, deals, pipelines, tasks, notes, orders, tickets, appointments }
}

// ── Quick replies + approved template texts ──────────────────────────────────

export interface ReplyItem { id: string; kind: 'quick_reply' | 'template'; title: string; text: string; shortcut?: string | null; language?: string | null }

export async function repliesFor(ctx: ExtCtx): Promise<ReplyItem[]> {
  const quick = await safe(async (): Promise<ReplyItem[]> => list(await ctx.db.from('quick_replies').select('id, title, message, shortcut')
    .eq('user_id', ctx.ownerId).order('use_count', { ascending: false }).limit(200))
    .filter(q => q.message).map(q => ({ id: String(q.id), kind: 'quick_reply' as const, title: String(q.title || q.shortcut || ''), text: String(q.message), shortcut: q.shortcut || null })), [] as ReplyItem[])
  // Approved Meta template bodies of the account's Cloud API numbers, inserted as text
  // the person edits and sends themselves ({{1}} placeholders left for them to fill).
  const templates = await safe(async (): Promise<ReplyItem[]> => {
    const nums = list(await ctx.db.from('whatsapp_instances').select('id, waba_id, access_token, instance_type, type')
      .eq('user_id', ctx.ownerId).eq('status', 'connected').limit(5))
      .filter(i => (i.instance_type || i.type) === 'cloud_api' && i.waba_id && i.access_token)
    const out: ReplyItem[] = []
    const seen = new Set<string>()
    for (const n of nums.slice(0, 2)) {
      const r = await getMessageTemplates(n.waba_id, n.access_token)
      for (const t of (r?.data || []) as Row[]) {
        if (t.status !== 'APPROVED') continue
        const body = ((t.components || []) as Row[]).find(c => c.type === 'BODY')?.text
        const key = `${t.name}:${t.language}`
        if (!body || seen.has(key)) continue
        seen.add(key)
        out.push({ id: key, kind: 'template', title: String(t.name), text: String(body), language: t.language || null })
      }
    }
    return out.slice(0, 100)
  }, [] as ReplyItem[])
  return [...quick, ...templates]
}
