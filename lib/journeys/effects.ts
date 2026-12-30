// CRM journeys — live side effects for the interpreter (server only).
//
// Sends go out from the account's WhatsApp number through the same guarded
// senders as the automation flows engine (lib/wa-smart-send: plan message
// limits, opt-out, blocked contacts), after the journey checks: frequency caps
// across journeys, quiet hours / Ramadan windows and the monthly budget
// (lib/number-health). CRM steps reuse lib/crm (deals, lifecycle) and the
// "run automation flow" step runs an existing flow with the flows engine.
import { createHmac } from 'crypto'
import { phoneVariants, resolveProvider, smartSend, smartSendMedia, smartSendWAWeb } from '@/lib/wa-smart-send'
import { applySegmentConditions, cleanSegmentConditions } from '@/lib/segments'
import { setLifecycle, isAccountPerson } from '@/lib/crm/server'
import { isLifecycleStage } from '@/lib/crm/core'
import { createDeal } from '@/lib/crm/deals'
import { saveConversationAssignment } from '@/lib/inbox-access'
import { mayOpenConversation } from '@/lib/team-recipients'
import { safeFetch } from '@/lib/security'
import { loadSettings as loadSendQuality } from '@/lib/number-health/server/settings'
import { budgetBlocks } from '@/lib/number-health/server/costs'
import { sendWindow } from '@/lib/number-health/send-window'
import { resumeAutomationFlow } from '@/lib/automation-engine'
import { waUserId } from '@/lib/channels/types'
import { capDecision, DAY_MS } from './caps'
import { compareField, fieldValue, phoneNumber, type ActionOutcome, type Effects } from './interpreter'
import { getNodeType } from './registry'
import { availableAdapters, runAdapter } from './adapters'
import { approvedTemplateText, officialNumbers } from './template-text'
import { check, loadAccountSettings, type DB } from './server'
import type { ContactSnap, JourneyAccountSettings, JourneySettings, NodeConfig } from './types'

type Instance = { id: string; user_id: string; status?: string; is_default?: boolean; instance_type?: string; type?: string; phone_number_id?: string | null; access_token?: string | null }

/**
 * The number journeys send from: the chosen one and no other, else the default (or first connected) one.
 * `offline`: there is a number, but it is not connected. No `number`: the account has none.
 */
export async function journeyNumber(db: DB, userId: string, chosenId?: string | null): Promise<{ number: Instance | null; offline: boolean }> {
  const rows = (check(await db.from('whatsapp_instances')
    .select('id, user_id, status, is_default, instance_type, type, phone_number_id, access_token, created_at')
    .eq('user_id', userId).order('created_at', { ascending: true }).limit(200)) || []) as Instance[]
  const first = (list: Instance[]) => list.find(r => r.is_default) || list[0]
  const number = (chosenId && rows.find(r => r.id === chosenId)) || first(rows.filter(r => r.status === 'connected')) || first(rows) || null
  return { number, offline: !!number && number.status !== 'connected' }
}

/**
 * How journey messages go out. `official`: from a WhatsApp Cloud API number. `templates`: "WhatsApp template"
 * steps can go out, from an official number or as text from a QR number next to one.
 */
export async function sendingNumber(db: DB, userId: string): Promise<{ official: boolean; templates: boolean }> {
  const inst = (await journeyNumber(db, userId, (await loadAccountSettings(db, userId)).instance_id)).number
  const official = !!inst && resolveProvider(inst) === 'cloud_api'
  return { official, templates: !inst || official || (await officialNumbers(db, userId)).length > 0 }
}
export const templatesWork = async (db: DB, userId: string): Promise<boolean> => (await sendingNumber(db, userId)).templates

/** What happened to the contact while in the journey (journey_enrolments.events, migration 433): wait key → last time (ms), text, data. */
export type EventNotes = Record<string, { at: number; text?: string; data?: Record<string, unknown> }>

export interface LiveCtx {
  db: DB
  userId: string
  journeyId: string
  enrolmentId: string
  events: EventNotes
  journeySettings: JourneySettings
  account: JourneyAccountSettings & { webhook_secret: string | null }
  now: () => number
}

const RETRY_MS = 5 * 60_000
/** A step waits this long for its number to be connected again, looked at every ten minutes. */
const OFFLINE_MS = DAY_MS
const OFFLINE_RETRY_MS = 10 * 60_000
const NO_PHONE: ActionOutcome = { status: 'skipped', reason: 'no_phone' }
/** A look-up before the step did anything has failed: the step is tried again, not lost. */
class NotReady extends Error {}
const before = async <T>(f: () => Promise<T>): Promise<T> => { try { return await f() } catch (e) { throw new NotReady((e as Error)?.message || 'error') } }

