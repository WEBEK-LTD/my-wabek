// Email marketing: starts due campaigns and sends them (cron every 5 minutes,
// and right after a run that left work). Server-side only.
//
// A campaign goes out in small rounds. Before each round the campaign, the
// suppression list and the contacts are read again, so a stopped campaign and a
// customer who has just unsubscribed get nothing more. When one of them cannot
// be read, the round goes back to the queue: nothing is sent unchecked.
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { getChPlan } from '@/lib/channels/plan'
import { openMailer, sendLanes, type SendResult } from '@/lib/channels/email-transport'
import { emailErrorCode } from '@/lib/message-logs/reasons'
import { takeTurns, timeShare } from '@/lib/take-turns'
import { withTimeout } from '@/lib/raw-body'
import { cleanBlocks, extractLinks } from './blocks'
import { batchSize, nextRetry, REFUSED, remainingThisMonth, WAIT } from './core'
import {
  buildMessage, loadSettings, providerOf, readyToSend, resolveAudience, SegmentGone, sentThisMonth, type CampaignRow, type DB,
} from './server'

const ROUND = 10             // emails between two looks at the campaign and the lists
const TIME_BUDGET_MS = 17000 // no new round after this; the route may run 26 s
const SEND_TIMEOUT_MS = 7000
const START_WITHIN_MS = 6000 // storing a big audience needs most of a run
const LANES = 4              // campaigns at the same time
const LOCK_MS = 45000
const WAIT_MS = 15 * 60_000  // the provider's limit is reached, or it cannot be reached
const GIVE_UP_MS = 5 * 86400_000

interface Claimed { id: string; email: string; name: string | null; contact_id: string | null; attempts: number }
export interface EmailRun { started: number; sent: number; failed: number; completed: number; paused: number; more: boolean }

const iso = (ms = Date.now()) => new Date(ms).toISOString()

/** The result of one email. A second try: a row left on "sending" would be sent again later. */
async function saveResult(db: DB, id: string, patch: Record<string, unknown>) {
  const write = () => db.from('email_mkt_recipients').update({ ...patch, updated_at: iso() }).eq('id', id)
  const { error } = await write()
  if (!error) return
  const again = await write()
  if (again.error) console.error('[email-marketing] result not stored:', again.error.message)
}

async function failCampaign(db: DB, id: string, reason: string) {
  await db.from('email_mkt_campaigns').update({ status: 'failed', last_error: reason, completed_at: iso(), updated_at: iso(), locked_until: null })
    .eq('id', id).in('status', ['sending', 'paused_limit'])
}

/** Rows that were taken but not sent wait again, as if they had not been taken. */
async function giveBack(db: DB, rows: Claimed[]) {
  const byTries = new Map<number, string[]>()
  for (const r of rows) byTries.set(r.attempts, [...(byTries.get(r.attempts) || []), r.id])
  for (const [attempts, ids] of Array.from(byTries.entries())) {
    const { error } = await db.from('email_mkt_recipients').update({ status: 'queued', attempts: Math.max(0, attempts - 1), updated_at: iso() }).in('id', ids).eq('status', 'sending')
    if (error) console.error('[email-marketing] rows not given back:', error.message)
  }
}

/** Stores the audience of a campaign that is starting. A run cut off here does it again: every address is stored once. */
async function storeAudience(db: DB, c: CampaignRow): Promise<number> {
  const people = await resolveAudience(db, c.user_id, c.audience, { mustExist: true })
  for (let i = 0; i < people.length; i += 500) {
    const rows = people.slice(i, i + 500).map(p => ({ user_id: c.user_id, campaign_id: c.id, contact_id: p.contact_id, email: p.email, name: p.name }))
    const { error } = await db.from('email_mkt_recipients').upsert(rows, { onConflict: 'campaign_id,email', ignoreDuplicates: true })
    if (error) throw error
  }
  const { count, error } = await db.from('email_mkt_recipients').select('id', { count: 'exact', head: true }).eq('campaign_id', c.id)
  if (error) throw error
  const total = count || 0
  const { error: cErr } = await db.from('email_mkt_campaigns').update({ total, enqueued_at: iso(), updated_at: iso() }).eq('id', c.id)
  if (cErr) throw cErr
  return total
}

