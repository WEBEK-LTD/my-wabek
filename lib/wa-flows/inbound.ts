// nfm_reply (a customer submitted a Flow) — called from the WhatsApp webhook
// (pages/api/whatsapp/webhook.ts) right after the scheduling-reply hook. Only
// answers to a flow WE sent (flow_token in wa_flow_sends, same account as the
// receiving number) are handled; anything else returns false and the message
// continues down the normal chain.
//
//   booking → bookAppointment (lib/appointments/server.ts, source 'whatsapp':
//             the same rules as the booking page; its own WhatsApp
//             confirmation). A time taken in between → the next free times.
//   quote   → createDeal (lib/crm/deals.ts, source 'whatsapp_flow') in the
//             chosen pipeline / stage + a CRM note with the answers, and a
//             thank-you message.
// Contact name / email / mapped CRM custom fields are filled in either way.
import { supabaseAdmin } from '@/lib/supabase'
import { normalizeFieldValue } from '@/lib/crm/core'
import { availableSlots, bookAppointment, loadServices, loadStaff, planAccess, ensureSettings } from '@/lib/appointments/server'
import { fmtTime, fmtWhen, sendCustomerText, type Instance } from '@/lib/appointments/messaging'
import { mapAnswers, parseFlowResponse, quoteDealTitle, quoteSummary, type MappedAnswers } from './mapping'
import { flowText } from './texts'
import { loadCustomDefs, type FlowRow } from './server'
import { sanitizeQuoteSettings, type BuiltMap } from './types'

type DB = ReturnType<typeof supabaseAdmin>

export interface FlowReplyInput {
  instance: Record<string, any>
  from: string
  flowReply: { responseJson: string; body?: string; name?: string; contextId?: string }
  contactId: string | null
  contactName?: string
}

/** true = this message was a flow answer and has been handled (or was a repeat of one). */
export async function handleFlowReply(p: FlowReplyInput): Promise<boolean> {
  const parsed = parseFlowResponse(p.flowReply?.responseJson)
  if (!parsed) return false
  const db = supabaseAdmin()
  const ownerId = String(p.instance?.user_id || '')
  if (!ownerId) return false

  let q = db.from('wa_flow_sends').select('*').eq('user_id', ownerId).limit(1)
  if (parsed.flowToken) q = q.eq('flow_token', parsed.flowToken)
  else if (p.flowReply.contextId) q = q.eq('wa_message_id', p.flowReply.contextId)
  else return false
  const { data: rows, error } = await q
  if (error) { console.error('[wa-flows] send lookup failed:', error.message); return false }
  const send = rows?.[0] as Record<string, any> | undefined
  if (!send) return false
  if (send.user_id !== ownerId) return false

  // Claim it once (Meta redelivery / double submit): only the first one is processed.
  const { data: claimed } = await db.from('wa_flow_sends')
    .update({ status: 'responded', responded_at: new Date().toISOString(), response: parsed.values })
    .eq('id', send.id).neq('status', 'responded').select('id')
  if (!claimed?.length) return true
  const again = !!send.responded_at // the customer is choosing another time

  const { data: flowRow } = await db.from('wa_flows').select('*').eq('id', send.flow_id).eq('user_id', ownerId).maybeSingle()
  const flow = flowRow as FlowRow | null
  if (!flow) return true
  const built = flow.settings?._built as BuiltMap | undefined
  if (!built?.fields) {
    await db.from('wa_flow_sends').update({ result: { error: 'no_build_map' } }).eq('id', send.id)
    return true
  }
  const answers = mapAnswers(built, parsed.values)
  const phone = String(p.from || send.phone).replace(/[^0-9]/g, '')
  const instance = p.instance as Instance
  let contactId: string | null = p.contactId || send.contact_id || null

  let result: Record<string, unknown> = {}
  try {
    contactId = await updateContact(db, ownerId, contactId, answers)
    if (flow.kind === 'booking') result = await bookFromAnswers(db, flow, answers, phone, instance)
    else result = await quoteFromAnswers(db, flow, answers, phone, contactId, instance)
  } catch (e) {
    console.error('[wa-flows] handling the answer failed:', (e as Error)?.message)
    result = { error: 'failed' }
  }

  // Readable answers for the dashboard / API (the raw payload stays under `raw`).
  const readable: Record<string, unknown> = {
    ...(answers.name ? { name: answers.name } : {}), ...(answers.email ? { email: answers.email } : {}),
    ...(answers.booking ? { starts_at: answers.booking.startsAt } : {}),
    ...(answers.quote?.productTitle ? { product: answers.quote.productTitle } : {}),
    ...(answers.quote?.quantity != null ? { quantity: answers.quote.quantity } : {}),
    ...(answers.quote?.budget != null ? { budget: answers.quote.budget } : {}),
    ...(answers.quote?.deadline ? { deadline: answers.quote.deadline } : {}),
    ...(answers.notes ? { notes: answers.notes } : {}),
    ...(Object.keys(answers.custom).length ? { custom: answers.custom } : {}),
    raw: parsed.values,
  }
  await db.from('wa_flow_sends').update({
    result, response: readable, ...(contactId && !send.contact_id ? { contact_id: contactId } : {}),
    // We asked the customer to tap the same button again: it must open, and the next answer counts.
    ...(result.alternatives ? { status: 'sent' } : {}),
  }).eq('id', send.id)
  if (again) return true
  const { data: cur } = await db.from('wa_flows').select('responses_count').eq('id', flow.id).maybeSingle()
  await db.from('wa_flows').update({ responses_count: ((cur as { responses_count?: number } | null)?.responses_count || 0) + 1 }).eq('id', flow.id)
  return true
}

