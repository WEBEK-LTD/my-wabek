// Pauses a campaign that the system cannot, or must not, send by itself. The
// reason stays on the row (meta.paused_reason, shown on the campaign page) and
// the owner and the team are told once. Resume continues where it stopped.
// Server-side only.
import type { supabaseAdmin } from './supabase'
import type { HoldReason } from './campaign-throughput'
import { insertCodedNotification, type NotificationCode } from './notification-codes'
import { notificationText } from './notification-text'
import { teamAudience } from './team-recipients'

type Db = ReturnType<typeof supabaseAdmin>

export interface HeldCampaign {
  id: string; user_id: string; name?: string | null; status: string; scheduled_at?: string | null; meta?: Record<string, any> | null
}

const NOTICE: Record<HoldReason, NotificationCode> = {
  instance_disconnected: 'campaign_number_down',
  late_start: 'campaign_late',
  audience_required: 'campaign_incomplete',
  open_placeholders: 'campaign_incomplete',
  sender_refused: 'campaign_interrupted',
  error: 'campaign_interrupted',
}

/**
 * Update a campaign row only if it is still as `c` was read (same status,
 * send time and meta.rev), so a sender, an edit or the owner is never undone.
 * Returns false when the row changed in between.
 */
export async function updateCampaignIfUnchanged(db: Db, c: HeldCampaign, row: Record<string, unknown>, meta: Record<string, unknown>): Promise<boolean> {
  const rev = c.meta?.rev
  let q = db.from('campaigns')
    .update({ ...row, updated_at: new Date().toISOString(), meta: { ...(c.meta || {}), ...meta, rev: (Number(rev) || 0) + 1 } })
    .eq('id', c.id).eq('user_id', c.user_id).eq('status', c.status)
  q = rev === undefined || rev === null ? q.is('meta->>rev', null) : q.eq('meta->>rev', String(rev))
  if (c.status === 'scheduled' && c.scheduled_at) q = q.eq('scheduled_at', c.scheduled_at)
  const { data, error } = await q.select('id')
  if (error) throw new Error(`campaign update failed: ${error.message}`)
  return !!data?.length
}

export async function holdCampaign(db: Db, c: HeldCampaign, reason: HoldReason): Promise<boolean> {
  const held = await updateCampaignIfUnchanged(db, c, { status: 'paused' }, {
    paused_reason: reason, resume_at: null, queued_reason: null, start_now: null, down_since: null,
    run_id: null, lock_until: null, continuation: false,
  })
  if (!held) return false
  console.log(`[campaign-hold] paused id=${c.id} reason=${reason}`)
  const audience = await teamAudience(c.user_id, 'campaigns')
  const notice = { type: 'warning' as const, code: NOTICE[reason], params: { name: String(c.name || '') }, link: `/dashboard/campaigns/${c.id}` }
  const text = notificationText(notice, 'en')
  for (const userId of [c.user_id, ...Array.from(audience?.allowed || [])]) await insertCodedNotification({ userId, ...notice, ...text })
  return true
}
