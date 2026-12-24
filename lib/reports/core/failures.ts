import type { Channel, ChannelResult } from '../send'

/** Why channels did not get it, for report_subscriptions.last_error: "whatsapp:no_template,push:no_device". A provider's own words stay in the delivery log. */
export function failureText(results: Partial<Record<Channel, ChannelResult>>): string | null {
  const parts = Object.entries(results).filter(([, r]) => r!.status !== 'sent').map(([c, r]) => `${c}:${/^[a-z_]+$/.test(r!.error || '') ? r!.error : 'failed'}`)
  return parts.length ? parts.join(',').slice(0, 300) : null
}
