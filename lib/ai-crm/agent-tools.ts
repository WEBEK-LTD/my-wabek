// Executes one validated AI agent action through the EXISTING CRM modules —
// nothing here re-implements booking, catalog, quotes, payments or deals:
//
//   set_field     contacts.variables (custom fields, lib/crm)
//   book          lib/appointments bookAppointment (source 'whatsapp')
//   send_product  lib/commerce product card (image + caption, or text)
//   send_quote    lib/growth createQuote + sendQuote
//   payment_link  lib/commerce createOrder + createPayment (first active provider)
//   create_deal / advance_deal   lib/crm deals
//
// Each module keeps enforcing its own plan flags and limits.
import { supabaseAdmin } from '@/lib/supabase'
import { normalizeExtracted, type AgentAction } from './core'

export interface ExecCtx {
  ownerId: string
  instanceId: string
  contactId: string
  phone: string
  name: string | null
  lang: string | null
  pipelineId: string | null
  /** Person who approved (review mode); null = the agent itself. */
  actorId: string | null
}
export interface ExecResult { ok: boolean; result: Record<string, unknown>; error?: string }

const fail = (error: string, result: Record<string, unknown> = {}): ExecResult => ({ ok: false, result, error })

export async function executeAction(ctx: ExecCtx, a: AgentAction): Promise<ExecResult> {
  const db = supabaseAdmin()
  try {
    switch (a.type) {
      case 'set_field': {
        const [{ data: c, error: cErr }, { data: def, error: dErr }] = await Promise.all([
          db.from('contacts').select('variables').eq('id', ctx.contactId).eq('user_id', ctx.ownerId).maybeSingle(),
          db.from('crm_field_definitions').select('label, type, options').eq('user_id', ctx.ownerId).eq('key', a.field).maybeSingle(),
        ])
        if (cErr || dErr || !c) return fail('db_error')
        if (!def) return fail('unknown_field')
        const value = normalizeExtracted(a.field, a.value, { type: def.type, options: Array.isArray(def.options) ? def.options.map(String) : [] } as never)
        if (!value) return fail('invalid_value')
        const vars = { ...((c.variables as Record<string, string> | null) || {}) }
        const previous = String(vars[a.field] ?? '').trim() || null
        if (previous && previous.toLowerCase() === value.toLowerCase()) return { ok: true, result: { field: a.field, unchanged: true } }
        // A value somebody entered is not replaced: a person decides.
        if (previous) {
          const { suggestValue } = await import('./analysis')
          const suggested = await suggestValue(db, { user_id: ctx.ownerId, contact_id: ctx.contactId, field_key: a.field, field_label: def.label, value, previous_value: previous, confidence: 1, evidence: null, source: 'agent' })
          return { ok: true, result: { field: a.field, value, suggested, previous } }
        }
        vars[a.field] = value
        const { error } = await db.from('contacts').update({ variables: vars }).eq('id', ctx.contactId).eq('user_id', ctx.ownerId)
        if (error) return fail('db_error')
        await db.from('ai_field_suggestions').insert({
          user_id: ctx.ownerId, contact_id: ctx.contactId, field_key: a.field, field_label: def.label, value, previous_value: previous,
          confidence: 1, status: 'auto_applied', source: 'agent', decided_at: new Date().toISOString(), decided_by: ctx.actorId,
        }).then(() => undefined, () => undefined)
        return { ok: true, result: { field: a.field, value, previous } }
      }

      case 'book': {
        const appt = await import('@/lib/appointments/server')
        const { pickInstance } = await import('@/lib/appointments/messaging')
        const access = await appt.planAccess(ctx.ownerId)
        if (!access.appointments) return fail('plan_feature')
        const settings = await appt.loadSettings(db, ctx.ownerId)
        const instance = await pickInstance(db, ctx.ownerId, ctx.instanceId)
        const r = await appt.bookAppointment(db, ctx.ownerId, settings, access, {
          serviceId: a.service_id, startsAt: a.start, name: ctx.name, phone: ctx.phone, source: 'whatsapp',
          createdBy: ctx.actorId, notify: true, instance, notes: 'Booked by the AI agent',
        })
        if (!r.ok) return fail(r.code)
        return { ok: true, result: { appointment_id: r.appointment.id, status: r.appointment.status, pay_url: r.payUrl || null } }
      }

      case 'send_product': {
        const { data: p } = await db.from('commerce_products').select('*').eq('id', a.product_id).eq('user_id', ctx.ownerId).eq('is_active', true).maybeSingle()
        if (!p) return fail('unknown_product')
        const { productCaption } = await import('@/lib/commerce/cards')
        const { normLang } = await import('@/lib/commerce/status')
        const { sendImage, sendText } = await import('@/lib/commerce/messaging')
        const caption = productCaption(p as never, normLang(ctx.lang))
        const r = p.image_url
          ? await sendImage({ userId: ctx.ownerId, phone: ctx.phone, imageUrl: p.image_url, caption, instanceId: ctx.instanceId, contactId: ctx.contactId, sentBy: ctx.actorId || undefined })
          : await sendText({ userId: ctx.ownerId, phone: ctx.phone, text: caption, instanceId: ctx.instanceId, contactId: ctx.contactId, sentBy: ctx.actorId || undefined })
        return r.ok ? { ok: true, result: { product_id: p.id, message_id: r.messageId || null } } : fail(r.error || 'send_failed')
      }

      case 'send_quote': {
        const { getGrowthPlan } = await import('@/lib/growth/plan')
        const quotes = await import('@/lib/growth/quotes')
        const plan = await getGrowthPlan(ctx.ownerId)
        if (!plan.features.allow_quotes) return fail('plan_feature')
        const max = plan.limits.max_quotes_month
        if (max >= 0 && (await quotes.quotesThisMonth(ctx.ownerId)) >= max) return fail('plan_limit')
        const { data: rows } = await db.from('commerce_products').select('id, name, price, currency, vat_rate').eq('user_id', ctx.ownerId).in('id', a.items.map(i => i.product_id))
        const byId = new Map(((rows || []) as { id: string; name: string; price: number; currency: string; vat_rate: number | null }[]).map(r => [r.id, r]))
        if (byId.size !== new Set(a.items.map(i => i.product_id)).size) return fail('unknown_product')
        const currency = byId.get(a.items[0].product_id)?.currency
        const q = await quotes.createQuote(ctx.ownerId, {
          title: byId.get(a.items[0].product_id)?.name, contact_id: ctx.contactId, customer_name: ctx.name, customer_phone: ctx.phone,
          language: ctx.lang || undefined, currency,
          items: a.items.map(i => { const r = byId.get(i.product_id)!; return { name: r.name, qty: i.quantity, unit_price: Number(r.price), tax_pct: Number(r.vat_rate) || 0 } }),
          discount_type: a.discount_pct > 0 ? 'percent' : 'none', discount_value: a.discount_pct,
          notes: 'Prepared by the AI agent',
        }, ctx.actorId)
        const sent = await quotes.sendQuote(q, ctx.actorId)
        return sent.ok ? { ok: true, result: { quote_id: q.id, number: q.number, total: q.total, currency: q.currency } } : fail(sent.code || 'send_failed', { quote_id: q.id })
      }

      case 'payment_link': {
        const { getCommerceAccess, orderLimitReached } = await import('@/lib/commerce/access')
        const access = await getCommerceAccess(ctx.ownerId)
        if (!access.commerce) return fail('plan_feature')
        if (await orderLimitReached(ctx.ownerId, access)) return fail('plan_limit')
        const { availableMethods, createPayment } = await import('@/lib/commerce/payments')
        const methods = await availableMethods(db, ctx.ownerId)
        const provider = methods.providers[0]?.provider
        if (!provider) return fail('provider_not_configured')
        const { createOrder } = await import('@/lib/commerce/orders')
        const { order } = await createOrder({
          userId: ctx.ownerId, actorId: ctx.actorId, contactId: ctx.contactId, customerName: ctx.name, customerPhone: ctx.phone,
          instanceId: ctx.instanceId, language: ctx.lang, items: a.items.map(i => ({ product_id: i.product_id, quantity: i.quantity })),
          source: 'ai_agent', notes: 'Created by the AI agent',
        })
        const pay = await createPayment({ userId: ctx.ownerId, orderId: order.id, provider, actorId: ctx.actorId, send: true })
        return { ok: true, result: { order_id: order.id, number: order.number, url: pay.url, reference: pay.referenceCode } }
      }

      case 'create_deal': {
        const { createDeal } = await import('@/lib/crm/deals')
        // The chosen pipeline was deleted: the deal goes to the default one.
        const { data: pipeline } = ctx.pipelineId ? await db.from('crm_pipelines').select('id').eq('id', ctx.pipelineId).eq('user_id', ctx.ownerId).maybeSingle() : { data: null }
        const deal = await createDeal(ctx.ownerId, ctx.actorId, {
          title: a.title, ...(a.value !== null ? { value: a.value } : {}), contact_id: ctx.contactId,
          ...(pipeline ? { pipeline_id: pipeline.id } : {}), source: 'inbox', notes: 'Created by the AI agent',
        })
        return { ok: true, result: { deal_id: deal.id, stage_id: deal.stage_id } }
      }

      case 'advance_deal': {
        const { dealsForContact, updateDeal } = await import('@/lib/crm/deals')
        const open = (await dealsForContact(ctx.ownerId, ctx.contactId)).find(d => d.status === 'open')
        if (!open) return fail('no_open_deal')
        if (open.stage_id === a.stage_id) return { ok: true, result: { deal_id: open.id, unchanged: true } }
        const d = await updateDeal(ctx.ownerId, ctx.actorId, open.id, { stage_id: a.stage_id })
        return { ok: true, result: { deal_id: d.id, from: open.stage_id, to: d.stage_id } }
      }
    }
  } catch (e) {
    const err = e as { code?: string; message?: string }
    return fail(err.code || err.message || 'error')
  }
}
