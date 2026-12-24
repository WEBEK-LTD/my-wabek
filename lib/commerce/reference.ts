// Payment references for manual transfers (InstaPay, Vodafone Cash, bank) and
// the matching used by receipt reading, plus the chat keywords customers can
// send. Pure functions.

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** "WB" + order number + 2-char check: e.g. WB1042K7. Unique per account with the order number. */
export function makePaymentReference(orderNumber: number, rand: () => number = Math.random): string {
  const a = ALPHABET[Math.floor(rand() * ALPHABET.length) % ALPHABET.length]
  const b = ALPHABET[Math.floor(rand() * ALPHABET.length) % ALPHABET.length]
  return `WB${Math.max(1, Math.floor(orderNumber))}${a}${b}`
}

/** Upper-case, no spaces / dashes, Arabic-Indic digits → ASCII. */
export function normalizeReference(s: unknown): string {
  return String(s ?? '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

/** References that appear in a free text (receipt OCR, transfer note): WB<digits><2 chars>. */
export function findReferences(text: unknown): string[] {
  const raw = String(text ?? '')
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .toUpperCase()
  const out = new Set<string>()
  for (const m of raw.matchAll(/(?<![A-Z0-9])W\s*B\s*-?\s*(\d{1,9})\s*-?\s*([A-Z2-9]{2})(?![A-Z0-9])/g)) out.add(`WB${m[1]}${m[2]}`)
  return [...out]
}

export interface MatchCandidate {
  id: string
  total: number
  amount_paid: number
  currency: string
  payment_reference?: string | null
  customer_phone?: string | null
  created_at: string
}

export interface MatchInput { amount?: number | null; currency?: string | null; reference?: string | null; phone?: string | null; text?: string | null }

/**
 * Scores how well an order matches a transfer: reference (strongest), amount
 * equal to what is still due, same customer phone, same currency. Returns
 * candidates with score > 0, best first.
 */
export function rankPaymentMatches<T extends MatchCandidate>(orders: T[], input: MatchInput): { order: T; score: number; reasons: string[] }[] {
  const refs = new Set<string>([
    ...(input.reference ? [normalizeReference(input.reference)] : []),
    ...findReferences(input.text),
  ])
  const phone = String(input.phone || '').replace(/\D/g, '')
  const out: { order: T; score: number; reasons: string[] }[] = []
  for (const o of orders) {
    let score = 0
    const reasons: string[] = []
    if (o.payment_reference && refs.has(normalizeReference(o.payment_reference))) { score += 100; reasons.push('reference') }
    const due = Math.round((Number(o.total) - Number(o.amount_paid || 0)) * 1000) / 1000
    if (input.amount !== null && input.amount !== undefined && Number.isFinite(Number(input.amount))) {
      const amt = Number(input.amount)
      if (Math.abs(amt - due) < 0.01) { score += 40; reasons.push('amount_due') }
      else if (Math.abs(amt - Number(o.total)) < 0.01) { score += 30; reasons.push('amount_total') }
    }
    const op = String(o.customer_phone || '').replace(/\D/g, '')
    if (phone && op && (op.endsWith(phone.slice(-9)) || phone.endsWith(op.slice(-9)))) { score += 25; reasons.push('phone') }
    if (input.currency && String(input.currency).toUpperCase() === o.currency) { score += 5; reasons.push('currency') }
    if (score > 5) out.push({ order: o, score, reasons })
  }
  return out.sort((a, b) => b.score - a.score || b.order.created_at.localeCompare(a.order.created_at))
}

// ── Chat keywords ────────────────────────────────────────────────────────────
export type ChatCommand =
  | { kind: 'notify_stock'; code: string }
  | { kind: 'notify_price'; code: string }
  | { kind: 'pause_subscription' }
  | { kind: 'resume_subscription' }

/**
 * Commands a customer can type (any case, Arabic / Turkish / French aliases):
 *   NOTIFY <code> · نبهني <code>       → back-in-stock alert
 *   PRICE <code>  · سعر <code>         → price-drop alert
 *   PAUSE · تأجيل · DURDUR · PAUSE      → pause a recurring order ("إيقاف" of older reminders is an
 *                                         opt-out word: lib/wa-inbound/open-questions)
 *   RESUME · استئناف · DEVAM · REPRENDRE → resume it
 * Interactive button ids "cm:notify:<productId>" / "cm:price:<productId>" map the same way.
 */
export function parseChatCommand(text: unknown): ChatCommand | null {
  const s = String(text ?? '').trim()
  if (!s || s.length > 80) return null
  const btn = s.match(/^cm:(notify|price):([A-Za-z0-9_-]{1,64})$/)
  if (btn) return { kind: btn[1] === 'notify' ? 'notify_stock' : 'notify_price', code: btn[2] }
  const m = s.match(/^(notify|نبهني|نبّهني|haber ver|alerte)\s+#?([\p{L}\p{N}_.-]{1,64})$/iu)
  if (m) return { kind: 'notify_stock', code: m[2] }
  const p = s.match(/^(price|سعر|fiyat|prix)\s+#?([\p{L}\p{N}_.-]{1,64})$/iu)
  if (p) return { kind: 'notify_price', code: p[2] }
  const w = s.toLowerCase().replace(/["'«»“”.!]/g, '').trim()
  if (['pause', 'تأجيل', 'تاجيل', 'إيقاف', 'ايقاف', 'durdur'].includes(w)) return { kind: 'pause_subscription' }
  if (['resume', 'استئناف', 'استئناف الطلب', 'devam', 'reprendre'].includes(w)) return { kind: 'resume_subscription' }
  return null
}
