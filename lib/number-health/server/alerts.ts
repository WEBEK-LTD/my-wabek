// Number health / budget alerts: in-app notification (owner + team members
// with the send_quality section), email to the owner, push to the mobile app.
// One alert per (number, kind) per cooldown window; every alert is recorded in
// number_health_alerts (shown on the Number health page).
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { translate } from '@/lib/i18n-local'
import { teamAudience } from '@/lib/team-recipients'
import { sendMobilePush, PUSH_LOCALES } from '@/lib/mobile-push'
import { appBaseUrl, emailLayout, emailParagraph, normalizeEmailLang, resolveEmailBrand, sendEmail } from '@/lib/email'
import { getSetting } from '@/lib/settings'
import { escapeHtml } from '@/lib/security'
import messages from '@/locales/dashboard/number-health/alerts'
import { loadSettings } from './settings'

export type AlertKind =
  | 'quality_drop' | 'flagged' | 'unflagged' | 'restricted' | 'tier_down' | 'tier_up'
  | 'limit_near' | 'web_score' | 'budget_near' | 'budget_reached' | 'account_event'

const COOLDOWN_H: Record<AlertKind, number> = {
  quality_drop: 6, flagged: 12, unflagged: 12, restricted: 12, tier_down: 12, tier_up: 24,
  limit_near: 12, web_score: 24, budget_near: 24 * 7, budget_reached: 24 * 7, account_event: 6,
}
const SEVERITY: Record<AlertKind, 'info' | 'warning' | 'critical'> = {
  quality_drop: 'warning', flagged: 'critical', unflagged: 'info', restricted: 'critical', tier_down: 'critical',
  tier_up: 'info', limit_near: 'warning', web_score: 'warning', budget_near: 'warning', budget_reached: 'critical', account_event: 'warning',
}
/** Kinds that also go out by email (the rest: in-app + push only). */
const EMAIL_KINDS = new Set<AlertKind>(['quality_drop', 'flagged', 'restricted', 'tier_down', 'limit_near', 'web_score', 'budget_reached', 'account_event'])

type Vars = Record<string, string | number>
type Key = keyof typeof messages.en

export function alertText(kind: AlertKind, lang: string, vars: Vars): { title: string; body: string } {
  return {
    title: translate(messages, lang, `${kind}_title` as Key, vars),
    body: translate(messages, lang, `${kind}_body` as Key, vars),
  }
}

export interface RaiseAlertInput {
  userId: string
  instanceId?: string | null
  kind: AlertKind
  vars: Vars
  /** Extra data stored on the alert row (never shown raw). */
  details?: Record<string, unknown>
  /** The cooldown holds only while the last alert of this kind carries these details (budget: month and amount). */
  same?: Record<string, unknown>
  /** Skip the cooldown (tests / manual checks). */
  force?: boolean
}

/** Returns the channels used, or null when suppressed (cooldown, disabled, error). Never throws. */
export async function raiseAlert(p: RaiseAlertInput): Promise<string[] | null> {
  const db = supabaseAdmin()
  try {
    if (!p.force) {
      const since = new Date(Date.now() - COOLDOWN_H[p.kind] * 3600_000).toISOString()
      let q = db.from('number_health_alerts').select('id, details').eq('user_id', p.userId).eq('kind', p.kind).gte('created_at', since).order('created_at', { ascending: false }).limit(1)
      q = p.instanceId ? q.eq('instance_id', p.instanceId) : q.is('instance_id', null)
      const { data, error } = await q
      if (error) {
        if (isMissingDbObject(error)) { warnMissingOnce('number_health_alerts (migration 130)', error); return null }
        throw new Error(error.message)
      }
      const last = data?.[0]?.details as Record<string, unknown> | null | undefined
      if (data?.length && Object.entries(p.same || {}).every(([k, v]) => last?.[k] === v)) return null
    }

    const settings = await loadSettings(p.userId)
    const { data: owner } = await db.from('users').select('email, name, language').eq('id', p.userId).maybeSingle()
    const lang = normalizeEmailLang((owner as { language?: string } | null)?.language)
    const text = alertText(p.kind, lang, p.vars)
    const link = p.kind.startsWith('budget') ? '/dashboard/messaging-costs' : '/dashboard/number-health'
    const channels: string[] = []
    const severity = SEVERITY[p.kind]
    const notifType = severity === 'critical' ? 'error' : severity === 'warning' ? 'warning' : 'info'

    if (settings.alert_in_app) {
      const row = { type: notifType, title: text.title, body: text.body, link, is_read: false }
      await db.from('notifications').insert({ user_id: p.userId, ...row })
      try {
        const audience = await teamAudience(p.userId, 'send_quality', p.instanceId)
        const ids = audience ? Array.from(audience.allowed) : []
        if (ids.length) {
          // Each member reads it in their own language.
          const { data: people } = await db.from('users').select('id, language').in('id', ids)
          const langOf = new Map((people || []).map(u => [u.id as string, u.language as string | null]))
          await db.from('notifications').insert(ids.map(id => {
            const own = langOf.get(id) ? alertText(p.kind, normalizeEmailLang(langOf.get(id)), p.vars) : text
            return { user_id: id, ...row, title: own.title, body: own.body }
          }))
        }
      } catch (e) { console.error('[number-health] team notification failed:', (e as Error)?.message) }
      channels.push('in_app')
    }

    if (settings.alert_email && EMAIL_KINDS.has(p.kind) && (owner as { email?: string } | null)?.email) {
      const brand = resolveEmailBrand(await getSetting('brand_settings', null) as Record<string, unknown> | null)
      const url = `${appBaseUrl()}${link}`
      const html = emailLayout({
        lang, brand, title: text.title, preheader: text.body, heading: text.title,
        bodyHtml: emailParagraph(escapeHtml(text.body), lang) + emailParagraph(escapeHtml(translate(messages, lang, 'email_footer_note')), lang),
        button: { label: translate(messages, lang, 'email_button'), url },
      })
      const ok = await sendEmail({ to: String((owner as { email: string }).email), subject: text.title, html, text: `${text.title}\n\n${text.body}\n${url}` })
      if (ok) channels.push('email')
    }

    if (settings.alert_push) {
      const vars: Record<string, string> = {}
      for (const l of PUSH_LOCALES) { const t = alertText(p.kind, l, p.vars); vars[`title_${l}`] = t.title; vars[`body_${l}`] = t.body }
      await sendMobilePush(p.userId, 'number_health', vars, p.instanceId ? { instance_id: p.instanceId } : {}, { instanceId: p.instanceId })
      channels.push('push')
    }

    await db.from('number_health_alerts').insert({
      user_id: p.userId, instance_id: p.instanceId || null, kind: p.kind, severity,
      details: { vars: p.vars, ...(p.details || {}), ...(p.same || {}) }, channels,
    })
    return channels
  } catch (e) {
    console.error('[number-health] alert failed:', (e as Error)?.message)
    return null
  }
}
