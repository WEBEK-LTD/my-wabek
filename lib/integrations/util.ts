// Small pure helpers shared by the connectors (no server-only imports).
import type { HttpClient, HttpRequest, HttpResponse, NormalizedCustomer, OrderStage, ShipmentStage, TrackingResult } from './types'
import { ConnectorError } from './types'
import { toLatinDigits } from '../bot-text'
import { CALLING_CODES } from '../number-health/countries'
import { isHiddenNumber } from '../channels/types'

/** fetch-based HTTP client with a timeout, JSON / form bodies and query params. */
export const fetchHttp: HttpClient = async <T,>(req: HttpRequest): Promise<HttpResponse<T>> => {
  const url = withQuery(req.url, req.query)
  const headers: Record<string, string> = { Accept: 'application/json', ...(req.headers || {}) }
  let body: string | undefined = req.body
  if (req.json !== undefined) { body = JSON.stringify(req.json); headers['Content-Type'] = headers['Content-Type'] || 'application/json' }
  else if (req.form) { body = new URLSearchParams(req.form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded' }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), req.timeoutMs || 20000)
  try {
    const r = await fetch(url, { method: req.method || (body ? 'POST' : 'GET'), headers, body, signal: ctrl.signal })
    const text = await r.text()
    let data: unknown = text
    try { data = text ? JSON.parse(text) : null } catch { /* not JSON (XML / text) */ }
    const h: Record<string, string> = {}
    r.headers.forEach((v, k) => { h[k.toLowerCase()] = v })
    return { status: r.status, ok: r.ok, headers: h, data: data as T, text }
  } catch (e) {
    const aborted = (e as Error)?.name === 'AbortError'
    throw new ConnectorError(aborted ? 'provider_timeout' : 'provider_unreachable', aborted ? 'The provider did not answer in time' : 'Could not reach the provider')
  } finally {
    clearTimeout(timer)
  }
}

export function withQuery(url: string, query?: HttpRequest['query']): string {
  if (!query) return url
  const qs = Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&')
  if (!qs) return url
  return url + (url.includes('?') ? '&' : '?') + qs
}

/** The keys work, but were not given the permission this request needs. */
export const missingPermission = (r: HttpResponse): boolean => r.status === 403 || (r.status === 401 && /SCOPE_MISMATCH|insufficient_scope/i.test(r.text || ''))

/** Throw a ConnectorError for a non-2xx answer (401 → auth_failed, no permission for this one request → forbidden). */
export function ensureOk<T>(r: HttpResponse<T>, what: string): HttpResponse<T> {
  if (r.ok) return r
  const code = missingPermission(r) ? 'forbidden' : r.status === 401 ? 'auth_failed' : r.status === 404 ? 'not_found' : r.status === 429 ? 'rate_limited' : 'provider_error'
  throw new ConnectorError(code, `${what} failed (HTTP ${r.status})`, r.status, providerMessage(r.data) || r.text.slice(0, 300))
}

/** Best-effort error text from a provider's JSON error body. */
export function providerMessage(data: unknown): string {
  if (!data || typeof data !== 'object') return ''
  const d = data as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const m = d.message || d.error_description || d.error?.message || d.errors?.[0]?.message || d.errors?.[0]?.detail || d.Message || d.error
  return typeof m === 'string' ? m.slice(0, 300) : ''
}

/** Excel writes long numbers as "9.66501E+11"; a CSV saved like that has lost the last digits. */
export function isExcelNumber(raw: unknown): boolean {
  return /^\+?\d+([.,٫]\d+)?E\+?\d+$/i.test(toLatinDigits(String(raw ?? '')).trim())
}

/** Digits only; 00 prefix and "(0)" dropped; a local number gets `defaultCc` when given. '' when it cannot be a phone number. */
export function normalizePhone(raw: unknown, defaultCc?: string): string {
  if (raw === null || raw === undefined || isExcelNumber(raw) || isHiddenNumber(raw)) return ''
  const text = toLatinDigits(String(raw))
  const intl = /^\D*(\+|00)/.test(text)
  let s = (intl ? text.replace('(0)', '') : text).replace(/\D/g, '').replace(/^00/, '')
  if (defaultCc && s.startsWith('0')) s = defaultCc + s.replace(/^0+/, '')
  else if (defaultCc && !intl && s.length <= 10 && !s.startsWith(defaultCc)) s = defaultCc + s
  return s.length >= 8 && s.length <= 15 ? s : ''
}

export type PhoneProblem = 'missing_phone' | 'excel_phone' | 'invalid_phone' | 'local_phone'

/** Why a typed or imported number cannot be saved; null when normalizePhone gives a number with its country code. */
export function phoneProblem(raw: unknown, defaultCc?: string): PhoneProblem | null {
  if (!String(raw ?? '').trim()) return 'missing_phone'
  const phone = normalizePhone(raw, defaultCc)
  if (!phone) return isExcelNumber(raw) ? 'excel_phone' : 'invalid_phone'
  return phone.startsWith('0') ? 'local_phone' : null
}

/** The ways a contact's number can be stored: digits today, with "+" or "00" in front in older rows. */
export const storedForms = (phone: string): string[] => [phone, `+${phone}`, `00${phone}`]
export const plainPhone = (stored: string): string => stored.replace(/^(\+|00)/, '')

/** Calling code of a country (ISO-2, as stores write it in an address); '' = unknown. */
export const callingCode = (iso2: unknown): string => {
  const country = str(iso2).trim().toUpperCase()
  return SHARED_CODES[country] || CALLING_CODES.find(c => c.iso2 === country)?.code || ''
}
const SHARED_CODES: Record<string, string> = { CA: '1', PR: '1', DO: '1', JM: '1', TT: '1', BS: '1', BB: '1', KZ: '7' }

/** Phone from a country code + national number pair (Salla / Zid style). */
export function joinPhone(code: unknown, num: unknown): string {
  const c = String(code ?? '').replace(/[^\d]/g, '')
  const n = String(num ?? '').replace(/[^\d]/g, '').replace(/^0+/, '')
  if (!n) return ''
  if (c && !n.startsWith(c)) return normalizePhone('+' + c + n)
  return normalizePhone('+' + n)
}

export function num(v: unknown, fallback = 0): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback
  if (v && typeof v === 'object' && 'amount' in (v as object)) return num((v as { amount: unknown }).amount, fallback)
  const n = parseFloat(String(v ?? '').replace(/[^\d.-]/g, ''))
  return Number.isFinite(n) ? n : fallback
}

/** A record without a real name: empty, or just the phone number. */
export const nameless = (name: unknown): boolean => !/\p{L}/u.test(str(name))

export function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v)
}

