// Warranty label serials (roadmap #118) — pure.
//
// A serial is PREFIX-XXXXXXXX-C: 8 random symbols from a 30-symbol alphabet
// without look-alikes (no 0/O, 1/I/L, U), plus one check symbol so a typo is
// caught before the server is asked. Guessing one valid serial is 1 in
// 30^8 ≈ 6.6e11; registration also requires the serial to exist and be unused.

export const SERIAL_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'
const A = SERIAL_ALPHABET // 30 symbols (0, 1, I, L, O, U left out)
const MOD = A.length

/**
 * Check symbol over the body: Σ value × position (mod 29, a prime), so any
 * single wrong symbol (except 2↔Z) and any swap of two neighbours is caught.
 */
export function checkSymbol(body: string): string {
  let sum = 0
  for (let i = 0; i < body.length; i++) {
    const v = A.indexOf(body[i])
    if (v >= 0) sum = (sum + v * (i + 1)) % 29
  }
  return A[sum]
}

export function randomBody(rand: () => number, len = 8): string {
  let s = ''
  for (let i = 0; i < len; i++) s += A[Math.floor(rand() * MOD) % MOD]
  return s
}

export const cleanPrefix = (p: unknown): string => String(p ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)

/** A new serial: PREFIX-BODY-C (or BODY-C without a prefix). */
export function makeSerial(prefix: string, rand: () => number): string {
  const body = randomBody(rand)
  const p = cleanPrefix(prefix)
  return `${p ? `${p}-` : ''}${body}-${checkSymbol(body)}`
}

/**
 * What a customer typed or scanned → canonical serial, or null when it cannot
 * be one. Only case, separators and digit scripts (Arabic-Indic, Persian) are
 * normalised; letters are never guessed.
 */
export function normalizeSerial(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw
    .replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x6f0))
    .toUpperCase()
    .replace(/[\s_–—.]+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return /^[A-Z0-9-]{6,40}$/.test(s) ? s : null
}

/** Whether a canonical serial carries a correct check symbol (our own format only). */
export function hasValidCheck(serial: string): boolean {
  const m = /^(?:[A-Z0-9]{1,6}-)?([A-Z0-9]{8})-([A-Z0-9])$/.exec(serial)
  if (!m) return false
  return checkSymbol(m[1]) === m[2]
}

/** Our format at all (prefix optional). Serials of other formats are still looked up. */
export const isOurFormat = (serial: string) => /^(?:[A-Z0-9]{1,6}-)?[A-Z0-9]{8}-[A-Z0-9]$/.test(serial)

/** Distinct serials (no collisions inside one batch). */
export function makeSerials(prefix: string, n: number, rand: () => number, taken: Set<string> = new Set()): string[] {
  const out: string[] = []
  const seen = new Set(taken)
  let guard = 0
  while (out.length < n && guard < n * 20) {
    guard++
    const s = makeSerial(prefix, rand)
    if (seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

// ── Label sheets ─────────────────────────────────────────────────────────────

export interface LabelLayout {
  id: string
  page: 'a4' | 'letter'
  cols: number
  rows: number
  /** label size and page margins / gaps, millimetres */
  w: number; h: number; top: number; left: number; gapX: number; gapY: number
}

// Common sticker sheets (Avery/Herma geometry). Sizes in mm.
export const LABEL_LAYOUTS: LabelLayout[] = [
  { id: 'a4_3x8', page: 'a4', cols: 3, rows: 8, w: 70, h: 37, top: 0.5, left: 0, gapX: 0, gapY: 0 },          // 24 per sheet (e.g. Avery 3474)
  { id: 'a4_2x7', page: 'a4', cols: 2, rows: 7, w: 99.1, h: 38.1, top: 15.1, left: 4.65, gapX: 2.5, gapY: 0 }, // 14 per sheet (Avery L7163)
  { id: 'a4_4x10', page: 'a4', cols: 4, rows: 10, w: 48.5, h: 25.4, top: 21.5, left: 8, gapX: 0, gapY: 0 },     // 40 per sheet (Avery 3657)
  { id: 'letter_3x10', page: 'letter', cols: 3, rows: 10, w: 66.7, h: 25.4, top: 12.7, left: 4.8, gapX: 3.2, gapY: 0 }, // 30 per sheet (Avery 5160)
]

export const layoutById = (id: unknown): LabelLayout => LABEL_LAYOUTS.find(l => l.id === id) || LABEL_LAYOUTS[0]
export const perSheet = (l: LabelLayout) => l.cols * l.rows
export const PAGE_MM: Record<LabelLayout['page'], { w: number; h: number }> = { a4: { w: 210, h: 297 }, letter: { w: 215.9, h: 279.4 } }

/** Top-left corner (mm, from the page's top-left) of label `index` on its sheet. */
export function labelBox(l: LabelLayout, index: number): { page: number; x: number; y: number } {
  const per = perSheet(l)
  const page = Math.floor(index / per)
  const k = index % per
  const col = k % l.cols
  const row = Math.floor(k / l.cols)
  return { page, x: l.left + col * (l.w + l.gapX), y: l.top + row * (l.h + l.gapY) }
}

/** Public registration URL printed in the QR code. */
export const serialUrl = (base: string, slug: string, serial: string) =>
  `${base.replace(/\/+$/, '')}/warranty/${encodeURIComponent(slug)}?s=${encodeURIComponent(serial)}`
