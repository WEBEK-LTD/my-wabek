// Number health state + history (server only).
//   Cloud API numbers: Graph API fields + webhooks (phone_number_quality_update, account_update).
//   WhatsApp Web numbers: send-rate score from our own messages / contacts.
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { resolveProvider } from '@/lib/wa-smart-send'
import {
  normQuality, normTier, normNumberStatus, qualityDropped, tierRank, limitUsagePct, currentRestriction, endedByConnection, type Restriction,
} from '../tiers'
import { warmupStatus, type WarmupPlan } from '../warmup'
import { dayKeyInTz } from '@/lib/tz-dates'
import { ownerTz } from './costs'
import { webHealthScore, type WebStats } from '../web-score'
import { markCloudNotActive } from '@/lib/cloud-number'
import { fetchPhoneHealth, GraphError } from './graph'
import { raiseAlert } from './alerts'
import { hasFeature } from './access'
import { loadSettings } from './settings'
import { selectAll } from '@/lib/reports/server'

type Db = ReturnType<typeof supabaseAdmin>
export type Instance = Record<string, any>

export interface HealthSnapshot {
  quality_rating?: string | null
  messaging_limit_tier?: string | null
  number_status?: string | null
  name_status?: string | null
  throughput_level?: string | null
  verified_name?: string | null
  flagged?: boolean
  restriction?: Restriction | null
  /** Meta gave a disabled account back. */
  reinstated?: boolean
}

export const isWebInstance = (inst: Instance) => resolveProvider(inst) === 'wa_web'
export const phoneLabel = (inst: Instance) => String(inst.display_name || inst.phone_number || inst.name || '')

async function loadState(db: Db, instanceId: string): Promise<Record<string, any> | null> {
  const { data, error } = await db.from('number_health_state').select('*').eq('instance_id', instanceId).maybeSingle()
  if (error) {
    if (isMissingDbObject(error)) { warnMissingOnce('number_health_state (migration 130)', error); return null }
    throw new Error(error.message)
  }
  return data
}

/**
 * Merge a snapshot into the number's state, record history when something
 * changed and raise the matching alerts. `event` = the webhook event name.
 */
export async function applyCloudSnapshot(inst: Instance, snap: HealthSnapshot, source: 'graph' | 'webhook', event?: string | null): Promise<void> {
  const db = supabaseAdmin()
  const prev = await loadState(db, inst.id)
  const before = currentRestriction(prev?.restriction as Restriction | null)
  const status = snap.number_status ? normNumberStatus(snap.number_status)
    : snap.reinstated && prev?.number_status === 'BANNED' ? 'CONNECTED' : (prev?.number_status ?? null)
  const over = !!before && status === 'CONNECTED' && source === 'graph' && endedByConnection(before, prev?.number_status)
  const next = {
    quality_rating: snap.quality_rating !== undefined && snap.quality_rating !== null ? normQuality(snap.quality_rating) : (prev?.quality_rating ?? null),
    messaging_limit_tier: snap.messaging_limit_tier ? (normTier(snap.messaging_limit_tier) || prev?.messaging_limit_tier || null) : (prev?.messaging_limit_tier ?? null),
    number_status: status,
    name_status: snap.name_status ?? prev?.name_status ?? null,
    throughput_level: snap.throughput_level ?? prev?.throughput_level ?? null,
    verified_name: snap.verified_name ?? prev?.verified_name ?? null,
    flagged: snap.flagged !== undefined ? snap.flagged : (snap.number_status ? normNumberStatus(snap.number_status) === 'FLAGGED' : !!prev?.flagged),
    restriction: snap.restriction !== undefined ? snap.restriction : over ? null : before,
  }
  const now = new Date().toISOString()
  const { error } = await db.from('number_health_state').upsert({
    instance_id: inst.id, user_id: inst.user_id, ...next,
    ...(source === 'graph' ? { last_checked_at: now, last_error: null } : {}),
    ...(event ? { last_event: event, last_event_at: now } : {}),
    updated_at: now,
  }, { onConflict: 'instance_id' })
  if (error) {
    if (isMissingDbObject(error)) return
    throw new Error(error.message)
  }

  const changed = !prev
    || prev.quality_rating !== next.quality_rating
    || prev.messaging_limit_tier !== next.messaging_limit_tier
    || prev.number_status !== next.number_status
    || !!prev.flagged !== !!next.flagged
    || !!event
  if (changed) {
    await db.from('number_health_events').insert({
      user_id: inst.user_id, instance_id: inst.id, source, event: event || null,
      quality_rating: next.quality_rating, messaging_limit_tier: next.messaging_limit_tier, number_status: next.number_status,
      details: { restriction: next.restriction || undefined, prev: prev ? { quality_rating: prev.quality_rating, messaging_limit_tier: prev.messaging_limit_tier, number_status: prev.number_status } : null },
    })
  }
  // Told on the first check too: such a number neither sends nor receives.
  if (snap.number_status && normNumberStatus(snap.number_status) === 'DISCONNECTED') await markCloudNotActive(inst, 'DISCONNECTED')
  if (!prev || !(await hasFeature(inst.user_id, 'allow_number_health'))) return

  const phone = phoneLabel(inst)
  if (next.flagged && !prev.flagged) await raiseAlert({ userId: inst.user_id, instanceId: inst.id, kind: 'flagged', vars: { phone } })
  else if (!next.flagged && prev.flagged) await raiseAlert({ userId: inst.user_id, instanceId: inst.id, kind: 'unflagged', vars: { phone } })
  if (qualityDropped(prev.quality_rating, next.quality_rating)) {
    await raiseAlert({ userId: inst.user_id, instanceId: inst.id, kind: 'quality_drop', vars: { phone, quality: next.quality_rating || '', prev: prev.quality_rating || '' } })
  }
  if (prev.messaging_limit_tier && next.messaging_limit_tier && prev.messaging_limit_tier !== next.messaging_limit_tier) {
    const down = tierRank(next.messaging_limit_tier) < tierRank(prev.messaging_limit_tier)
    await raiseAlert({ userId: inst.user_id, instanceId: inst.id, kind: down ? 'tier_down' : 'tier_up', vars: { phone, tier: tierLabel(next.messaging_limit_tier) } })
  }
  const restrictedNow = ['RESTRICTED', 'BANNED'].includes(String(next.number_status)) || (!!next.restriction && !before)
  const restrictedBefore = ['RESTRICTED', 'BANNED'].includes(String(prev.number_status))
  if (restrictedNow && !restrictedBefore) {
    await raiseAlert({ userId: inst.user_id, instanceId: inst.id, kind: 'restricted', vars: { phone, detail: restrictionText(next.restriction, next.number_status) } })
  }
}