export function fullName(first?: unknown, last?: unknown, fallback = ''): string {
  return [str(first).trim(), str(last).trim()].filter(Boolean).join(' ') || fallback
}

export function customer(partial: Partial<NormalizedCustomer> & { externalId: string }): NormalizedCustomer {
  return { name: '', phone: '', ...partial }
}

/** Map free-form status text to an OrderStage using keyword tables. */
export function stageFromText(text: unknown): OrderStage {
  const s = str(text).toLowerCase()
  if (!s) return 'unknown'
  if (/(refund|returned|مسترجع|استرجاع|iade)/.test(s)) return 'refunded'
  if (/(cancel|declin|void|reject|ملغي|إلغاء|iptal)/.test(s)) return 'cancelled'
  if (/(deliver|completed|complete|تم التوصيل|تم التنفيذ|teslim)/.test(s)) return 'delivered'
  if (/(ship|fulfil|dispatch|in_transit|delivering|تم الشحن|جاري التوصيل|kargo)/.test(s)) return 'shipped'
  if (/(process|prepar|picking|invoiced|جاري التجهيز|hazırlan)/.test(s)) return 'processing'
  if (/(paid|confirm|approved|accepted|authorized|مدفوع|مؤكد|onay)/.test(s)) return 'confirmed'
  if (/(pending|new|created|unpaid|awaiting|بانتظار|جديد|yeni|bekle)/.test(s)) return 'pending'
  return 'unknown'
}

export function shipmentStageFromText(text: unknown): ShipmentStage {
  const s = str(text).toLowerCase()
  if (!s) return 'unknown'
  if (/(return|rto|iade)/.test(s)) return 'returned'
  if (/(cancel|iptal)/.test(s)) return 'cancelled'
  if (/(not delivered|failed|unsuccessful|attempt|refused|teslim edilemedi)/.test(s)) return 'failed_attempt'
  if (/(delivered|teslim edildi|tesl[iı]m)/.test(s)) return 'delivered'
  if (/(out for delivery|with courier|dağıtım|dagitim|delivering)/.test(s)) return 'out_for_delivery'
  if (/(picked|collected|pickup|received at|alındı)/.test(s)) return 'picked_up'
  if (/(transit|departed|arrived|hub|transfer|yolda|aktarma|forward)/.test(s)) return 'in_transit'
  if (/(created|registered|information received|data received|new|oluşturuldu)/.test(s)) return 'created'
  return 'unknown'
}

/**
 * Asks a carrier about one number after the other. A number it does not know is
 * the result for that number only; refused keys or a carrier that is down end
 * the run, and what was read until then counts.
 */
export async function trackEach(numbers: string[], until: number | undefined, one: (n: string) => Promise<TrackingResult>): Promise<TrackingResult[]> {
  const out: TrackingResult[] = []
  for (const n of numbers) {
    if (until && out.length && Date.now() >= until) break
    try { out.push(await one(n)) } catch (e) {
      const own = e instanceof ConnectorError && ['not_found', 'provider_error'].includes(e.code) && (e.status ?? 500) < 500
      if (own) { out.push({ trackingNumber: n, stage: 'unknown', description: '', events: [] }); continue }
      if (out.length) break
      throw e
    }
  }
  return out
}

/** Constant-time string compare (webhook signatures). */
export function safeEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let r = 0
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return r === 0
}

export function header(h: Record<string, string | string[] | undefined>, name: string): string {
  const v = h[name.toLowerCase()] ?? h[name]
  return Array.isArray(v) ? str(v[0]) : str(v)
}

export function parseJson(raw: string): any { // eslint-disable-line @typescript-eslint/no-explicit-any
  try { return JSON.parse(raw) } catch { return null }
}

export const isoDate = (d: Date | string = new Date()) => (typeof d === 'string' ? d : d.toISOString()).slice(0, 10)

/** Escape text for an XML element body (SOAP carriers). */
export function xmlEscape(v: unknown): string {
  return str(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
}

/** First text content of <tag> (namespace prefix ignored) in an XML string. */
export function xmlTag(xml: string, tag: string): string {
  const m = new RegExp(`<(?:\\w+:)?${tag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i').exec(xml || '')
  return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : ''
}

/** Every <tag>…</tag> block in an XML string. */
export function xmlBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:\\w+:)?${tag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'gi')
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(xml || ''))) out.push(m[1])
  return out
}
