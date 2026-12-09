// Emails status-page subscribers (status_subscribers, type 'email') when an
// incident is created or its status changes. Phone subscribers are not
// messaged (there is no platform channel for them yet).
import { supabaseAdmin } from './supabase'
import { isMissingDbObject, warnMissingOnce } from './db-compat'
import { sendEmailBatch, appBaseUrl } from './email'
import { renderEmail, incidentStatusLabel } from './email-templates'

export interface StatusIncident {
  id: string
  title: string
  status: string
  duration?: string | null
  incident_date?: string | null
}

const MAX_RECIPIENTS = 5000

export async function notifyStatusSubscribers(
  incident: StatusIncident,
  change: 'created' | 'updated',
  opts: { budgetMs?: number } = {},
): Promise<{ sent: number; failed: number; total: number }> {
  const db = supabaseAdmin()
  // Double opt-in (migration 049): only confirmed addresses are emailed.
  let { data, error } = await db.from('status_subscribers').select('value').eq('type', 'email').not('confirmed_at', 'is', null).limit(MAX_RECIPIENTS)
  if (error && isMissingDbObject(error)) {
    warnMissingOnce('status_subscribers.confirmed_at (049)', error)
    ;({ data, error } = await db.from('status_subscribers').select('value').eq('type', 'email').limit(MAX_RECIPIENTS))
  }
  if (error) {
    console.error('[status-notify] loading subscribers failed:', error.message)
    return { sent: 0, failed: 0, total: 0 }
  }
  const emails = (data || []).map(r => String(r.value || '')).filter(v => v.includes('@'))
  if (!emails.length) return { sent: 0, failed: 0, total: 0 }

  // Subscribers have no account (and no stored language): one English batch.
  const lang = 'en'
  const mail = await renderEmail(change === 'created' ? 'incident_created' : 'incident_updated', lang, {
    incident_title: String(incident.title || '').replace(/[\r\n]+/g, ' ').slice(0, 200),
    status: incidentStatusLabel(incident.status, lang),
    date: incident.incident_date ? String(incident.incident_date) : '',
    duration: incident.duration ? String(incident.duration) : '',
    url: `${appBaseUrl()}/status`,
  })

  const r = await sendEmailBatch(emails, { subject: mail.subject, html: mail.html, text: mail.text, budgetMs: opts.budgetMs })
  return { ...r, total: emails.length }
}