export function tierLabel(tier: string | null | undefined): string {
  const t = String(tier || '').replace(/^TIER_/, '')
  return t === 'UNLIMITED' ? '∞' : t
}

function restrictionText(r: Restriction | null | undefined, status: string | null): string {
  if (!r) return String(status || '').toLowerCase()
  const parts = [r.violation_type, r.restriction_type, r.ban_state, r.event].filter(Boolean).map(String)
  return parts.join(', ').toLowerCase().replace(/_/g, ' ') || String(status || '').toLowerCase()
}

/** Graph refresh for one Cloud API number. Records the error on the state row instead of throwing. */
export async function refreshCloudNumber(inst: Instance): Promise<{ ok: boolean; error?: string }> {
  if (!inst.phone_number_id || !inst.access_token) return { ok: false, error: 'not_cloud' }
  try {
    const h = await fetchPhoneHealth(String(inst.phone_number_id), String(inst.access_token))
    await applyCloudSnapshot(inst, {
      quality_rating: h.quality_rating, messaging_limit_tier: h.messaging_limit_tier, number_status: h.status,
      name_status: h.name_status, throughput_level: h.throughput_level, verified_name: h.verified_name,
    }, 'graph')
    return { ok: true }
  } catch (e) {
    const msg = e instanceof GraphError ? e.message : (e as Error)?.message || 'error'
    await supabaseAdmin().from('number_health_state').upsert({
      instance_id: inst.id, user_id: inst.user_id, last_checked_at: new Date().toISOString(), last_error: msg.slice(0, 300), updated_at: new Date().toISOString(),
    }, { onConflict: 'instance_id' }).then(() => {}, () => {})
    return { ok: false, error: msg }
  }
}

// ── Our own sending data ─────────────────────────────────────────────────────

/**
 * Different customers who got a template that this number started and that did
 * not fail, in the last 24 hours: what Meta counts against the limit. Answers
 * in an open conversation do not count. One-time codes have no message row.
 */
export async function recipients24h(db: Db, inst: Instance): Promise<number> {
  const since = new Date(Date.now() - 86400_000).toISOString()
  const seen = new Set<string>()
  for (let from = 0; from < 100_000; from += 1000) {
    const { data, error } = await db.from('messages').select('to_phone, contact_id')
      .eq('user_id', inst.user_id).eq('instance_id', inst.id).eq('direction', 'outbound').neq('status', 'failed').gte('created_at', since)
      .or('meta->>method.eq.template,meta->>template.not.is.null').order('id').range(from, from + 999)
    if (error) throw new Error(error.message)
    for (const r of data || []) { const k = String(r.to_phone || r.contact_id || ''); if (k) seen.add(k) }
    if (!data || data.length < 1000) break
  }
  for (let from = 0; from < 100_000; from += 1000) {
    const { data, error } = await db.from('otp_codes').select('phone').eq('user_id', inst.user_id).eq('instance_id', inst.id).gte('created_at', since)
      .in('delivery_status', ['sent', 'delivered', 'read']).order('id').range(from, from + 999)
    if (error) { if (isMissingDbObject(error)) break; throw new Error(error.message) }
    for (const r of data || []) seen.add(String(r.phone).replace(/\D/g, ''))
    if (!data || data.length < 1000) break
  }
  return seen.size
}

