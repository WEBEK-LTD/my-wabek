// CRM scheduling — bell notifications for the business (the owner and the team
// members with access to appointments). Never throws.
import type { supabaseAdmin } from '@/lib/supabase'
import { insertCodedNotification, type NotificationCode } from '@/lib/notification-codes'
import { teamAudience } from '@/lib/team-recipients'
import { recordVisible } from '@/lib/governance/scope'

type DB = ReturnType<typeof supabaseAdmin>
type Code = Extract<NotificationCode, `appointments_${string}` | `events_${string}`>

export const amountText = (amount: unknown, currency: string | null | undefined) => `${Number(amount) || 0} ${currency || ''}`.trim()

export async function tellBusiness(db: DB, ownerId: string, p: {
  code: Code; params?: Record<string, string | number>; title: string; body: string; link: string
  /** About one appointment: only members who may see it are told. */
  appointmentId?: string
  /** At most one of this code in so many days. */
  onceInDays?: number
}): Promise<void> {
  try {
    if (p.onceInDays) {
      const { data } = await db.from('notifications').select('id').eq('user_id', ownerId).eq('code', p.code)
        .gte('created_at', new Date(Date.now() - p.onceInDays * 86400_000).toISOString()).limit(1)
      if (data?.length) return
    }
    const people = new Set<string>([ownerId])
    const audience = await teamAudience(ownerId, 'appointments', null, undefined, 'view', p.appointmentId ? access => recordVisible(access, 'appointment', p.appointmentId) : undefined).catch(() => null)
    audience?.allowed.forEach(id => people.add(id))
    for (const userId of Array.from(people)) {
      await insertCodedNotification({ userId, type: 'warning', code: p.code, params: p.params, title: p.title, body: p.body, link: p.link })
    }
  } catch (e) {
    console.error('[appointments] notification failed:', (e as Error)?.message)
  }
}
