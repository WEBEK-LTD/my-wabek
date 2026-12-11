// Send-rate health for WhatsApp Web (QR) numbers, from our own data. Pure.
//
// WhatsApp gives no quality rating for linked-device numbers, so we score the
// signals that precede a ban: failed sends, recipients who block / opt out,
// how few people reply, and how fast the number is sending.

import type { Severity } from './tiers'

export interface WebStats {
  /** Outbound messages in the window (7 days). */
  sent: number
  failed: number
  /** Distinct recipients messaged in the window. */
  recipients: number
  /** Of those recipients, how many wrote back. */
  repliers: number
  /** Contacts that blocked / opted out in the window. */
  blocks: number
  /** Busiest day (outbound) in the window. */
  peakDay: number
  /** Age of the number in days (first outbound message), null = unknown. */
  ageDays: number | null
}

export interface WebScore {
  score: number            // 0–100
  severity: Severity
  failureRate: number      // 0–1
  replyRate: number | null // 0–1 (null: too few recipients)
  blockRate: number        // 0–1
  reasons: Array<'failures' | 'blocks' | 'low_replies' | 'burst' | 'new_number'>
}

const clamp = (n: number, a = 0, b = 100) => Math.max(a, Math.min(b, n))

/** Daily volume above which a young number is "bursting" (by age). */
export function safeDailyVolume(ageDays: number | null): number {
  if (ageDays === null) return 250
  if (ageDays < 7) return 50
  if (ageDays < 30) return 200
  if (ageDays < 90) return 500
  return 1000
}

export function webHealthScore(s: WebStats): WebScore {
  const sent = Math.max(0, s.sent)
  const failureRate = sent > 0 ? Math.min(1, s.failed / sent) : 0
  const recipients = Math.max(0, s.recipients)
  const replyRate = recipients >= 10 ? Math.min(1, s.repliers / recipients) : null
  const blockRate = recipients > 0 ? Math.min(1, s.blocks / recipients) : 0
  const reasons: WebScore['reasons'] = []

  let score = 100
  // Failures: 5% costs 15 points, 20%+ costs 45.
  if (failureRate > 0.02) { score -= clamp(failureRate * 300, 0, 45); if (failureRate >= 0.05) reasons.push('failures') }
  // Blocks / opt-outs are the strongest ban signal: 1% costs 20 points.
  if (blockRate > 0.002) { score -= clamp(blockRate * 2000, 0, 40); if (blockRate >= 0.005) reasons.push('blocks') }
  // Replies: below 10% on a real audience looks like spam to WhatsApp.
  if (replyRate !== null && replyRate < 0.15) { score -= clamp((0.15 - replyRate) * 120, 0, 18); if (replyRate < 0.08) reasons.push('low_replies') }
  const safe = safeDailyVolume(s.ageDays)
  if (s.peakDay > safe) { score -= clamp(((s.peakDay - safe) / safe) * 20, 5, 25); reasons.push('burst') }
  if (s.ageDays !== null && s.ageDays < 14 && sent > 0) reasons.push('new_number')

  score = Math.round(clamp(score))
  const severity: Severity = sent === 0 ? 'info' : score >= 80 ? 'ok' : score >= 60 ? 'warning' : 'critical'
  return { score, severity, failureRate, replyRate, blockRate, reasons }
}