/** Bulk sends of a number since `since` that did not fail: the messages a warm-up plan limits. Answers and single messages do not count. */
export async function bulkSentSince(db: Db, userId: string, instanceId: string, since: Date): Promise<number> {
  const { count, error } = await db.from('messages').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).eq('instance_id', instanceId).eq('direction', 'outbound').neq('status', 'failed').gte('created_at', since.toISOString())
    .or(BULK_FILTER)
  if (error) throw new Error(error.message)
  const groups = await db.from('wa_group_messages').select('id', { count: 'exact', head: true })
    .eq('instance_id', instanceId).eq('direction', 'outbound').neq('status', 'failed').gte('created_at', since.toISOString())
  if (groups.error && !isMissingDbObject(groups.error)) throw new Error(groups.error.message)
  return (count || 0) + (groups.count || 0)
}
// Campaigns (also of the Wix app); auto campaigns (kind auto_…, lib/growth/auto-campaigns.ts); personal videos.
const BULK_FILTER = 'campaign_id.not.is.null,meta->>source.in.(campaign,auto_campaign,wix),meta->>growth.like.auto*,meta->>video_id.not.is.null'

/** 7-day sending stats of one number (WhatsApp Web score; also shown for Cloud numbers). */
export async function sendingStats(db: Db, inst: Instance): Promise<WebStats & { daily: Array<{ day: string; sent: number; failed: number }> }> {
  const since = new Date(Date.now() - 7 * 86400_000)
  const out: Array<{ contact_id: string | null; status: string | null; created_at: string }> = []
  for (let from = 0; from < 20_000; from += 1000) {
    const { data, error } = await db.from('messages').select('contact_id, status, created_at')
      .eq('user_id', inst.user_id).eq('instance_id', inst.id).eq('direction', 'outbound').gte('created_at', since.toISOString())
      .order('created_at').range(from, from + 999)
    if (error) throw new Error(error.message)
    out.push(...(data || []) as typeof out)
    if (!data || data.length < 1000) break
  }
  const recipients = new Set(out.map(r => r.contact_id).filter(Boolean) as string[])
  const byDay = new Map<string, { sent: number; failed: number }>()
  for (let i = 6; i >= 0; i--) byDay.set(new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10), { sent: 0, failed: 0 })
  let failed = 0
  for (const r of out) {
    const d = byDay.get(r.created_at.slice(0, 10)) || { sent: 0, failed: 0 }
    d.sent++
    if (r.status === 'failed') { d.failed++; failed++ }
    byDay.set(r.created_at.slice(0, 10), d)
  }
  let repliers = 0, blocks = 0
  const ids = Array.from(recipients)
  for (let i = 0; i < ids.length && i < 5000; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const [{ data: inbound }, { data: blocked }] = await Promise.all([
      db.from('messages').select('contact_id').eq('user_id', inst.user_id).eq('direction', 'inbound').gte('created_at', since.toISOString()).in('contact_id', chunk).limit(1000),
      db.from('contacts').select('id').eq('user_id', inst.user_id).in('id', chunk).or('opted_out.eq.true,is_blocked.eq.true').gte('updated_at', since.toISOString()).limit(1000),
    ])
    repliers += new Set((inbound || []).map(r => r.contact_id)).size
    blocks += (blocked || []).length
  }
  const { data: first } = await db.from('messages').select('created_at').eq('user_id', inst.user_id).eq('instance_id', inst.id).eq('direction', 'outbound').order('created_at').limit(1)
  const firstAt = first?.[0]?.created_at ? Date.parse(first[0].created_at) : null
  const daily = Array.from(byDay.entries()).map(([day, v]) => ({ day, ...v }))
  return {
    sent: out.length, failed, recipients: recipients.size, repliers, blocks,
    peakDay: Math.max(0, ...daily.map(d => d.sent)),
    ageDays: firstAt ? Math.floor((Date.now() - firstAt) / 86400_000) : null,
    daily,
  }
}

