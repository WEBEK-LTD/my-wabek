// CRM notifications to ONE person (a task's assignee, a mentioned member):
// dashboard bell (translated code), mobile push to that person's installs,
// and — for task reminders — the "task_reminder" email. Never throws.
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { insertCodedNotification } from '@/lib/notification-codes'
import { sendMobilePush } from '@/lib/mobile-push'
import { renderEmail, normalizeEmailLang } from '@/lib/email-templates'
import { sendEmail, appBaseUrl } from '@/lib/email'
import { noteText } from './core'
import { activeOrOwner } from './server'
import { contactLabel as contactText } from '@/lib/channels/phone-display'

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

export async function notifyTaskAssigned(p: { ownerId: string; assigneeId: string; byName: string; taskId: string; title: string }) {
  try {
    await insertCodedNotification({
      userId: p.assigneeId, type: 'info', code: 'crm_task_assigned', params: { by: p.byName, title: clip(p.title, 120) },
      title: `${p.byName} assigned you a task`, body: clip(p.title, 200), link: `/dashboard/crm/tasks?task=${p.taskId}`,
    })
    await sendMobilePush(p.ownerId, 'task_assigned', { by: p.byName, title: clip(p.title, 120) }, { task_id: p.taskId }, { onlyUserId: p.assigneeId })
  } catch (e) {
    console.error('[crm] assign notification failed:', (e as Error).message)
  }
}

export async function notifyMentions(p: {
  ownerId: string; mentioned: string[]; authorId: string; authorName: string; body: string; contactId: string | null; contactName: string | null; dealId?: string | null
}) {
  const preview = clip(noteText(p.body).replace(/\s+/g, ' ').trim(), 160)
  const link = p.contactId ? `/dashboard/crm/contacts/${p.contactId}#notes` : '/dashboard/crm/tasks'
  for (const id of p.mentioned) {
    if (id === p.authorId) continue
    try {
      await insertCodedNotification({
        userId: id, type: 'info', code: 'crm_mention', params: { by: p.authorName, preview },
        title: `${p.authorName} mentioned you in a note`, body: preview, link,
      })
      await sendMobilePush(p.ownerId, 'crm_mention', { by: p.authorName, preview },
        { ...(p.contactId ? { contact_id: p.contactId } : {}), ...(p.dealId ? { deal_id: p.dealId } : {}) }, { onlyUserId: id })
    } catch (e) {
      console.error('[crm] mention notification failed:', (e as Error).message)
    }
  }
}

export interface ReminderTask {
  id: string; user_id: string; title: string; description: string | null; due_at: string | null
  assignee_id: string | null; created_by: string | null; contact_id: string | null
}

/** Bell + push + email for one due reminder. Returns the channels that went out. */
export async function sendTaskReminder(t: ReminderTask): Promise<{ bell: boolean; push: boolean; email: boolean }> {
  const out = { bell: false, push: false, email: false }
  const db = supabaseAdmin()
  try {
    const to = await activeOrOwner(db, t.user_id, [t.assignee_id, t.created_by])
    const [{ data: person }, contactRes, { data: owner }] = await Promise.all([
      db.from('users').select('id, name, email, language, timezone, is_active').eq('id', to).maybeSingle(),
      t.contact_id ? db.from('contacts').select('name, phone').eq('id', t.contact_id).maybeSingle() : Promise.resolve({ data: null }),
      db.from('users').select('timezone').eq('id', t.user_id).maybeSingle(),
    ])
    const contact = contactRes.data as { name?: string | null; phone?: string } | null
    const contactLabel = contactText(contact)
    const detail = contactLabel || clip((t.description || '').replace(/\s+/g, ' ').trim(), 120)
    const link = `/dashboard/crm/tasks?task=${t.id}`

    await insertCodedNotification({
      userId: to, type: 'warning', code: 'crm_task_reminder', params: { title: clip(t.title, 120), detail },
      title: `Reminder: ${clip(t.title, 120)}`, body: detail || null, link,
    })
    out.bell = true

    await sendMobilePush(t.user_id, 'task_reminder', { title: clip(t.title, 120), detail }, { task_id: t.id, ...(t.contact_id ? { contact_id: t.contact_id } : {}) }, { onlyUserId: to })
    out.push = true

    if (person?.email && person.is_active !== false && !(await isAccountSuspended(t.user_id))) {
      const lang = normalizeEmailLang(person.language)
      const tz = (person.timezone as string) || (owner?.timezone as string) || 'UTC'
      let due = ''
      if (t.due_at) {
        try {
          due = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(new Date(t.due_at))
        } catch {
          due = new Date(t.due_at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
        }
      }
      const mail = await renderEmail('task_reminder', lang, {
        name: person.name || '', task_title: t.title, due, contact: contactLabel, url: `${appBaseUrl()}${link}`,
      })
      out.email = await sendEmail({ to: person.email, subject: mail.subject, html: mail.html, text: mail.text })
    }
  } catch (e) {
    console.error('[crm] reminder failed:', t.id, (e as Error).message)
  }
  return out
}