/** Campaign still sending? And who of these may no longer be written to. Throws when it cannot be read. */
async function checkRound(db: DB, c: CampaignRow, rows: Claimed[]): Promise<{ status: string; skip: Map<string, string> }> {
  const contacts = rows.map(r => r.contact_id).filter((x): x is string => !!x)
  const [now, sup, people] = await Promise.all([
    db.from('email_mkt_campaigns').select('status, deleted_at').eq('id', c.id).maybeSingle(),
    db.from('email_mkt_suppressions').select('email').eq('user_id', c.user_id).in('email', rows.map(r => r.email)),
    contacts.length ? db.from('contacts').select('id, opted_out, is_blocked').eq('user_id', c.user_id).in('id', contacts) : Promise.resolve({ data: [], error: null }),
  ])
  const error = now.error || sup.error || people.error
  if (error) throw error
  const blocked = new Set((sup.data || []).map(x => String(x.email).toLowerCase()))
  const out = new Set(((people.data || []) as { id: string; opted_out: boolean | null; is_blocked: boolean | null }[]).filter(p => p.opted_out || p.is_blocked).map(p => p.id))
  const skip = new Map<string, string>()
  for (const r of rows) {
    if (blocked.has(r.email)) skip.set(r.id, 'suppressed')
    else if (r.contact_id && out.has(r.contact_id)) skip.set(r.id, 'opted_out')
  }
  return { status: !now.data || now.data.deleted_at ? 'cancelled' : String(now.data.status), skip }
}

