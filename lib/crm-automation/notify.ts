// CRM automation — notifications to ONE person of the account: dashboard bell
// (translated code), mobile push to that person's installs, and optionally
// the "crm_alert" email. Never throws.
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { insertCodedNotification, type NotificationCode } from '@/lib/notification-codes'
import { sendMobilePush, type MobilePushKind } from '@/lib/mobile-push'
import { renderEmail, normalizeEmailLang } from '@/lib/email-templates'
import { sendEmail, appBaseUrl } from '@/lib/email'

export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export interface NotifyResult { in_app: boolean; push: boolean; email: boolean }

export async function notifyPerson(p: {
  ownerId: string
  to: string
  channels: Array<'in_app' | 'push' | 'email'>
  code: NotificationCode
  params: Record<string, string | number>
  /** English text (older clients, push fallback, email subject when no translation). */
  title: string
  body: string
  link: string
  type?: 'info' | 'warning'
  push?: { kind: MobilePushKind; vars: Record<string, string | number>; extra?: Record<string, string> }
  /** Email in the person's language: title + message per language (falls back to English). */
  email?: { title: Partial<Record<'en' | 'ar' | 'fr' | 'tr', string>>; message: Partial<Record<'en' | 'ar' | 'fr' | 'tr', string>> }
}): Promise<NotifyResult> {
  const out: NotifyResult = { in_app: false, push: false, email: false }
  try {
    if (p.channels.includes('in_app')) {
      await insertCodedNotification({ userId: p.to, type: p.type || 'info', code: p.code, params: p.params, title: clip(p.title, 200), body: clip(p.body, 500), link: p.link })
      out.in_app = true
    }
    if (p.channels.includes('push') && p.push) {
      await sendMobilePush(p.ownerId, p.push.kind, p.push.vars, p.push.extra || {}, { onlyUserId: p.to })
      out.push = true
    }
    if (p.channels.includes('email') && p.email) {
      const { data: person } = await supabaseAdmin().from('users').select('name, email, language, is_active').eq('id', p.to).maybeSingle()
      if (person?.email && person.is_active !== false && !(await isAccountSuspended(p.ownerId))) {
        const lang = normalizeEmailLang(person.language)
        const mail = await renderEmail('crm_alert', lang, {
          name: (person.name as string) || '',
          alert_title: p.email.title[lang] || p.email.title.en || p.title,
          message: p.email.message[lang] || p.email.message.en || p.body,
          url: `${appBaseUrl()}${p.link}`,
        })
        out.email = await sendEmail({ to: person.email as string, subject: mail.subject, html: mail.html, text: mail.text })
      }
    }
  } catch (e) {
    console.error('[crm-automation] notify failed:', (e as Error).message)
  }
  return out
}
