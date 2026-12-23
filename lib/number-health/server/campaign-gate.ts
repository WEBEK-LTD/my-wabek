// Campaign sender hooks for #44 #45 #51 #53 #54 (server only).
//
// pages/api/campaigns/[id].ts asks the gate before each recipient:
//   stop  — warm-up cap reached for today (→ rescheduled for tomorrow), budget
//           reached (→ paused), A/B test group sent (→ rescheduled after the wait);
//   defer — quiet hours / weekend / Ramadan window or the contact's best hour
//           is later: the contact is parked in campaign_deferred_sends and
//           sent in a "deferred phase" once due (the campaign is rescheduled);
//   send  — with the A/B variant to use.
// Everything is loaded once per batch. Without migration 130 the gate is
// inactive; any other error is thrown, here and in every hook: the sender then
// stops and tries again later. Sending without the gate would ignore the rules
// and, in the deferred phase, start over with everybody.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { dayKeyInTz, dayStartInTz } from '@/lib/tz-dates'
import { capToday, type WarmupPlan } from '../warmup'
import { sendWindow, type SendRules } from '../send-window'
import { bestHour, nextBestTime, abTestSize, abVariantFor, abWinner, type Variant, type AbMetric } from '../optimize'
import { priceFor, budgetCheck, type RateBook } from '../pricing'
import { marketOfPhone } from '../countries'
import { nhAccess } from './access'
import { loadSettings } from './settings'
import { loadRates, monthSpent, ownerTz, forgetBudget } from './costs'

type Db = ReturnType<typeof supabaseAdmin>
export interface GateContact { id: string; phone: string | null; name: string | null; variables: Record<string, string> | null }
export type StopReason = 'warmup_cap' | 'budget_cap' | 'ab_wait' | 'deferred' | 'account_suspended'
export type GateDecision =
  | { kind: 'send'; variant?: Variant }
  | { kind: 'defer'; notBefore: Date; reason: 'quiet_hours' | 'weekend' | 'ramadan' | 'best_time' }
  | { kind: 'stop'; reason: StopReason; resumeAt?: Date }
export interface SendOverride { message?: string; templateName?: string; templateLanguage?: string; templateVariables?: string[] }

export interface CampaignGate {
  active: boolean
  deferredPhase: boolean
  prepare(page: GateContact[]): Promise<void>
  fetchDeferredPage(after: string | null, limit: number): Promise<GateContact[]>
  beforeSend(contact: GateContact): Promise<GateDecision>
  defer(contact: GateContact, d: Extract<GateDecision, { kind: 'defer' }>): Promise<void>
  afterSend(contact: GateContact, outcome: string, variant?: Variant): Promise<void>
  overrides(variant?: Variant): SendOverride
  onExhausted(): Promise<{ resumeAt: Date } | null>
}

const INACTIVE: CampaignGate = {
  active: false, deferredPhase: false,
  prepare: async () => {}, fetchDeferredPage: async () => [], beforeSend: async () => ({ kind: 'send' }),
  defer: async () => {}, afterSend: async () => {}, overrides: () => ({}), onExhausted: async () => null,
}

export interface VariantB { message?: string | null; template_name?: string | null; template_language?: string | null; template_variables?: string[] | null }

/** Rows of a query, or its error thrown ([] when the migration is missing). */
async function must<T>(q: PromiseLike<{ data: T | null; error: { message: string; code?: string } | null; count?: number | null }>): Promise<{ data: T | null; count: number }> {
  const { data, error, count } = await q
  if (error && !isMissingDbObject(error)) throw new Error(`campaign gate: ${error.message}`)
  return { data: error ? null : data, count: count || 0 }
}

export function validVariantB(v: unknown): v is VariantB {
  if (!v || typeof v !== 'object') return false
  const b = v as VariantB
  return !!((b.message && String(b.message).trim()) || (b.template_name && String(b.template_name).trim()))
}