export async function runEmailMarketing(): Promise<EmailRun> {
  const db = supabaseAdmin()
  const t0 = Date.now()
  const left = () => TIME_BUDGET_MS - (Date.now() - t0)
  const out: EmailRun = { started: 0, sent: 0, failed: 0, completed: 0, paused: 0, more: false }

  // 1. Due scheduled campaigns → sending (the claim is atomic on status).
  const { data: due, error: dueErr } = await db.from('email_mkt_campaigns').select('id, blocks')
    .eq('status', 'scheduled').lte('scheduled_at', iso()).order('scheduled_at').limit(50)
  if (dueErr) throw dueErr
  for (const c of (due || []) as Pick<CampaignRow, 'id' | 'blocks'>[]) {
    const { data: claimed, error } = await db.from('email_mkt_campaigns')
      .update({ status: 'sending', started_at: iso(), updated_at: iso(), enqueued_at: null, last_error: null, link_urls: extractLinks(cleanBlocks(c.blocks)) })
      .eq('id', c.id).eq('status', 'scheduled').select('id')
    if (error) throw error
    if (claimed?.length) out.started++
  }
  // Rows a stopped campaign still had in hand.
  const swept = await db.rpc('email_mkt_sweep_cancelled')
  if (swept.error) console.warn('[email-marketing] sweep:', swept.error.message)

  // 2. Send. The campaign left alone the longest goes first, accounts take turns, each campaign
  //    gets a share of the time. Those waiting for next month's allowance come last.
  const waiting = (status: string, limit: number) => db.from('email_mkt_campaigns').select('*').eq('status', status)
    .or(`locked_until.is.null,locked_until.lt.${iso()}`)
    .order('last_run_at', { ascending: true, nullsFirst: true }).order('started_at').limit(limit)
  const [sending, paused] = await Promise.all([waiting('sending', 60), waiting('paused_limit', 20)])
  if (sending.error) throw sending.error
  if (paused.error) throw paused.error
  const first = takeTurns((sending.data || []) as CampaignRow[], c => c.user_id)
  const queue = [...first, ...((paused.data || []) as CampaignRow[])]
  const PAUSED_MS = queue.length > first.length ? 2000 : 0 // kept for looking at the paused ones

  // One allowance per account for the whole run (several campaigns may share it).
  const allowance = new Map<string, Promise<{ left: number }>>()
  const allowanceOf = (userId: string, limit: number) => {
    let a = allowance.get(userId)
    if (!a) { a = sentThisMonth(db, userId).then(used => ({ left: remainingThisMonth(limit, used) })); allowance.set(userId, a) }
    return a
  }

  const work = async (c: CampaignRow, until: number): Promise<void> => {
    const { data: mine, error: lErr } = await db.from('email_mkt_campaigns').update({ last_run_at: iso(), locked_until: iso(Date.now() + LOCK_MS) })
      .eq('id', c.id).in('status', ['sending', 'paused_limit']).or(`locked_until.is.null,locked_until.lt.${iso()}`).select('id')
    if (lErr) throw lErr
    if (!mine?.length) return // another run has it, or it was stopped
    let lock: string | null = null // when the next run may take it
    try {
      const plan = await getChPlan(c.user_id)
      if (await isAccountSuspended(c.user_id)) return await failCampaign(db, c.id, 'account_suspended')
      if (!plan.features.allow_email_marketing) return await failCampaign(db, c.id, 'plan_feature')
      const s = await loadSettings(db, c.user_id)
      const provider = providerOf(s)
      if (!s || !provider || !readyToSend(s)) return await failCampaign(db, c.id, 'not_configured')

      if (!c.enqueued_at) {
        if (Date.now() - t0 > START_WITHIN_MS) { out.more = true; return }
        try {
          if (!(await storeAudience(db, c))) return await failCampaign(db, c.id, 'no_recipients')
        } catch (e) {
          if (e instanceof SegmentGone) return await failCampaign(db, c.id, 'segment_missing')
          // Tried again by the next runs; after an hour somebody has to look at it.
          console.error('[email-marketing] audience not stored:', (e as Error)?.message)
          if (Date.now() - Date.parse(c.started_at || iso()) > 3600_000) await failCampaign(db, c.id, 'start_failed')
          return
        }
      }

      const month = await allowanceOf(c.user_id, plan.limits.max_email_sends_month)
      if (c.status === 'paused_limit' && month.left > 0) {
        // Cancelled or deleted in between: leave it.
        const { data: on, error } = await db.from('email_mkt_campaigns').update({ status: 'sending', updated_at: iso() }).eq('id', c.id).eq('status', 'paused_limit').select('id')
        if (error) throw error
        if (!on?.length) return
      }

      const mailer = openMailer(provider, { timeoutMs: SEND_TIMEOUT_MS })
      let noted = c.last_error
      let empty = false
      try {
        while (Date.now() < until) {
          const n = batchSize(month.left, ROUND)
          if (!n) break
          const { data, error } = await db.rpc('email_mkt_claim_batch', { p_campaign: c.id, p_limit: n })
          if (error) throw error
          const rows = (data || []) as Claimed[]
          if (!rows.length) { empty = true; break }
          let round
          try { round = await checkRound(db, c, rows) } catch (e) { await giveBack(db, rows); throw e }
          if (round.status !== 'sending') {
            if (round.status === 'cancelled') await db.from('email_mkt_recipients').update({ status: 'skipped', error: 'cancelled', updated_at: iso() }).in('id', rows.map(r => r.id)).eq('status', 'sending')
            else await giveBack(db, rows)
            return
          }
          const go = rows.filter(r => !round.skip.has(r.id))
          await Promise.all(rows.filter(r => round.skip.has(r.id)).map(r => saveResult(db, r.id, { status: 'skipped', error: round.skip.get(r.id), error_code: round.skip.get(r.id) })))

          month.left -= go.length
          const todo = go.slice(), back: Claimed[] = []
          let stop: { code: string; wait: boolean } | null = null
          let sent = 0
          await Promise.all(Array.from({ length: Math.min(sendLanes(provider.provider), todo.length) }, async () => {
            for (let r = todo.shift(); r; r = todo.shift()) {
              if (stop || Date.now() > until) { back.push(r); continue }
              const mail = buildMessage(c, s, { id: r.id, email: r.email, name: r.name })
              const res = await withTimeout<SendResult>(mailer.send(mail, mail.fromName), SEND_TIMEOUT_MS + 500, { ok: false, error: 'provider_timeout' })
              if (res.ok) {
                sent++
                await saveResult(db, r.id, { status: 'sent', sent_at: iso(), provider_message_id: res.providerMessageId, error: null, error_code: null })
                continue
              }
              const code = emailErrorCode(res.error)
              if (REFUSED.has(code) || WAIT.has(code)) {
                stop = { code, wait: WAIT.has(code) }
                // No answer in time: it may have gone out, so this one counts as a try.
                if (res.error !== 'provider_timeout') { back.push(r); continue }
              }
              const retryAt = res.permanent ? null : nextRetry(r.attempts)
              await saveResult(db, r.id, retryAt
                ? { status: 'queued', next_attempt_at: retryAt.toISOString(), error: res.error, error_code: code }
                : { status: 'failed', error: res.error, error_code: code })
              if (!retryAt) out.failed++
            }
          }))
          month.left += go.length - sent
          out.sent += sent
          if (back.length) await giveBack(db, back)
          const halt = stop as { code: string; wait: boolean } | null
          if (halt) {
            const old = Date.now() - Date.parse(c.started_at || iso()) > GIVE_UP_MS
            if (!halt.wait || (old && !sent)) return await failCampaign(db, c.id, halt.code)
            // The page says what it is waiting for.
            lock = iso(Date.now() + WAIT_MS)
            await db.from('email_mkt_campaigns').update({ last_error: halt.code, updated_at: iso() }).eq('id', c.id).eq('status', 'sending')
            return
          }
          if (sent && noted) { noted = null; await db.from('email_mkt_campaigns').update({ last_error: null }).eq('id', c.id).eq('status', 'sending') }
          await db.from('email_mkt_campaigns').update({ locked_until: iso(Date.now() + LOCK_MS) }).eq('id', c.id)
        }
      } finally { mailer.close() }

      if (!empty) {
        if (month.left > 0) { out.more = true; return }
        const { data: off } = await db.from('email_mkt_campaigns').update({ status: 'paused_limit', updated_at: iso() }).eq('id', c.id).eq('status', 'sending').select('id')
        if (off?.length) out.paused++
      }
      // Done when nothing is waiting any more (also when the allowance ended with the last email).
      const open = () => db.from('email_mkt_recipients').select('id', { count: 'exact', head: true }).eq('campaign_id', c.id)
      const [wait, done] = await Promise.all([open().in('status', ['queued', 'sending']), open().not('sent_at', 'is', null)])
      if (wait.error || done.error) throw wait.error || done.error
      if (!wait.count) {
        const end = done.count ? { status: 'sent', last_error: null } : { status: 'failed', last_error: 'nothing_sent' }
        const { data: closed } = await db.from('email_mkt_campaigns').update({ ...end, completed_at: iso(), updated_at: iso() }).eq('id', c.id).in('status', ['sending', 'paused_limit']).select('id')
        if (closed?.length) out.completed++
      }
    } finally {
      await db.from('email_mkt_campaigns').update({ locked_until: lock }).eq('id', c.id)
    }
  }

  let at = 0
  await Promise.all(Array.from({ length: Math.min(LANES, queue.length) }, async () => {
    while (at < queue.length) {
      const i = at++
      const isPaused = i >= first.length
      const time = left() - (isPaused ? 0 : PAUSED_MS)
      if (time <= 0) { if (!isPaused) out.more = true; continue }
      const until = Date.now() + (isPaused ? time : timeShare(time, Math.ceil((first.length - i) / LANES)))
      try { await work(queue[i], until) } catch (e) { console.error('[email-marketing] campaign run failed:', (e as Error)?.message) }
    }
  }))
  return out
}
