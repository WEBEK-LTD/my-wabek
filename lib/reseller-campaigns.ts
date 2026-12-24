// Reseller → referred-customers WhatsApp campaigns: resumable sending.
//
// The campaign row stores its recipients (target_user_ids) and a cursor
// (migration 043). Each run sends a bounded batch under a short lock
// (locked_until), advances the cursor and counts sent / failed separately.
// Runs come from the reseller's open page (POST action=continue) and from the
// cron (/api/reseller/campaigns-run, every minute), so a campaign finishes
// even when nobody keeps the page open, and scheduled ones start on time.
import { supabaseAdmin } from './supabase'
import { isAccountSuspended } from './account-state'
import { isMissingDbObject } from './db-compat'
import { smartSend, smartSendWAWeb } from './wa-smart-send'
import { cleanTemplateParam } from './campaign-templates'
import { insertCodedNotification } from './notification-codes'

type DB = ReturnType<typeof supabaseAdmin>

/** Time spent sending per run (stays well inside a serverless function timeout). */
const RUN_BUDGET_MS = 8_000
const LOCK_SECONDS = 30
/** The number is offline: look again after a minute, give up after a day. */
const OFFLINE_RETRY_MS = 60_000
export const OFFLINE_LIMIT_MS = 24 * 3600_000
/** The number itself could not send (not this one customer). */
const OFFLINE_CODES = new Set(['wa_web_disconnected', 'wa_web_unreachable', '190'])

export interface CampaignRow {
  id: string
  reseller_id: string
  instance_id: string | null
  message: string
  status: string
  target_count: number
  sent_count: number
  failed_count?: number
  cursor?: number
  delay_seconds?: number
  target_user_ids?: string[] | null
  scheduled_at?: string | null
  offline_since?: string | null
}

export function isResumableSchemaError(err: unknown): boolean {
  return isMissingDbObject(err)
}

/** Takes the run lock; returns the fresh row, or null when another run holds it / nothing to do. */
async function claim(db: DB, id: string): Promise<CampaignRow | null> {
  const now = new Date()
  const until = new Date(now.getTime() + LOCK_SECONDS * 1000).toISOString()
  const { data, error } = await db.from('reseller_campaigns')
    .update({ locked_until: until })
    .eq('id', id)
    .in('status', ['sending', 'scheduled'])
    .or(`locked_until.is.null,locked_until.lt."${now.toISOString()}"`)
    .select('*')
  if (error) {
    console.error('[reseller-campaigns] claim failed:', error.message)
    return null
  }
  return (data?.[0] as CampaignRow | undefined) || null
}

async function sendOne(resellerId: string, inst: Record<string, any>, phone: string, text: string, name: string): Promise<'sent' | 'failed' | 'offline'> {
  try {
    const r = inst.instance_type === 'wa_web'
      ? await smartSendWAWeb({ userId: resellerId, instanceId: inst.id, to: phone, text, source: 'campaign' })
      : await smartSend({
          userId: resellerId, instanceId: inst.id, phoneNumberId: inst.phone_number_id, accessToken: inst.access_token,
          to: phone, text, forceTemplate: false, source: 'campaign',
          // Outside the 24h window: the marketing template carries this text
          templateKey: 'MARKETING',
          templateComponents: [{ type: 'body', parameters: [
            { type: 'text', parameter_name: 'customer_name', text: cleanTemplateParam(name || 'Customer') },
            { type: 'text', parameter_name: 'offer_details', text: cleanTemplateParam(text) },
          ] }],
        })
    if (!r.error && !r.blocked) return 'sent'
    return OFFLINE_CODES.has(String(r.errorCode || '')) ? 'offline' : 'failed'
  } catch (e) {
    console.error('[reseller-campaigns] send error:', (e as Error)?.message)
    return 'failed'
  }
}

/**
 * Sends the next batch of one campaign. Returns the campaign's state after
 * the run (or null when it could not be claimed).
 */