async function updateContact(db: DB, ownerId: string, contactId: string | null, a: MappedAnswers): Promise<string | null> {
  if (!contactId) return null
  const { data } = await db.from('contacts').select('id, name, email, variables').eq('user_id', ownerId).eq('id', contactId).maybeSingle()
  const c = data as { id: string; name: string | null; email: string | null; variables: Record<string, unknown> | null } | null
  if (!c) return null
  const patch: Record<string, unknown> = {}
  if (a.name && !c.name) patch.name = a.name
  if (a.email && !c.email) patch.email = a.email
  if (Object.keys(a.custom).length) {
    const defs = await loadCustomDefs(db, ownerId)
    const vars: Record<string, unknown> = { ...(c.variables && typeof c.variables === 'object' ? c.variables : {}) }
    let changed = false
    for (const [key, raw] of Object.entries(a.custom)) {
      const def = defs.find(d => d.key === key)
      if (!def) continue
      const n = normalizeFieldValue({ type: def.type as 'text', options: def.options }, raw)
      if (n.ok && n.value !== null) { vars[key] = n.value; changed = true }
    }
    if (changed) patch.variables = vars
  }
  if (Object.keys(patch).length) await db.from('contacts').update(patch).eq('id', c.id).eq('user_id', ownerId)
  return c.id
}

async function bookFromAnswers(db: DB, flow: FlowRow, a: MappedAnswers, phone: string, instance: Instance): Promise<Record<string, unknown>> {
  const lang = flow.language
  const access = await planAccess(flow.user_id).catch(() => null)
  if (!access?.appointments || !a.booking) {
    await sendCustomerText({ db, userId: flow.user_id, instance, phone, text: flowText(lang, 'r_booking_failed') })
    return { error: !a.booking ? 'invalid_answer' : 'plan_feature' }
  }
  const settings = await ensureSettings(db, flow.user_id)
  const r = await bookAppointment(db, flow.user_id, settings, access, {
    serviceId: a.booking.serviceId, staffId: a.booking.staffId, startsAt: a.booking.startsAt,
    name: a.name, phone, email: a.email, notes: a.notes, source: 'whatsapp', instance, notify: true,
  })
  if (r.ok) return { appointment_id: r.appointment.id, status: r.appointment.status }

  // The time went in the meantime (or is now too soon): offer the next free times.
  if (r.code === 'slot_taken' || r.code === 'too_soon' || r.code === 'outside_hours' || r.code === 'invalid_time') {
    const tz = settings.timezone
    const services = await loadServices(db, flow.user_id, { activeOnly: true })
    const service = services.find(s => s.id === a.booking!.serviceId)
    let list: string[] = []
    if (service) {
      const staff = await loadStaff(db, flow.user_id, { activeOnly: true })
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(a.booking.startsAt))
      const [day] = await availableSlots(db, flow.user_id, settings, { service, staff, fromDate: date, days: 1 })
      list = (day?.slots || []).slice(0, 6).map(x => fmtTime(Date.parse(x.start), tz, lang))
    }
    const head = flowText(lang, 'r_slot_taken', { time: fmtWhen(a.booking.startsAt, tz, lang) })
    const tail = list.length ? flowText(lang, 'r_alternatives', { list: list.join(', ') }) : flowText(lang, 'r_no_alternatives')
    await sendCustomerText({ db, userId: flow.user_id, instance, phone, text: `${head} ${tail}` })
    return { error: r.code, alternatives: list }
  }
  await sendCustomerText({ db, userId: flow.user_id, instance, phone, text: flowText(lang, 'r_booking_failed') })
  return { error: r.code }
}

async function quoteFromAnswers(db: DB, flow: FlowRow, a: MappedAnswers, phone: string, contactId: string | null, instance: Instance): Promise<Record<string, unknown>> {
  const lang = flow.language
  const s = sanitizeQuoteSettings(flow.settings)
  const defs = await loadCustomDefs(db, flow.user_id)
  const labels = Object.fromEntries(defs.map(d => [d.key, d.label]))
  const summary = quoteSummary(a, lang, s.currency, labels)
  const title = quoteDealTitle(a, flow.name) || phone
  const out: Record<string, unknown> = {}
  try {
    const { createDeal, assertCrmEnabled } = await import('@/lib/crm/deals')
    await assertCrmEnabled(flow.user_id)
    const deal = await createDeal(flow.user_id, null, {
      title, value: a.quote?.budget && a.quote.budget > 0 ? a.quote.budget : 0, currency: s.currency,
      ...(s.pipeline_id ? { pipeline_id: s.pipeline_id } : {}), ...(s.stage_id ? { stage_id: s.stage_id } : {}),
      ...(contactId ? { contact_id: contactId } : {}),
      ...(a.quote?.deadline ? { expected_close_date: a.quote.deadline } : {}),
      notes: summary || null,
    }, { source: 'whatsapp_flow' })
    out.deal_id = deal.id
  } catch (e) {
    console.error('[wa-flows] quote deal failed:', (e as { code?: string; message?: string })?.code || (e as Error)?.message)
    out.error = (e as { code?: string })?.code || 'deal_failed'
  }
  if (summary && (contactId || out.deal_id)) {
    const { error } = await db.from('crm_notes').insert({
      user_id: flow.user_id, contact_id: contactId, deal_id: (out.deal_id as string) || null, author_id: null,
      body: `${flow.name}\n${summary}`.slice(0, 5000),
    })
    if (error) console.warn('[wa-flows] crm note failed:', error.message)
  }
  const nameVar = a.name ? ` ${a.name}` : ''
  await sendCustomerText({ db, userId: flow.user_id, instance, phone, text: flowText(lang, out.deal_id ? 'r_quote_received' : 'r_quote_failed', { name: nameVar }), contactId })
  return out
}
