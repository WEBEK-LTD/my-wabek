// Daily SEO Doctor scan → the admin inbox (ADMIN_EMAIL, "crm_alert" layout,
// like the migration-request alerts) when the scan finds new errors. Never throws.
import { renderEmail } from '@/lib/email-templates'
import { appBaseUrl, sendEmail } from '@/lib/email'
import type { DoctorScan } from './types'

export async function notifyNewErrors(scan: DoctorScan): Promise<boolean> {
  const opened = new Set(scan.opened)
  const errors = scan.issues.filter(i => i.severity === 'error' && opened.has(i.id))
  if (!errors.length) return false
  const lines = errors.slice(0, 10).map(i => `• ${i.check}${i.page ? ` — ${i.page}${i.lang && i.lang !== 'ar' ? `?lang=${i.lang}` : ''}` : ''}`)
  const message = `The daily SEO scan found ${errors.length} new error(s). Score: ${scan.score}/100.\n\n${lines.join('\n')}${errors.length > 10 ? `\n… and ${errors.length - 10} more` : ''}`
  try {
    const mail = await renderEmail('crm_alert', 'en', { name: 'WABEK team', alert_title: 'SEO Doctor: new errors', message, url: `${appBaseUrl()}/admin/seo?tab=doctor` })
    await sendEmail({ to: process.env.ADMIN_EMAIL || 'support@waabek.com', subject: mail.subject, html: mail.html, text: mail.text })
    return true
  } catch (e) {
    console.error('[seo doctor] admin email failed:', (e as Error)?.message)
    return false
  }
}
