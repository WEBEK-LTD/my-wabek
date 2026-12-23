// A service set to "degraded", "outage" or "maintenance" stays so until somebody
// sets it back. The admins are reminded after a day, then once a week.
import { supabaseAdmin } from './supabase'
import { insertCodedNotification } from './notification-codes'
import { readServiceStatus } from './service-status'

const DAY = 24 * 3600_000
const TOLD_KEY = 'job_told_service-status'

/** Whether to remind now, given since when the services are not fine and when the admins were told last. */
export function serviceReminderDue(since: string[], toldAt: number, now: number): { n: number; days: number } | null {
  const old = since.map(s => Date.parse(s)).filter(at => now - at >= DAY)
  if (!old.length) return null
  const newOne = old.some(at => !Number.isFinite(toldAt) || toldAt < at + DAY)
  if (!newOne && now - toldAt < 7 * DAY) return null
  return { n: old.length, days: Math.floor((now - Math.min(...old)) / DAY) }
}

export async function remindServiceStatus(now = Date.now()): Promise<number> {
  const db = supabaseAdmin()
  const { data, error } = await db.from('system_settings').select('key, value, updated_at').in('key', ['service_status', TOLD_KEY])
  if (error) throw new Error(error.message)
  const { since } = readServiceStatus((data || []).find(r => r.key === 'service_status') || null)
  const told = Date.parse(String(((data || []).find(r => r.key === TOLD_KEY)?.value as { at?: string } | undefined)?.at || ''))
  const due = serviceReminderDue(Object.values(since), told, now)
  if (!due) return 0
  // Noted first: without the note the admins would be reminded every hour.
  const at = new Date(now).toISOString()
  const { error: noteErr } = await db.from('system_settings').upsert({ key: TOLD_KEY, value: { at }, updated_at: at }, { onConflict: 'key' })
  if (noteErr) throw new Error(noteErr.message)
  const { data: admins } = await db.from('users').select('id').eq('role', 'admin').eq('is_active', true).limit(20)
  await insertCodedNotification({
    userId: (admins || []).map(a => a.id as string), type: 'warning', code: 'service_status_old', params: due,
    title: 'The status page still shows a problem',
    body: `Services not marked as operational: ${due.n}. Longest in days: ${due.days}. Set them back once they work again.`,
    link: '/admin/service-status',
  })
  return due.n
}
