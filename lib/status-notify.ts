// Emails status-page subscribers (status_subscribers, type 'email') when an
// incident is created or its status changes. Phone subscribers are not
// messaged (there is no platform channel for them yet).
import { supabaseAdmin } from './supabase'
import { emailTemplate, sendEmailBatch } from './email'
import { escapeHtml } from './security'
import { getSetting } from './settings'

export interface StatusIncident {
  id: string
  title: string
  status: string
  duration?: string | null
  incident_date?: string | null
}

const STATUS_TEXT: Record<string, string> = {
  investigating: 'Investigating',
  identified: 'Identified',
  monitoring: 'Monitoring',
  resolved: 'Resolved',
}

const MAX_RECIPIENTS = 5000

export async function notifyStatusSubscribers(
  incident: StatusIncident,
  change: 'created' | 'updated',
  opts: { budgetMs?: number } = {},
): Promise<{ sent: number; failed: number; total: number }> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('status_subscribers').select('value').eq('type', 'email').limit(MAX_RECIPIENTS)
  if (error) {
    console.error('[status-notify] loading subscribers failed:', error.message)
    return { sent: 0, failed: 0, total: 0 }
  }
  const emails = (data || []).map(r => String(r.value || '')).filter(v => v.includes('@'))
  if (!emails.length) return { sent: 0, failed: 0, total: 0 }

  const brandSettings = await getSetting('brand_settings', null) as { brand_name?: string; brand_color?: string } | null
  const brand = (typeof brandSettings?.brand_name === 'string' && brandSettings.brand_name.trim()) || process.env.NEXT_PUBLIC_APP_NAME || 'WABEK'
  const base = (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')
  const statusUrl = `${base}/status`
  const statusText = STATUS_TEXT[incident.status] || incident.status
  const title = String(incident.title || '').replace(/[\r\n]+/g, ' ').slice(0, 200)
  const subject = `[${brand} status] ${statusText}: ${title}`

  const html = emailTemplate(`
    <h2 style="margin:0 0 12px;color:#0f172a;font-size:20px">${escapeHtml(change === 'created' ? 'New incident' : 'Incident update')}</h2>
    <p style="margin:0 0 8px;color:#0f172a;font-weight:600">${escapeHtml(title)}</p>
    <p style="margin:0 0 4px;color:#475569"><strong>Status:</strong> ${escapeHtml(statusText)}</p>
    ${incident.incident_date ? `<p style="margin:0 0 4px;color:#475569"><strong>Date:</strong> ${escapeHtml(String(incident.incident_date))}</p>` : ''}
    ${incident.duration ? `<p style="margin:0 0 4px;color:#475569"><strong>Duration:</strong> ${escapeHtml(String(incident.duration))}</p>` : ''}
    <p style="margin:20px 0 0"><a href="${escapeHtml(statusUrl)}" style="color:#0f766e">View the status page</a></p>
    <p style="margin:16px 0 0;font-size:12px;color:#9ca3af">You receive this because you subscribed to status updates on ${escapeHtml(statusUrl)}.</p>
  `, brand, brandSettings?.brand_color || '#00D46A')

  const r = await sendEmailBatch(emails, { subject, html, budgetMs: opts.budgetMs })
  return { ...r, total: emails.length }
}
