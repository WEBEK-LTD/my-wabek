// Validation of event create / update bodies (server-side).
import { slugify, SLUG_RE } from './core'
import { str } from './server'
import { isCurrencyCode } from '../currencies'

export function parseEvent(b: Record<string, unknown>, create: boolean): { ok: true; value: Record<string, unknown> } | { ok: false; fields: string[] } {
  const v: Record<string, unknown> = {}
  const bad: string[] = []
  if ('title' in b || create) { const t = str(b.title, 160); if (!t) bad.push('title'); else v.title = t }
  if ('description' in b) v.description = str(b.description, 5000) || null
  if ('venue' in b) v.venue = str(b.venue, 300) || null
  if ('cover_url' in b) { const u = str(b.cover_url, 1000); if (u && !/^https:\/\/\S+$/i.test(u)) bad.push('cover_url'); else v.cover_url = u || null }
  if ('starts_at' in b || create) { const t = Date.parse(String(b.starts_at || '')); if (!Number.isFinite(t)) bad.push('starts_at'); else v.starts_at = new Date(t).toISOString() }
  if ('ends_at' in b) {
    if (!b.ends_at) v.ends_at = null
    else { const t = Date.parse(String(b.ends_at)); if (!Number.isFinite(t)) bad.push('ends_at'); else v.ends_at = new Date(t).toISOString() }
  }
  if (v.starts_at && v.ends_at && Date.parse(v.ends_at as string) <= Date.parse(v.starts_at as string)) bad.push('ends_at')
  if ('capacity' in b) {
    if (b.capacity === null || b.capacity === '' || b.capacity === 0) v.capacity = null
    else { const n = parseInt(String(b.capacity), 10); if (!Number.isInteger(n) || n < 1 || n > 1_000_000) bad.push('capacity'); else v.capacity = n }
  }
  if ('price' in b) { const n = Number(b.price || 0); if (!Number.isFinite(n) || n < 0 || n > 1_000_000) bad.push('price'); else v.price = Math.round(n * 100) / 100 }
  if ('currency' in b) { const c = String(b.currency || '').toUpperCase(); if (!isCurrencyCode(c)) bad.push('currency'); else v.currency = c }
  if (typeof b.is_published === 'boolean') v.is_published = b.is_published
  if (typeof b.registration_open === 'boolean') v.registration_open = b.registration_open
  if ('slug' in b && b.slug) { const s = String(b.slug).toLowerCase().trim(); if (!SLUG_RE.test(s)) bad.push('slug'); else v.slug = s }
  return bad.length ? { ok: false, fields: bad } : { ok: true, value: v }
}

export const eventSlugBase = (title: string) => slugify(title).slice(0, 30) || 'event'
