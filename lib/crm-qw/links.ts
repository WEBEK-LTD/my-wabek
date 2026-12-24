// Tracked WhatsApp links: field validation shared by the create / update APIs.
import { shareFields, waPhoneDigits } from './share-card'

export const CHANNELS = ['ad', 'post', 'branch', 'salesperson', 'print', 'other'] as const

/** The number a link opens: the one its connection has today, else the one saved with the link. */
export const currentPhone = (link: { phone?: unknown }, connection?: { phone_number?: unknown } | null): string | null =>
  waPhoneDigits(connection?.phone_number) || waPhoneDigits(link.phone)

export function linkFields(b: Record<string, unknown>): { error: string } | Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (b.name !== undefined) {
    const name = String(b.name || '').trim()
    if (!name || name.length > 120) return { error: 'name is required (max 120 characters)' }
    out.name = name
  }
  if (b.channel !== undefined) {
    if (!(CHANNELS as readonly string[]).includes(String(b.channel))) return { error: 'invalid channel' }
    out.channel = b.channel
  }
  if (b.source_label !== undefined) out.source_label = typeof b.source_label === 'string' && b.source_label.trim() ? b.source_label.trim().slice(0, 120) : null
  if (b.prefilled_text !== undefined) out.prefilled_text = typeof b.prefilled_text === 'string' && b.prefilled_text.trim() ? b.prefilled_text.trim().slice(0, 500) : null
  if (b.is_active !== undefined) out.is_active = b.is_active === true
  const share = shareFields(b)
  if ('error' in share) return share
  return { ...out, ...share }
}