export async function createCampaignGate(p: {
  db: Db; userId: string; campaign: Record<string, any>; instance: Record<string, any>; isWAWeb: boolean; totalContacts: number
}): Promise<CampaignGate> {
  const { db, userId, campaign, instance, isWAWeb } = p
  try {
    const { data: opt, error: optErr } = await db.from('campaign_send_options').select('*').eq('campaign_id', campaign.id).maybeSingle()
    // The campaign's own note of the phase: also right when the options row could not be written.
    let deferredPhase = !!opt?.deferred_phase || campaign.meta?.deferred_phase === true
    if (optErr && isMissingDbObject(optErr) && !deferredPhase) return INACTIVE
    if (optErr) throw new Error(optErr.message)
    const access = await nhAccess(userId)
    const f = access.features
    const settings = await loadSettings(userId)
    const tz = await ownerTz(db, userId)

    // ── Warm-up ──
    let cap: number | null = null
    let sentToday = 0
    if (f.allow_warmup) {
      const { data: plan } = await must(db.from('number_warmup_plans').select('*').eq('instance_id', instance.id).maybeSingle())
      cap = capToday(plan as WarmupPlan | null, dayKeyInTz(new Date(), tz)).cap
      if (cap !== null) {
        sentToday = (await must(db.from('messages').select('id', { count: 'exact', head: true })
          .eq('user_id', userId).eq('instance_id', instance.id).eq('direction', 'outbound').neq('status', 'failed')
          .gte('created_at', dayStartInTz(new Date(), tz).toISOString()))).count
      }
    }

    // ── Send rules / best time ──
    const rules: SendRules = settings.rules
    const rulesOn = f.allow_send_rules && settings.saved && (opt ? opt.respect_send_rules !== false : settings.rules_enabled)
    const bestOn = f.allow_best_send_time && !!opt?.use_best_time

    // ── Budget (Cloud API template sends only) ──
    let book: RateBook | null = null
    let spent = 0
    const budgetOn = !isWAWeb && f.allow_messaging_cost && settings.monthly_budget !== null && settings.budget_block
    if (budgetOn) { book = (await loadRates()).book; spent = await monthSpent(db, userId) }

    // ── A/B ──
    const abOn = f.allow_ab_tests && !!opt?.ab_enabled && validVariantB(opt?.ab_variant_b)
    const variantB: VariantB | null = abOn ? opt!.ab_variant_b : null
    let abState: 'testing' | 'waiting' | 'decided' | null = abOn ? (opt!.ab_state || null) : null
    let abWinnerV: Variant | null = (opt?.ab_winner as Variant) || null
    let testSize = Number(opt?.ab_test_size) || 0
    let assigned = 0
    const waitMs = Math.max(1, Number(opt?.ab_wait_hours) || 4) * 3600_000
    // Saved with the first test message: until then the test can still be edited.
    let testSaved = !!abState
    if (abOn) {
      if (!abState) {
        testSize = abTestSize(p.totalContacts, Number(opt!.ab_test_percent) || 20)
        abState = 'testing'
      }
      if (abState === 'testing') {
        assigned = (await must(db.from('campaign_ab_assignments').select('contact_id', { count: 'exact', head: true }).eq('campaign_id', campaign.id).eq('phase', 'test'))).count
      }
      if (abState === 'waiting') {
        const decideAt = Date.parse(String(opt!.ab_results?.decide_at || '')) || 0
        if (Date.now() >= decideAt) {
          const { data: stats } = await must<unknown[]>(db.rpc('nh_ab_stats', { p_owner: userId, p_campaign: campaign.id }))
          const row = (v: Variant) => { const r = ((stats || []) as any[]).find(x => x.variant === v); return { sent: Number(r?.sent) || 0, replies: Number(r?.replies) || 0, clicks: Number(r?.clicks) || 0 } }
          const a = row('A'), b = row('B')
          const w = abWinner(a, b, (opt!.ab_metric as AbMetric) || 'reply')
          abWinnerV = w.winner
          abState = 'decided'
          await must(db.from('campaign_send_options').update({
            ab_state: 'decided', ab_winner: w.winner, ab_decided_at: new Date().toISOString(),
            ab_results: { ...(opt!.ab_results || {}), A: a, B: b, rateA: w.rateA, rateB: w.rateB, confidence: w.confidence },
            updated_at: new Date().toISOString(),
          }).eq('campaign_id', campaign.id))
        }
      }
    }

    const active = cap !== null || rulesOn || bestOn || budgetOn || abOn || deferredPhase
    if (!active) return INACTIVE

    const hist = new Map<string, number[]>()
    const unitPrice = (phone: string | null) => (book ? priceFor(book, marketOfPhone(phone), 'marketing') : 0)

    const gate: CampaignGate = {
      active: true,
      get deferredPhase() { return deferredPhase },

      async prepare(page) {
        if (!bestOn || deferredPhase || !page.length) return
        const { data } = await must<unknown[]>(db.rpc('nh_reply_hour_histogram', { p_owner: userId, p_contacts: page.map(c => c.id) }))
        for (const r of (data || []) as Array<{ contact_id: string; hour: number; n: number }>) {
          const h = hist.get(r.contact_id) || Array(24).fill(0)
          h[Number(r.hour)] = Number(r.n) || 0
          hist.set(r.contact_id, h)
        }
      },

      async fetchDeferredPage(after, limit) {
        let q = db.from('campaign_deferred_sends').select('contact_id').eq('campaign_id', campaign.id).is('done_at', null)
          .lte('not_before', new Date().toISOString())
        if (after) q = q.gt('contact_id', after)
        const { data, error } = await q.order('contact_id', { ascending: true }).limit(limit)
        if (error) throw new Error(`deferred query failed: ${error.message}`)
        const ids = (data || []).map(r => r.contact_id as string)
        if (!ids.length) return []
        const { data: contacts, error: cErr } = await db.from('contacts').select('id, phone, name, variables, is_blocked, opted_out').eq('user_id', userId).in('id', ids)
        if (cErr) throw new Error(`contacts query failed: ${cErr.message}`)
        const byId = new Map((contacts || []).map(c => [c.id, c]))
        const gone = ids.filter(id => { const c = byId.get(id); return !c || c.is_blocked || c.opted_out })
        if (gone.length) await must(db.from('campaign_deferred_sends').update({ done_at: new Date().toISOString() }).eq('campaign_id', campaign.id).in('contact_id', gone))
        return ids.filter(id => !gone.includes(id)).map(id => { const c = byId.get(id)!; return { id: c.id, phone: c.phone, name: c.name, variables: c.variables } })
      },

      async beforeSend(contact) {
        const now = new Date()
        if (cap !== null && sentToday >= cap) return { kind: 'stop', reason: 'warmup_cap', resumeAt: dayStartInTz(new Date(now.getTime() + 86400_000), tz) }
        if (abOn && abState === 'testing' && assigned >= testSize) {
          abState = 'waiting'
          const decideAt = new Date(now.getTime() + waitMs)
          await must(db.from('campaign_send_options').update({ ab_state: 'waiting', ab_results: { decide_at: decideAt.toISOString() }, updated_at: now.toISOString() }).eq('campaign_id', campaign.id))
          return { kind: 'stop', reason: 'ab_wait', resumeAt: decideAt }
        }
        if (abOn && abState === 'waiting') {
          // Started again before the results are in (e.g. "Start now"): wait for the decision.
          const decideAt = Date.parse(String(opt?.ab_results?.decide_at || '')) || now.getTime() + waitMs
          return { kind: 'stop', reason: 'ab_wait', resumeAt: new Date(Math.max(decideAt, now.getTime() + 60_000)) }
        }
        if (rulesOn) {
          const w = sendWindow(rules, contact.phone, now)
          if (!w.ok && w.notBefore) return { kind: 'defer', notBefore: w.notBefore, reason: w.reason || 'quiet_hours' }
        }
        if (bestOn && !deferredPhase) {
          const at = nextBestTime(bestHour(hist.get(contact.id) || []), now)
          if (at) return { kind: 'defer', notBefore: at, reason: 'best_time' }
        }
        if (budgetOn && budgetCheck(settings.monthly_budget, spent, unitPrice(contact.phone)).capped) return { kind: 'stop', reason: 'budget_cap' }
        if (abOn && abState === 'testing') {
          if (!testSaved) await must(db.from('campaign_send_options').update({ ab_state: 'testing', ab_test_size: testSize, updated_at: now.toISOString() }).eq('campaign_id', campaign.id))
          testSaved = true
          return { kind: 'send', variant: abVariantFor(assigned) }
        }
        if (abOn && abState === 'decided') return { kind: 'send', variant: abWinnerV || 'A' }
        return { kind: 'send' }
      },

      async defer(contact, d) {
        const { error } = await db.from('campaign_deferred_sends').upsert({
          campaign_id: campaign.id, contact_id: contact.id, user_id: userId,
          not_before: d.notBefore.toISOString(), reason: d.reason, done_at: null,
        }, { onConflict: 'campaign_id,contact_id' })
        if (error) throw new Error(`defer failed: ${error.message}`)
      },

      async afterSend(contact, outcome, variant) {
        if (deferredPhase) await must(db.from('campaign_deferred_sends').update({ done_at: new Date().toISOString() }).eq('campaign_id', campaign.id).eq('contact_id', contact.id))
        if (outcome !== 'sent') return
        sentToday++
        if (budgetOn) spent += unitPrice(contact.phone)
        if (abOn && variant) {
          const phase = abState === 'testing' ? 'test' : 'rollout'
          await must(db.from('campaign_ab_assignments').upsert({ campaign_id: campaign.id, contact_id: contact.id, user_id: userId, variant, phase, sent_at: new Date().toISOString() }, { onConflict: 'campaign_id,contact_id', ignoreDuplicates: true }))
          if (phase === 'test') assigned++
        }
      },

      overrides(variant) {
        if (variant !== 'B' || !variantB) return {}
        return {
          ...(variantB.message ? { message: String(variantB.message) } : {}),
          ...(variantB.template_name ? { templateName: String(variantB.template_name) } : {}),
          ...(variantB.template_language ? { templateLanguage: String(variantB.template_language) } : {}),
          ...(Array.isArray(variantB.template_variables) ? { templateVariables: variantB.template_variables.map(String) } : {}),
        }
      },

      async onExhausted() {
        const { data } = await must(db.from('campaign_deferred_sends').select('not_before').eq('campaign_id', campaign.id).is('done_at', null)
          .order('not_before', { ascending: true }).limit(1))
        const next = data?.[0]?.not_before ? new Date(data[0].not_before) : null
        if (!next) {
          if (deferredPhase) await must(db.from('campaign_send_options').update({ deferred_phase: false, updated_at: new Date().toISOString() }).eq('campaign_id', campaign.id))
          deferredPhase = false
          return null
        }
        if (!deferredPhase) {
          // Needs the options row (a campaign without one gets it here).
          await must(db.from('campaign_send_options').upsert({ campaign_id: campaign.id, user_id: userId, deferred_phase: true, updated_at: new Date().toISOString() }, { onConflict: 'campaign_id' }))
          deferredPhase = true
        }
        return { resumeAt: new Date(Math.max(next.getTime(), Date.now() + 60_000)) }
      },
    }
    if (budgetOn) forgetBudget(userId)
    return gate
  } catch (e) {
    throw new Error(`send rules of campaign ${campaign.id} not loaded: ${(e as Error)?.message}`)
  }
}