/** Recompute the WhatsApp Web score, store it and alert when it falls below the owner's threshold. */
export async function refreshWebNumber(inst: Instance): Promise<void> {
  const db = supabaseAdmin()
  const stats = await sendingStats(db, inst)
  const score = webHealthScore(stats)
  const prev = await loadState(db, inst.id)
  const now = new Date().toISOString()
  const { error } = await db.from('number_health_state').upsert({
    instance_id: inst.id, user_id: inst.user_id, web_score: score.score,
    web_stats: { ...stats, failureRate: score.failureRate, replyRate: score.replyRate, blockRate: score.blockRate, reasons: score.reasons },
    last_checked_at: now, updated_at: now,
  }, { onConflict: 'instance_id' })
  if (error) return
  if (prev?.web_score === null || prev?.web_score === undefined || Math.abs(Number(prev.web_score) - score.score) >= 5) {
    await db.from('number_health_events').insert({ user_id: inst.user_id, instance_id: inst.id, source: 'internal', web_score: score.score, details: { reasons: score.reasons } })
  }
  if (stats.sent >= 20 && (await hasFeature(inst.user_id, 'allow_number_health'))) {
    const settings = await loadSettings(inst.user_id)
    if (score.score < settings.web_score_alert) await raiseAlert({ userId: inst.user_id, instanceId: inst.id, kind: 'web_score', vars: { phone: phoneLabel(inst), score: score.score } })
  }
}

/** Cloud numbers: alert when the last 24h of unique recipients nears the tier limit. */
export async function checkLimitUsage(inst: Instance, tier: string | null): Promise<number | null> {
  if (!tier) return null
  const db = supabaseAdmin()
  const sent = await recipients24h(db, inst)
  const pct = limitUsagePct(sent, tier)
  if (pct === null) return null
  const settings = await loadSettings(inst.user_id)
  if (pct >= settings.limit_alert_pct && (await hasFeature(inst.user_id, 'allow_number_health'))) {
    await raiseAlert({ userId: inst.user_id, instanceId: inst.id, kind: 'limit_near', vars: { phone: phoneLabel(inst), pct, tier: tierLabel(tier) } })
  }
  return pct
}

/** Warm-up plans whose days are over become "completed". */
async function finishWarmups(db: Db): Promise<void> {
  const { data, error } = await db.from('number_warmup_plans').select('id, user_id, start_date, days, status').eq('status', 'active')
    .lt('start_date', new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10)).order('start_date').limit(1000)
  if (error) { if (!isMissingDbObject(error)) console.error('[number-health] warm-up plans not read:', error.message); return }
  const zones = new Map<string, string>()
  for (const p of (data || []) as Array<WarmupPlan & { id: string; user_id: string }>) {
    if (!zones.has(p.user_id)) zones.set(p.user_id, await ownerTz(db, p.user_id))
    if (warmupStatus(p, dayKeyInTz(new Date(), zones.get(p.user_id)!)) !== 'completed') continue
    await db.from('number_warmup_plans').update({ status: 'completed', updated_at: new Date().toISOString() }).eq('id', p.id).eq('status', 'active')
  }
}

/** Hourly cron: every connected number of accounts with number health on the plan (oldest check first). */
export async function runHealthCron(limit = 150, budgetMs = 20_000): Promise<{ checked: number; errors: number }> {
  const started = Date.now()
  const db = supabaseAdmin()
  const rows = await selectAll<any>(db.from('whatsapp_instances').select('*').in('status', ['connected', 'active', 'open', 'ready']).order('id'), 20000)
  await finishWarmups(db)
  const states = await selectAll<{ instance_id: string; last_checked_at: string | null }>(db.from('number_health_state').select('instance_id, last_checked_at').order('instance_id'), 20000)
  const last = new Map(states.map(s => [s.instance_id, s.last_checked_at ? Date.parse(s.last_checked_at) : 0]))
  const ordered = rows.sort((a, b) => (last.get(a.id) || 0) - (last.get(b.id) || 0))
  const allowed = new Map<string, boolean>()
  let checked = 0, errors = 0
  for (const inst of ordered) {
    if (checked >= limit || Date.now() - started > budgetMs) break
    if (!allowed.has(inst.user_id)) allowed.set(inst.user_id, await hasFeature(inst.user_id, 'allow_number_health'))
    if (!allowed.get(inst.user_id)) continue
    // Checked within the last 50 minutes (e.g. by "Refresh now"): skip.
    if ((last.get(inst.id) || 0) > Date.now() - 50 * 60_000) continue
    checked++
    try {
      if (isWebInstance(inst)) await refreshWebNumber(inst)
      else {
        const r = await refreshCloudNumber(inst)
        if (!r.ok) errors++
        else {
          const st = await loadState(db, inst.id)
          await checkLimitUsage(inst, st?.messaging_limit_tier || null)
        }
      }
    } catch (e) {
      errors++
      console.error(`[number-health] check failed for ${inst.id}:`, (e as Error)?.message)
    }
  }
  return { checked, errors }
}