export async function runResellerCampaign(campaignId: string): Promise<CampaignRow | null> {
  const db = supabaseAdmin()
  const row = await claim(db, campaignId)
  if (!row) return null

  const nowIso = new Date().toISOString()
  if (row.status === 'scheduled') {
    if (row.scheduled_at && new Date(row.scheduled_at) > new Date()) {
      await db.from('reseller_campaigns').update({ locked_until: null }).eq('id', row.id)
      return row
    }
    row.status = 'sending'
    await db.from('reseller_campaigns').update({ status: 'sending', started_at: nowIso }).eq('id', row.id)
  }

  const finish = async (patch: Record<string, unknown>, lockedUntil: number | null = null) => {
    const { error } = await db.from('reseller_campaigns').update({ ...patch, locked_until: lockedUntil ? new Date(lockedUntil).toISOString() : null }).eq('id', row.id)
    if (error) console.error('[reseller-campaigns] update failed:', error.message)
    return { ...row, ...patch } as CampaignRow
  }

  if (await isAccountSuspended(row.reseller_id)) return finish({ status: 'failed', error: 'account_suspended', completed_at: nowIso })

  const ids = Array.isArray(row.target_user_ids) ? row.target_user_ids : []
  let cursor = Math.max(0, row.cursor || 0)
  let sent = row.sent_count || 0
  let failed = row.failed_count || 0

  // The sending number must still belong to the reseller and be connected.
  const { data: inst } = row.instance_id
    ? await db.from('whatsapp_instances')
        .select('id, user_id, phone_number_id, access_token, instance_type, type, status')
        .eq('id', row.instance_id).eq('user_id', row.reseller_id).maybeSingle()
    : { data: null }
  if (!inst) return finish({ status: 'failed', error: 'instance_not_connected', completed_at: nowIso })
  // Numbers drop and come back several times a day: wait for it, up to a day.
  const offline = async (progress: Record<string, unknown> = {}) => {
    const since = row.offline_since || new Date().toISOString()
    if (Date.now() - Date.parse(since) < OFFLINE_LIMIT_MS) return finish({ ...progress, offline_since: since }, Date.now() + OFFLINE_RETRY_MS)
    const ended = await finish({ ...progress, status: 'failed', error: 'instance_not_connected', completed_at: nowIso })
    await insertCodedNotification({
      userId: row.reseller_id, type: 'warning', code: 'reseller_campaign_stopped', link: '/dashboard/reseller?tab=campaigns',
      params: { sent: String(ended.sent_count || 0), total: String(row.target_count) },
      title: 'Campaign stopped', body: `Your number was offline for a day. ${ended.sent_count || 0} of ${row.target_count} messages were sent. Connect it and press Resume.`,
    })
    return ended
  }
  if (inst.status !== 'connected') return offline()

  const delayMs = Math.min(Math.max(Number(row.delay_seconds) || 3, 1), 60) * 1000
  const started = Date.now()
  let lastSentAt = 0

  while (cursor < ids.length && Date.now() - started < RUN_BUDGET_MS) {
    const userId = ids[cursor]
    // Recipient must still be an active referral of this reseller.
    const { data: ref } = await db.from('reseller_referrals').select('id')
      .eq('reseller_id', row.reseller_id).eq('referred_user_id', userId).eq('status', 'active').maybeSingle()
    const { data: u } = ref
      ? await db.from('users').select('id, name, phone, is_active').eq('id', userId).maybeSingle()
      : { data: null }
    if (u && u.is_active !== false && u.phone) {
      const text = row.message
        .replace(/\{\{name\}\}/g, u.name || '')
        .replace(/\{\{phone\}\}/g, u.phone || '')
      const r = await sendOne(row.reseller_id, inst, u.phone, text, u.name || '')
      if (r === 'offline') return offline({ cursor, sent_count: sent, failed_count: failed })
      if (r === 'sent') sent++
      else failed++
      cursor++
      lastSentAt = Date.now()
      // Progress after every message: a crash never resends what was sent.
      const { error } = await db.from('reseller_campaigns').update({
        cursor, sent_count: sent, failed_count: failed, offline_since: null,
        locked_until: new Date(Date.now() + LOCK_SECONDS * 1000).toISOString(),
      }).eq('id', row.id)
      if (error) {
        console.error('[reseller-campaigns] progress update failed:', error.message)
        break
      }
      if (cursor < ids.length && Date.now() - started + delayMs < RUN_BUDGET_MS) {
        await new Promise(r => setTimeout(r, delayMs))
      } else {
        break
      }
    } else {
      // No longer a recipient (left, suspended, no phone): skip it.
      failed++
      cursor++
    }
  }

  if (cursor >= ids.length) {
    return finish({ cursor, sent_count: sent, failed_count: failed, status: sent > 0 || ids.length === 0 ? 'completed' : 'failed', completed_at: new Date().toISOString() })
  }
  // The pause between two messages also counts between two batches.
  return finish({ cursor, sent_count: sent, failed_count: failed }, lastSentAt ? lastSentAt + delayMs : null)
}

/** Continue a campaign that stopped because its number was offline. */
export async function resumeResellerCampaign(resellerId: string, id: string): Promise<'ok' | 'not_resumable' | 'instance_not_connected'> {
  const db = supabaseAdmin()
  const { data: c, error } = await db.from('reseller_campaigns').select('*').eq('id', id).eq('reseller_id', resellerId).maybeSingle()
  if (error) throw error
  if (!c || !canResume(c as CampaignRow)) return 'not_resumable'
  const { data: inst } = await db.from('whatsapp_instances').select('status').eq('id', c.instance_id).eq('user_id', resellerId).maybeSingle()
  if (inst?.status !== 'connected') return 'instance_not_connected'
  const { error: uErr } = await db.from('reseller_campaigns').update({ status: 'sending', error: null, completed_at: null, offline_since: null, locked_until: null })
    .eq('id', id).eq('status', 'failed')
  if (uErr) throw uErr
  return 'ok'
}

export const canResume = (c: Pick<CampaignRow, 'status' | 'cursor' | 'target_count' | 'instance_id'> & { error?: string | null }) =>
  c.status === 'failed' && c.error === 'instance_not_connected' && !!c.instance_id && (c.cursor || 0) < c.target_count

/** Cron: start due scheduled campaigns and continue unfinished ones. */
export async function runDueResellerCampaigns(maxCampaigns = 5): Promise<{ processed: number }> {
  const db = supabaseAdmin()
  const now = new Date().toISOString()
  const { data, error } = await db.from('reseller_campaigns')
    .select('id')
    .or(`status.eq.sending,and(status.eq.scheduled,scheduled_at.lte."${now}")`)
    .or(`locked_until.is.null,locked_until.lt."${now}"`)
    .order('locked_until', { ascending: true, nullsFirst: true })
    .limit(maxCampaigns)
  if (error) {
    if (!isMissingDbObject(error)) console.error('[reseller-campaigns] due lookup failed:', error.message)
    return { processed: 0 }
  }
  // In parallel: each run has its own ~8 s budget, so the cron call stays short.
  const results = await Promise.all((data || []).map(c => runResellerCampaign(c.id).catch(e => {
    console.error('[reseller-campaigns] run failed:', (e as Error)?.message)
    return null
  })))
  return { processed: results.filter(Boolean).length }
}
