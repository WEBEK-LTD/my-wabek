// What can still be sent from a video campaign, and what happens when sending
// is not possible at the moment (pure). Page, app, API and cron use the same rules.
import { EVERY_RECIPIENT_REASONS, failureReason, type FailureReason } from '../../message-logs/reasons'

export type CampaignStatus = 'generating' | 'paused' | 'completed' | 'cancelled'
export type CampaignAction = 'pause' | 'resume' | 'cancel' | 'send_all'

/** The buttons of a campaign. `unsent`: ready videos nobody asked to send. Paused campaigns are resumed first. */
export function campaignActions(status: CampaignStatus, unsent: number): CampaignAction[] {
  const send: CampaignAction[] = unsent > 0 ? ['send_all'] : []
  if (status === 'generating') return [...send, 'pause', 'cancel']
  if (status === 'paused') return ['resume', 'cancel']
  return status === 'completed' ? send : []
}

const WAIT: ReadonlySet<FailureReason> = new Set<FailureReason>([...Array.from(EVERY_RECIPIENT_REASONS), 'no_instance', 'meta_unavailable', 'plan_limit', 'budget_cap', 'account_suspended', 'pair_limit'])

/** The reason of a failed send, and whether the same video can go out later without anybody changing it. */
export function sendFailure(code: string | null | undefined, message?: string | null): { reason: string; wait: boolean } {
  const reason = failureReason(code || message, message)
  return { reason: reason === 'unknown' || reason === 'meta_generic' ? (message || code || 'send_failed').slice(0, 300) : reason, wait: WAIT.has(reason) }
}

export const GIVE_UP_MS = 24 * 3600_000

/** When to try again after `blockedFor` ms without success: after 2 minutes, then twice as long each time, at most an hour. null = give up. */
export const nextTry = (blockedFor: number): number | null =>
  blockedFor >= GIVE_UP_MS ? null : Math.min(3600_000, Math.max(120_000, blockedFor))
