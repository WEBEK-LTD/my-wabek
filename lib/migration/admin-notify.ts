// New migration-service request → the WABEK team (crm/gaps #4): the admin
// inbox email (ADMIN_EMAIL, "crm_alert" layout, like support-ticket alerts)
// and a bell notification for each active platform admin. Never throws.
import { supabaseAdmin } from '@/lib/supabase'
import { insertCodedNotification } from '@/lib/notification-codes'
import { renderEmail } from '@/lib/email-templates'
import { appBaseUrl, sendEmail } from '@/lib/email'
import { migrationAlertText, type MigrationAlertInput } from './admin-notify-core'

export async function notifyAdminsMigrationRequest(p: MigrationAlertInput & { id: string }): Promise<void> {
  const { title, message, params } = migrationAlertText(p)
  const link = "/admin/migrations"
  try {
    const mail = await renderEmail('crm_alert', 'en', { name: 'WABEK team', alert_title: title, message, url: `${appBaseUrl()}${link}` })
    await sendEmail({ to: process.env.ADMIN_EMAIL || 'support@waabek.com', subject: mail.subject, html: mail.html, text: mail.text })
  } catch (e) {
    console.error('[migration] admin email failed:', (e as Error)?.message)
  }
  try {
    const { data } = await supabaseAdmin().from('users').select('id').eq('role', 'admin').eq('is_active', true).limit(20)
    await Promise.all((data || []).map(a => insertCodedNotification({
      userId: a.id as string, type: 'info', code: 'migration_request_new', params, title, body: message, link,
    })))
  } catch (e) {
    console.error('[migration] admin bell failed:', (e as Error)?.message)
  }
}
