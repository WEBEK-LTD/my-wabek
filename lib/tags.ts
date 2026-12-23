// Tags typed in one text field. Browser-safe.

/** "vip, new، cairo" → ['vip', 'new', 'cairo']: Latin and Arabic commas and new lines separate, repeats go, a tag has at most 100 characters. */
export function splitTags(text: string | null | undefined): string[] {
  const all = String(text || '').split(/[,\u060C\n]/).map(s => s.trim().slice(0, 100).trim()).filter(Boolean)
  return Array.from(new Set(all))
}

/** The most tags one contact can have. */
export const MAX_CONTACT_TAGS = 100
/** The most tags one bulk change can add or remove. */
export const MAX_BULK_TAGS = 20