const asStr = (v: unknown, max = 4096) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Sends recorded by journeys for this contact (frequency caps). */
async function recentSends(db: DB, userId: string, contactId: string | null, since: number): Promise<Array<{ t: number; journey: string }>> {
  if (!contactId) return []
  const data = check(await db.from('journey_events').select('created_at, journey_id')
    .eq('user_id', userId).eq('contact_id', contactId).eq('kind', 'send')
    .gte('created_at', new Date(since).toISOString()).order('created_at', { ascending: false }).limit(300))
  return (data || []).map(r => ({ t: Date.parse(r.created_at as string), journey: r.journey_id as string }))
}

export function liveEffects(ctx: LiveCtx): Effects {
  const { db, userId } = ctx
  let sender: ReturnType<typeof journeyNumber> | undefined
  const getSender = () => before(() => (sender = sender || journeyNumber(db, userId, ctx.account.instance_id)))
  const getInstance = async () => { const s = await getSender(); return s.offline ? null : s.number }
  /** Its number is down: the step waits for it (no other number answers for it), at most a day. */
  const numberDown = async (nodeId: string, vars: Record<string, unknown>): Promise<ActionOutcome | null> => {
    const s = await getSender()
    if (!s.number) return { status: 'failed', reason: 'no_instance' }
    if (!s.offline) { delete vars._offline; return null }
    const seen = vars._offline as { node?: string; at?: number } | undefined
    const at = seen?.node === nodeId && Number(seen.at) || ctx.now()
    if (ctx.now() - at >= OFFLINE_MS) { delete vars._offline; return { status: 'failed', reason: 'number_offline' } }
    vars._offline = { node: nodeId, at }
    return { status: 'deferred', until: ctx.now() + OFFLINE_RETRY_MS, reason: 'number_offline' }
  }
  let rules: Awaited<ReturnType<typeof loadSendQuality>> | null = null

  const recordSend = async (contact: ContactSnap, nodeId: string, detail: Record<string, unknown>) => {
    const { error } = await db.from('journey_events').insert({
      user_id: userId, journey_id: ctx.journeyId, enrolment_id: ctx.enrolmentId, contact_id: contact.id, node_id: nodeId, kind: 'send', detail,
    })
    if (error) console.error('[journeys] send not recorded:', error.message)
  }

  /** Caps, opt-out, quiet hours, budget. null = go ahead. `paid`: a template from an official number. */
  const sendGate = (contact: ContactSnap, paid: boolean) => before(async (): Promise<ActionOutcome | null> => {
    const now = ctx.now()
    if (contact.opted_out && ctx.journeySettings.skip_opted_out) return { status: 'skipped', reason: 'opted_out' }
    const sends = await recentSends(db, userId, contact.id, now - 7 * DAY_MS)
    const cap = capDecision(sends.map(s => s.t), now, {
      perDay: ctx.account.max_sends_contact_day, perWeek: ctx.account.max_sends_contact_week,
      journeyPerDay: ctx.journeySettings.max_sends_contact_day, journeySends: sends.filter(s => s.journey === ctx.journeyId).map(s => s.t),
    })
    if (!cap.ok) return { status: 'deferred', until: cap.until, reason: cap.reason }
    if (ctx.account.respect_quiet_hours) {
      if (!rules) rules = await loadSendQuality(userId)
      if (rules.rules_enabled) {
        const w = sendWindow(rules.rules, phoneNumber(contact), new Date(now))
        if (!w.ok && w.notBefore) return { status: 'deferred', until: w.notBefore.getTime(), reason: w.reason || 'quiet_hours' }
      }
    }
    // The budget counts paid (template) conversations; replies inside the window are free.
    if (paid && ctx.account.respect_budget && await budgetBlocks(userId, contact.phone, 'marketing')) return { status: 'skipped', reason: 'budget' }
    return null
  })

  /** Can this number write to the contact? A hidden WhatsApp id ("…@lid") is known to QR numbers only, unless Meta gave it. */
  const canReach = (contact: ContactSnap, inst: Instance) => !!(resolveProvider(inst) === 'wa_web' || waUserId(contact.phone) ? contact.phone : phoneNumber(contact))

  const sendText = async (contact: ContactSnap, content: string, nodeId: string, tpl?: { name: string; language: string; params: string[] }): Promise<ActionOutcome> => {
    if (!contact.phone) return NO_PHONE
    const inst = await getInstance()
    if (!inst) return { status: 'failed', reason: 'no_instance' }
    if (!canReach(contact, inst)) return NO_PHONE
    const official = resolveProvider(inst) === 'cloud_api'
    let text = content
    if (tpl && !official) {
      const t = await before(() => approvedTemplateText(db, userId, tpl))
      if ('problem' in t) return { status: 'failed', reason: t.problem }
      text = t.text
    }
    const gate = await sendGate(contact, !!tpl && official)
    if (gate) return gate
    // journey_id: the message logs show these 'automation' rows as Journey sends.
    const meta = { journey_id: ctx.journeyId, journey_node: nodeId }
    if (!official) {
      const r = await smartSendWAWeb({ userId, instanceId: inst.id, to: contact.phone, text, contactId: contact.id, source: 'automation', extraMeta: meta })
      if (r.error) return { status: 'failed', reason: r.blocked || 'send_failed', detail: { error: r.error } }
      await recordSend(contact, nodeId, { method: 'wa_web', template: tpl?.name || null, message_id: r.messageId })
      return { status: 'done', detail: { method: 'wa_web' } }
    }
    const r = await smartSend({
      userId, instanceId: inst.id, phoneNumberId: inst.phone_number_id || '', accessToken: inst.access_token || '',
      to: contact.phone, text, contactId: contact.id, source: 'automation', extraMeta: meta,
      ...(tpl ? {
        templateNameOverride: tpl.name, templateLanguage: tpl.language, forceTemplate: true,
        templateComponents: tpl.params.length ? [{ type: 'body', parameters: tpl.params.map(text => ({ type: 'text', text })) }] : [],
      } : {}),
    })
    if (r.error) return { status: 'failed', reason: r.blocked || (r.error === 'outside_window' ? 'outside_window' : 'send_failed'), detail: { error: r.error } }
    await recordSend(contact, nodeId, { method: r.method, template: r.templateUsed || null, message_id: r.messageId })
    return { status: 'done', detail: { method: r.method } }
  }

  const updateTags = async (contact: ContactSnap, next: string[]) => {
    if (!contact.id) return
    const { error } = await db.from('contacts').update({ tags: next, updated_at: new Date().toISOString() }).eq('id', contact.id).eq('user_id', userId)
    if (error) throw new Error(error.message)
    contact.tags = next
  }

  /** Kept from where it happened: every order table, deals, tags, and what a request could not deliver. */
  const noted = (key: string, since: number) => { const n = ctx.events[key]; return n && n.at >= since ? n : null }
  const exists = (r: { count: number | null; error: unknown }) => { check({ data: null, error: r.error }); return (r.count || 0) > 0 }
  const orderPaid = async (contact: ContactSnap, since: number): Promise<boolean> => {
    if (noted('order_paid', since)) return true
    const phone = phoneNumber(contact)
    const who = [contact.id && `contact_id.eq.${contact.id}`, phone && `customer_phone.in.(${phoneVariants(phone).join(',')})`].filter(Boolean).join(',')
    return !!who && exists(await db.from('commerce_orders').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('paid_at', new Date(since).toISOString()).or(who))
  }
  const dealWon = async (contact: ContactSnap, since: number): Promise<boolean> => !!noted('deal_won', since) || (!!contact.id && exists(await db.from('crm_deals').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('contact_id', contact.id).eq('status', 'won').gte('closed_at', new Date(since).toISOString())))

  const effects: Effects = {
    async action({ node, config, contact, vars }): Promise<ActionOutcome> {
      const def = getNodeType(node.type)
      // Steps implemented by another area (channels, sequences, AI, plugins).
      if (def?.adapter) {
        // Channel steps (email / SMS / Instagram) pass the same pre-send gate as WhatsApp steps:
        // frequency caps (per contact, across journeys and channels), opt-out, quiet hours / Ramadan.
        // The number-health budget only counts paid WhatsApp conversations, so it is not applied here.
        if (def.sends && availableAdapters().has(def.adapter)) {
          const gate = await sendGate(contact, false)
          if (gate) return gate
        }
        const r = await runAdapter(def.adapter, { userId, journeyId: ctx.journeyId, enrolmentId: ctx.enrolmentId, nodeId: node.id, contact, config })
        if (r.ok) {
          if (def.sends) await recordSend(contact, node.id, { channel: def.sends })
          return { status: 'done', detail: r.detail }
        }
        if (r.reason === 'unavailable') return { status: 'skipped', reason: 'adapter_unavailable', detail: { adapter: def.adapter } }
        return r.error === 'no_phone' ? NO_PHONE : { status: 'failed', reason: r.error || 'adapter_failed' }
      }
      if (contact.phone && ['act.wa_text', 'act.wa_template', 'act.wa_products', 'act.run_flow'].includes(node.type)) {
        const down = await numberDown(node.id, vars)
        if (down) return down
      }
      switch (node.type) {
        case 'act.wa_text': {
          const text = asStr(config.text)
          if (!text) return { status: 'skipped', reason: 'empty' }
          return sendText(contact, text, node.id)
        }
        case 'act.wa_template': {
          const params = (Array.isArray(config.params) ? config.params : []).map(p => asStr(p, 1000))
          return sendText(contact, params.join(' ') || asStr(config.name), node.id, { name: asStr(config.name, 512), language: asStr(config.language, 15) || 'en', params })
        }
        case 'act.wa_products': {
          const ids = (Array.isArray(config.product_ids) ? config.product_ids : []).map(String).slice(0, 10)
          const found = await before(async () => check(await db.from('commerce_products').select('id, name, price, currency, image_url, product_url')
            .eq('user_id', userId).eq('is_active', true).in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])))
          // In the order they were chosen in.
          const products = ids.map(id => found?.find(p => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p)
          if (!products.length) return { status: 'skipped', reason: 'no_products' }
          if (!contact.phone) return NO_PHONE
          const inst = await getInstance()
          if (!inst) return { status: 'failed', reason: 'no_instance' }
          if (!canReach(contact, inst)) return NO_PHONE
          const gate = await sendGate(contact, false)
          if (gate) return gate
          const intro = asStr(config.text)
          if (intro) {
            const r = await sendText(contact, intro, node.id)
            if (r.status !== 'done') return r
          }
          let sent = 0
          for (const p of products) {
            const caption = [p.name, `${Number(p.price).toFixed(2)} ${p.currency}`, p.product_url].filter(Boolean).join('\n')
            const r = p.image_url
              ? await smartSendMedia({ userId, instance: inst, to: contact.phone, mediaUrl: p.image_url as string, mediaType: 'image', caption, contactId: contact.id, source: 'automation', extraMeta: { journey_id: ctx.journeyId } })
              : await (resolveProvider(inst) === 'wa_web'
                ? smartSendWAWeb({ userId, instanceId: inst.id, to: contact.phone, text: caption, contactId: contact.id, source: 'automation', extraMeta: { journey_id: ctx.journeyId } })
                : smartSend({ userId, instanceId: inst.id, phoneNumberId: inst.phone_number_id || '', accessToken: inst.access_token || '', to: contact.phone, text: caption, contactId: contact.id, source: 'automation', extraMeta: { journey_id: ctx.journeyId } }))
            if (!r.error) sent++
            else if (r.error === 'outside_window') return { status: 'failed', reason: 'outside_window' }
          }
          if (!sent) return { status: 'failed', reason: 'send_failed' }
          await recordSend(contact, node.id, { products: sent })
          return { status: 'done', detail: { products: sent } }
        }
        case 'act.add_tag':
        case 'act.remove_tag': {
          const tag = asStr(config.tag, 60)
          if (!tag || !contact.id) return { status: 'skipped', reason: 'no_contact' }
          const has = contact.tags.some(t => t.toLowerCase() === tag.toLowerCase())
          if (node.type === 'act.add_tag' && !has) await updateTags(contact, [...contact.tags, tag])
          if (node.type === 'act.remove_tag' && has) await updateTags(contact, contact.tags.filter(t => t.toLowerCase() !== tag.toLowerCase()))
          return { status: 'done', detail: { tag } }
        }
        case 'act.set_lifecycle': {
          const stage = asStr(config.stage)
          if (!contact.id || !isLifecycleStage(stage)) return { status: 'skipped', reason: 'no_contact' }
          await setLifecycle(db, userId, [contact.id], stage, null, 'auto')
          contact.lifecycle_stage = stage
          return { status: 'done', detail: { stage } }
        }
        case 'act.update_field': {
          if (!contact.id) return { status: 'skipped', reason: 'no_contact' }
          const field = asStr(config.field, 80)
          const value = asStr(config.value, 1000)
          if (field === 'name' || field === 'email') {
            const { error } = await db.from('contacts').update({ [field]: value || null, updated_at: new Date().toISOString() }).eq('id', contact.id).eq('user_id', userId)
            if (error) return { status: 'failed', reason: 'db', detail: { error: error.message } }
            if (field === 'name') contact.name = value || null; else contact.email = value || null
          } else if (field.startsWith('var.')) {
            const key = field.slice(4)
            const variables = { ...(contact.variables || {}), [key]: value }
            const { error } = await db.from('contacts').update({ variables, updated_at: new Date().toISOString() }).eq('id', contact.id).eq('user_id', userId)
            if (error) return { status: 'failed', reason: 'db', detail: { error: error.message } }
            contact.variables = variables
          } else return { status: 'skipped', reason: 'field_invalid' }
          return { status: 'done', detail: { field } }
        }
        case 'act.create_task': {
          const due = Number(config.due_in_hours)
          const assignee = asStr(config.assignee_id)
          const row = {
            user_id: userId, title: asStr(config.title, 200) || 'Follow up', description: asStr(config.note, 4000) || null,
            priority: ['low', 'normal', 'high', 'urgent'].includes(asStr(config.priority)) ? asStr(config.priority) : 'normal',
            due_at: Number.isFinite(due) && due > 0 ? new Date(ctx.now() + due * 3_600_000).toISOString() : null,
            contact_id: contact.id, kind: 'task', status: 'open',
            assignee_id: assignee && (await isAccountPerson(db, userId, assignee)) ? assignee : null,
          }
          const { data, error } = await db.from('crm_tasks').insert(row).select('id').single()
          if (error) return { status: 'failed', reason: 'db', detail: { error: error.message } }
          return { status: 'done', detail: { task_id: data.id } }
        }
        case 'act.create_deal': {
          try {
            const deal = await createDeal(userId, null, {
              title: asStr(config.title, 200) || contact.name || phoneNumber(contact) || contact.email || 'Deal',
              ...(asStr(config.pipeline_id) ? { pipeline_id: asStr(config.pipeline_id) } : {}),
              ...(asStr(config.stage_id) ? { stage_id: asStr(config.stage_id) } : {}),
              value: Math.max(0, Number(config.value) || 0),
              ...(contact.id ? { contact_id: contact.id } : {}),
            }, { source: 'journey' })
            return { status: 'done', detail: { deal_id: deal.id } }
          } catch (e) {
            return { status: 'failed', reason: (e as { code?: string })?.code || 'deal_failed', detail: { error: (e as Error)?.message } }
          }
        }
        case 'act.handoff': {
          let to = asStr(config.to)
          if (to === 'ai') {
            const r = await runAdapter('ai.agent', { userId, journeyId: ctx.journeyId, enrolmentId: ctx.enrolmentId, contact, config })
            if (r.ok) return { status: 'done', detail: { to: 'ai', ...(r.detail || {}) } }
            to = 'human' // The AI agent could not take it (not connected, off, outside hours, quota …): a person takes over.
          }
          if (!contact.id) return { status: 'skipped', reason: 'no_contact' }
          const contactId = contact.id
          const assignee = asStr(config.assignee_id)
          // Without a phone there is no WhatsApp chat to open: the conversation on their own channel goes to the person.
          const own = contact.phone ? null : await before(async () => check(await db.from('conversation_assignments').select('id, instance_id')
            .eq('owner_id', userId).eq('contact_id', contactId).order('last_message_at', { ascending: false, nullsFirst: false }).limit(1)))
          if (own && !own.length) return { status: 'skipped', reason: 'no_conversation' }
          const instanceId = own ? own[0].instance_id as string | null : (await getInstance())?.id || null
          const open = {
            status: 'open', ...(assignee && (await mayOpenConversation(userId, assignee, instanceId)) ? { assigned_to: assignee } : {}),
            updated_at: new Date().toISOString(), last_activity: new Date().toISOString(),
          }
          const { error } = own
            ? await db.from('conversation_assignments').update(open).eq('id', own[0].id).eq('owner_id', userId)
            : await saveConversationAssignment(db, { owner_id: userId, contact_id: contactId, instance_id: instanceId, ...open })
          if (error) return { status: 'failed', reason: 'db', detail: { error: error.message } }
          return { status: 'done', detail: { to: 'human', fallback: asStr(config.to) === 'ai' } }
        }
        case 'act.webhook': {
          const url = asStr(config.url, 2000)
          const body = JSON.stringify({
            event: 'journey.step', journey_id: ctx.journeyId, enrolment_id: ctx.enrolmentId, node_id: node.id, sent_at: new Date(ctx.now()).toISOString(),
            contact: { id: contact.id, phone: phoneNumber(contact) || null, name: contact.name, email: contact.email, tags: contact.tags, lifecycle_stage: contact.lifecycle_stage, fields: contact.variables },
            trigger: vars.trigger || {},
          })
          const ts = String(Math.floor(ctx.now() / 1000))
          const headers: Record<string, string> = { 'Content-Type': 'application/json', 'User-Agent': 'WABEK-Journeys/1.0', 'X-Wabek-Timestamp': ts }
          if (ctx.account.webhook_secret) headers['X-Wabek-Signature'] = createHmac('sha256', ctx.account.webhook_secret).update(`${ts}.${body}`).digest('hex')
          try {
            const r = await safeFetch(url, { method: 'POST', headers, body, timeoutMs: 8000, maxBytes: 64 * 1024, maxRedirects: 0, httpsOnly: true })
            if (r.status >= 200 && r.status < 300) return { status: 'done', detail: { http: r.status } }
            return { status: 'failed', reason: `http_${r.status}` }
          } catch (e) {
            return { status: 'failed', reason: 'unreachable', detail: { error: (e as Error)?.message } }
          }
        }
        case 'act.run_flow': {
          if (!contact.phone) return NO_PHONE
          const inst = await getInstance()
          if (!inst) return { status: 'failed', reason: 'no_instance' }
          if (!canReach(contact, inst)) return NO_PHONE
          const gate = await sendGate(contact, false)
          if (gate) return gate
          const r = await resumeAutomationFlow({ userId, instanceId: inst.id, payload: { flow_id: asStr(config.flow_id), node_index: 0, from: contact.phone, message: '', contact_id: contact.id } })
          if (r.skipped) return { status: 'skipped', reason: `flow_${r.skipped}` }
          if (r.sent) await recordSend(contact, node.id, { flow_id: asStr(config.flow_id) })
          return { status: 'done', detail: { sent: r.sent } }
        }
        default:
          return { status: 'skipped', reason: 'unknown_action' }
      }
    },

    async inSegment(segmentId, contact) {
      if (!contact.id) return false
      const seg = check(await db.from('contact_segments').select('conditions, operator').eq('id', segmentId).eq('user_id', userId).maybeSingle())
      if (!seg) return false
      const conditions = cleanSegmentConditions(Array.isArray(seg.conditions) ? seg.conditions : [])
      if (!conditions) return false
      const q = applySegmentConditions(db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('id', contact.id), conditions, seg.operator === 'OR' ? 'OR' : 'AND')
      return exists(await q)
    },

    async goalMet(goal: NodeConfig, contact, since) {
      const kind = asStr(goal.goal)
      if (kind === 'order_paid') return orderPaid(contact, since)
      if (kind === 'deal_won') return dealWon(contact, since)
      if (kind === 'replied') {
        return !!contact.id && exists(await db.from('messages').select('id', { count: 'exact', head: true })
          .eq('user_id', userId).eq('contact_id', contact.id).eq('direction', 'inbound').gte('created_at', new Date(since).toISOString()))
      }
      if (kind === 'tag' || kind === 'lifecycle') {
        const now = contact.id ? check(await db.from('contacts').select('tags, lifecycle_stage').eq('id', contact.id).eq('user_id', userId).maybeSingle()) : null
        if (now) { contact.tags = (now.tags as string[]) || []; contact.lifecycle_stage = now.lifecycle_stage as string }
        const value = asStr(goal.value)
        return kind === 'tag' ? contact.tags.some(t => String(t).trim().toLowerCase() === value.toLowerCase()) : contact.lifecycle_stage === value
      }
      if (kind === 'field') return compareField(fieldValue(contact, {}, asStr(goal.field)), asStr(goal.op) || 'is_set', goal.value)
      return false
    },

    async eventSince(key, contact, since) {
      if (key === 'order_paid') return orderPaid(contact, since)
      if (key === 'deal_won') return dealWon(contact, since)
      return noted(key, since) || false
    },
  }

  return {
    ...effects,
    async action(req) {
      try { return await effects.action(req) } catch (e) {
        if (e instanceof NotReady) return { status: 'deferred', until: ctx.now() + RETRY_MS, reason: 'retry' }
        throw e
      }
    },
  }
}
