// Tells the subscribers of the status page about an incident: one e-mail per
// person, in the language they subscribed in, with a link to stop.
// queueStatusMail() notes the mailing on the incident; runStatusMails() sends
// it in small groups and goes on where the last run stopped
// (POST /api/status/notify, every 5 minutes and right after a change).
import { createHmac, randomUUID } from 'crypto'
import { supabaseAdmin } from './supabase'
import { getJwtSecret, safeEqual, escapeHtml } from './security'
import { appBaseUrl, normalizeEmailLang, openMailer, type EmailLang, type MailResult } from './email'
import { renderEmail, incidentStatusLabel } from './email-templates'

const GROUP = 5
const LEASE_MS = 60_000
/** A mail server that is down or refuses the login: tried again for this long. */
const GIVE_UP_MS = 6 * 3600_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ── The link to stop ─────────────────────────────────────────────────────────

function signature(id: string): string | null {
  const secret = getJwtSecret()
  return secret ? createHmac('sha256', secret).update(`wabek-status-unsubscribe-v1:${id}`).digest('base64url') : null
}

export function statusStopToken(subscriberId: string): string | null {
  const sig = signature(subscriberId)
  return sig && `${subscriberId}.${sig}`
}

/** The subscriber a token belongs to; null = not one of our links. */
export function readStatusStopToken(token: unknown): string | null {
  if (typeof token !== 'string') return null
  const [id, sig] = token.split('.')
  const expected = UUID.test(id) ? signature(id) : null
  return expected && safeEqual(sig, expected) ? id : null
}

// ── The mailing ──────────────────────────────────────────────────────────────

const confirmed = () => supabaseAdmin().from('status_subscribers')

/** Starts telling everybody. A mailing still under way for this incident is replaced: the newer news counts. */
export async function queueStatusMail(incidentId: string, change: 'created' | 'updated'): Promise<{ total: number }> {
  const { count, error } = await confirmed().select('id', { count: 'exact', head: true }).eq('type', 'email').not('confirmed_at', 'is', null)
  if (error) throw new Error(error.message)
  const total = count || 0
  const now = new Date().toISOString()
  const { error: upErr } = await supabaseAdmin().from('status_incidents').update({
    notify_change: change, notify_run: randomUUID(), notify_after: null, notify_total: total, notify_sent: 0, notify_failed: 0,
    notify_started_at: now, notify_finished_at: total ? null : now, notify_lease: null,
  }).eq('id', incidentId)
  if (upErr) throw new Error(upErr.message)
  return { total }
}

interface Mailing {
  id: string; title: string; status: string; duration: string | null; incident_date: string | null
  notify_change: string; notify_run: string; notify_after: string | null; notify_sent: number; notify_failed: number; notify_started_at: string
}
const COLUMNS = 'id, title, status, duration, incident_date, notify_change, notify_run, notify_after, notify_sent, notify_failed, notify_started_at'
/** Stands in for the personal link while the text of a language is made once. */
const LINK = 'https://link.invalid/stop'

export async function runStatusMails(opts: { budgetMs: number; now?: number }): Promise<{ sent: number; failed: number; more: boolean }> {
  const db = supabaseAdmin()
  const started = Date.now()
  const now = () => (opts.now ?? started) + (Date.now() - started)
  const out = { sent: 0, failed: 0, more: false }

  const { data: open, error } = await db.from('status_incidents').select('id').not('notify_run', 'is', null).is('notify_finished_at', null)
    .order('notify_started_at').limit(20)
  if (error) throw new Error(error.message)
  if (!open?.length) return out

  const mailer = await openMailer()
  try {
    for (const { id } of open) {
      // Only one run works on an incident at a time.
      const { data: taken, error: takeErr } = await db.from('status_incidents').update({ notify_lease: new Date(now() + LEASE_MS).toISOString() })
        .eq('id', id).is('notify_finished_at', null).or(`notify_lease.is.null,notify_lease.lt.${new Date(now()).toISOString()}`).select(COLUMNS).maybeSingle()
      if (takeErr) throw new Error(takeErr.message)
      if (!taken) continue
      const m = taken as unknown as Mailing
      /** false = a newer change has replaced this mailing. */
      const save = async (fields: Record<string, unknown>) => {
        const { data, error: e } = await db.from('status_incidents').update(fields).eq('id', m.id).eq('notify_run', m.notify_run).select('id')
        if (e) throw new Error(e.message)
        return !!data?.length
      }
      const texts = new Map<EmailLang, Awaited<ReturnType<typeof renderEmail>>>()
      const textFor = async (lang: EmailLang) => {
        const known = texts.get(lang)
        if (known) return known
        const made = await renderEmail(m.notify_change === 'created' ? 'incident_created' : 'incident_updated', lang, {
          incident_title: String(m.title || '').replace(/[\r\n]+/g, ' ').slice(0, 200),
          status: incidentStatusLabel(m.status, lang), date: m.incident_date || '', duration: m.duration || '',
          url: `${appBaseUrl()}/status`,
        }, { stopUrl: LINK })
        texts.set(lang, made)
        return made
      }

      for (;;) {
        if (Date.now() - started > opts.budgetMs) { out.more = true; await save({ notify_lease: null }); return out }
        let q = confirmed().select('id, value, language').eq('type', 'email').not('confirmed_at', 'is', null).order('id').limit(GROUP)
        if (m.notify_after) q = q.gt('id', m.notify_after)
        const { data: people, error: pErr } = await q
        if (pErr) throw new Error(pErr.message)
        if (!people?.length) { await save({ notify_finished_at: new Date(now()).toISOString(), notify_lease: null }); break }

        // The position is noted before sending: a run that dies in between tells nobody twice.
        const before = m.notify_after
        m.notify_after = people[people.length - 1].id as string
        if (!(await save({ notify_after: m.notify_after, notify_lease: new Date(now() + LEASE_MS).toISOString() }))) break

        const results: MailResult[] = await Promise.all(people.map(async p => {
          if (!mailer) return 'down' as const
          const mail = await textFor(normalizeEmailLang(p.language))
          const token = statusStopToken(p.id as string)
          const page = token ? `${appBaseUrl()}/status?unsubscribe=${token}` : `${appBaseUrl()}/status`
          return mailer.send({
            to: p.value as string, subject: mail.subject,
            html: mail.html.split(LINK).join(escapeHtml(page)), text: mail.text.split(LINK).join(page),
            headers: token ? {
              'List-Unsubscribe': `<${appBaseUrl()}/api/status/subscribe?unsubscribe=${token}>`,
              'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            } : undefined,
          })
        }))

        if (results.every(r => r === 'down') && now() - Date.parse(m.notify_started_at) < GIVE_UP_MS) {
          // The mail server itself does not answer: the same people again with the next run.
          await save({ notify_after: before, notify_lease: null })
          return out
        }
        const sent = results.filter(r => r === 'sent').length
        m.notify_sent += sent; m.notify_failed += results.length - sent
        out.sent += sent; out.failed += results.length - sent
        if (!(await save({ notify_sent: m.notify_sent, notify_failed: m.notify_failed }))) break
      }
    }
  } finally {
    mailer?.close()
  }
  return out
}
