// Branded quote PDF (roadmap #56). pdf-lib + fontkit: Arabic is shaped by
// fontkit (Noto Sans Arabic), Latin / digits use Noto Sans, and a small bidi
// pass splits mixed text into runs so numbers stay left-to-right inside Arabic
// lines. Arabic quotes are laid out right-to-left (columns, alignment, totals
// block mirrored). Fonts: public/fonts/pdf (SIL OFL, subset).
import fs from 'fs'
import path from 'path'
import { PDFDocument, rgb, type PDFFont, type PDFPage, type PDFImage, type RGB } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import type { QuoteRow } from './quotes'
import { formatMoney } from './core/quote-math'
import type { GrowthSettings } from './settings'
import { publicBaseUrl } from './urls'

// ── Labels ────────────────────────────────────────────────────────────────
const LABELS = {
  en: { title: 'QUOTE', number: 'Quote no.', date: 'Date', valid: 'Valid until', bill_to: 'Prepared for', item: 'Item', qty: 'Qty', price: 'Unit price', tax: 'Tax', amount: 'Amount', subtotal: 'Subtotal', discount: 'Discount', tax_total: 'Tax', total: 'Total', terms: 'Terms and conditions', notes: 'Notes', page: 'Page {n} of {t}', accepted: 'Accepted on {date} by {name}', declined: 'Declined on {date}', tax_id: 'Tax ID' },
  ar: { title: 'عرض سعر', number: 'رقم العرض', date: 'التاريخ', valid: 'صالح حتى', bill_to: 'مُعدّ لـ', item: 'البند', qty: 'الكمية', price: 'سعر الوحدة', tax: 'الضريبة', amount: 'المبلغ', subtotal: 'المجموع الفرعي', discount: 'الخصم', tax_total: 'الضريبة', total: 'الإجمالي', terms: 'الشروط والأحكام', notes: 'ملاحظات', page: 'صفحة {n} من {t}', accepted: 'قُبل في {date} بواسطة {name}', declined: 'رُفض في {date}', tax_id: 'الرقم الضريبي' },
  fr: { title: 'DEVIS', number: 'Devis n°', date: 'Date', valid: 'Valable jusqu’au', bill_to: 'Préparé pour', item: 'Article', qty: 'Qté', price: 'Prix unitaire', tax: 'TVA', amount: 'Montant', subtotal: 'Sous-total', discount: 'Remise', tax_total: 'TVA', total: 'Total', terms: 'Conditions', notes: 'Notes', page: 'Page {n} sur {t}', accepted: 'Accepté le {date} par {name}', declined: 'Refusé le {date}', tax_id: 'N° TVA' },
  tr: { title: 'TEKLİF', number: 'Teklif no.', date: 'Tarih', valid: 'Geçerlilik', bill_to: 'Hazırlanan', item: 'Ürün / Hizmet', qty: 'Adet', price: 'Birim fiyat', tax: 'KDV', amount: 'Tutar', subtotal: 'Ara toplam', discount: 'İndirim', tax_total: 'KDV', total: 'Toplam', terms: 'Şartlar ve koşullar', notes: 'Notlar', page: 'Sayfa {n} / {t}', accepted: '{date} tarihinde {name} tarafından onaylandı', declined: '{date} tarihinde reddedildi', tax_id: 'Vergi no.' },
} as const
type Labels = { [K in keyof (typeof LABELS)['en']]: string }

// ── Fonts ─────────────────────────────────────────────────────────────────
const FONT_FILES = { latin: 'NotoSans-Regular.ttf', latinBold: 'NotoSans-Bold.ttf', arabic: 'NotoSansArabic-Regular.ttf', arabicBold: 'NotoSansArabic-Bold.ttf' } as const
type FontKey = keyof typeof FONT_FILES
const fontCache = new Map<FontKey, Uint8Array>()

async function fontBytes(key: FontKey): Promise<Uint8Array> {
  const hit = fontCache.get(key)
  if (hit) return hit
  const file = FONT_FILES[key]
  let bytes: Uint8Array | null = null
  for (const dir of [path.join(process.cwd(), 'public', 'fonts', 'pdf')]) {
    try { bytes = new Uint8Array(fs.readFileSync(path.join(dir, file))); break } catch { /* try next */ }
  }
  if (!bytes) {
    // Serverless bundles may not ship /public: fetch it from the site itself.
    const r = await fetch(`${publicBaseUrl()}/fonts/pdf/${file}`)
    if (!r.ok) throw new Error(`font ${file} unavailable (${r.status})`)
    bytes = new Uint8Array(await r.arrayBuffer())
  }
  fontCache.set(key, bytes)
  return bytes
}

interface Fonts { latin: PDFFont; latinBold: PDFFont; arabic: PDFFont; arabicBold: PDFFont }

// ── Bidi runs ─────────────────────────────────────────────────────────────
const isArabicChar = (c: string) => /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/.test(c)
const isStrongLatin = (c: string) => /[A-Za-z0-9À-ɏ€£$¥₺₹%]/.test(c)
const AR_DIGITS = /[٠-٩۰-۹]/g

export interface Run { text: string; rtl: boolean }

const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' }

/**
 * Split text into directional runs (logical order) — a small subset of the
 * Unicode bidi algorithm: strong Arabic (R) and Latin letters / digits (L);
 * neutrals between two runs of the same direction join them, otherwise they
 * take the paragraph direction. Brackets in R runs are mirrored.
 */
export function bidiRuns(input: string, paragraphRtl = false): Run[] {
  // Bidi control marks (Intl adds RLM to Arabic currency) are dropped: the runs carry the direction.
  const chars = Array.from(input.replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '').replace(AR_DIGITS, d => String(d.charCodeAt(0) & 0xf)))
  // A sign right before a digit belongs to the number ("-12.50", "+966…").
  const cls: Array<'L' | 'R' | 'N'> = chars.map((ch, i) => (isArabicChar(ch) ? 'R' : isStrongLatin(ch) || (/[-+]/.test(ch) && /[0-9]/.test(chars[i + 1] || '')) ? 'L' : 'N'))
  // Resolve neutral sequences.
  for (let i = 0; i < cls.length; i++) {
    if (cls[i] !== 'N') continue
    let j = i
    while (j < cls.length && cls[j] === 'N') j++
    const before = i > 0 ? cls[i - 1] : null
    const after = j < cls.length ? cls[j] : null
    const para = paragraphRtl ? 'R' : 'L'
    const dir = before && after && before === after ? before : (before && !after && before === para) || (!before && after && after === para) ? para : para
    for (let k = i; k < j; k++) cls[k] = dir
    i = j - 1
  }
  const runs: Run[] = []
  chars.forEach((ch, i) => {
    const rtl = cls[i] === 'R'
    const c = rtl && MIRROR[ch] ? MIRROR[ch] : ch
    const last = runs[runs.length - 1]
    if (last && last.rtl === rtl) last.text += c
    else runs.push({ text: c, rtl })
  })
  return runs
}

class Writer {
  private fonts: Fonts
  constructor(fonts: Fonts) { this.fonts = fonts }
  font(rtl: boolean, bold: boolean) { return rtl ? (bold ? this.fonts.arabicBold : this.fonts.arabic) : (bold ? this.fonts.latinBold : this.fonts.latin) }
  width(text: string, size: number, bold = false, rtl = false): number {
    return bidiRuns(text, rtl).reduce((w, r) => w + this.font(r.rtl, bold).widthOfTextAtSize(r.text, size), 0)
  }
  /** Draw one line. `x` is the start edge in the paragraph direction (right edge for RTL). */
  draw(page: PDFPage, text: string, o: { x: number; y: number; size: number; bold?: boolean; color?: RGB; rtl: boolean; align?: 'start' | 'end' | 'center'; width?: number }) {
    const runs = bidiRuns(text, o.rtl)
    const widths = runs.map(r => this.font(r.rtl, !!o.bold).widthOfTextAtSize(r.text, o.size))
    const total = widths.reduce((a, b) => a + b, 0)
    const box = o.width ?? 0
    // Left edge of the whole line in page coordinates.
    let left: number
    const align = o.align || 'start'
    if (o.rtl) {
      const right = align === 'start' ? o.x : align === 'end' ? o.x - box + total : o.x - (box - total) / 2
      left = right - total
    } else {
      left = align === 'start' ? o.x : align === 'end' ? o.x + box - total : o.x + (box - total) / 2
    }
    // Visual order: RTL paragraph → runs right-to-left.
    const order = o.rtl ? runs.map((_, i) => runs.length - 1 - i) : runs.map((_, i) => i)
    let cx = left
    for (const i of order) {
      const r = runs[i]
      page.drawText(r.text, { x: cx, y: o.y, size: o.size, font: this.font(r.rtl, !!o.bold), color: o.color || INK })
      cx += widths[i]
    }
  }
  wrap(text: string, size: number, maxWidth: number, bold = false): string[] {
    const out: string[] = []
    for (const para of String(text || '').split(/\r?\n/)) {
      const words = para.split(/\s+/).filter(Boolean)
      let line = ''
      for (const w of words) {
        const next = line ? `${line} ${w}` : w
        if (this.width(next, size, bold) <= maxWidth || !line) line = next
        else { out.push(line); line = w }
        // A single word longer than the line: hard-split it.
        while (this.width(line, size, bold) > maxWidth && line.length > 1) {
          let cut = line.length - 1
          while (cut > 1 && this.width(line.slice(0, cut), size, bold) > maxWidth) cut--
          out.push(line.slice(0, cut)); line = line.slice(cut)
        }
      }
      out.push(line)
    }
    return out
  }
}

const INK = rgb(0.024, 0.137, 0.149)
const MUTED = rgb(0.29, 0.4, 0.41)
const LINE = rgb(0.867, 0.91, 0.902)
const SOFT = rgb(0.969, 0.98, 0.976)

function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return rgb(0.043, 0.541, 0.573)
  const n = parseInt(m[1], 16)
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

async function loadLogo(doc: PDFDocument, url: string): Promise<PDFImage | null> {
  if (!url) return null
  try {
    const { safeFetch } = await import('@/lib/security')
    const r = await safeFetch(url, { httpsOnly: true, maxBytes: 2 * 1024 * 1024, timeoutMs: 6000 })
    if (r.status !== 200) return null
    const b = r.body
    if (b[0] === 0x89 && b[1] === 0x50) return await doc.embedPng(b)
    if (b[0] === 0xff && b[1] === 0xd8) return await doc.embedJpg(b)
    return null
  } catch {
    return null
  }
}

function fmtDate(iso: string | null | undefined, lang: string): string {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)
  if (Number.isNaN(d.getTime())) return '—'
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang
  try { return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d) } catch { return d.toISOString().slice(0, 10) }
}

const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m)

export async function renderQuotePdf(q: QuoteRow, settings: GrowthSettings, company: string): Promise<Uint8Array> {
  const lang = (q.language in LABELS ? q.language : 'en') as keyof typeof LABELS
  const L: Labels = LABELS[lang]
  const rtl = lang === 'ar'
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const [latin, latinBold, arabic, arabicBold] = await Promise.all((['latin', 'latinBold', 'arabic', 'arabicBold'] as FontKey[]).map(async k => doc.embedFont(await fontBytes(k), { subset: true })))
  const W = new Writer({ latin, latinBold, arabic, arabicBold })
  const brand = hexToRgb(settings.brand.color)
  const logo = await loadLogo(doc, settings.brand.logo_url)
  doc.setTitle(`${L.title} ${q.number}`)
  doc.setAuthor(company || 'WABEK')
  doc.setCreator('WABEK')
  doc.setLanguage(lang)

  const PW = 595.28, PH = 841.89, M = 44
  const CW = PW - 2 * M
  // Mirror an x position (start-based, from the left margin) for RTL.
  const X = (fromStart: number, width = 0) => (rtl ? PW - M - fromStart - width : M + fromStart)
  const SX = (fromStart: number) => (rtl ? PW - M - fromStart : M + fromStart) // start edge for W.draw
  const money = (n: number) => formatMoney(n, q.currency, lang)

  const pages: PDFPage[] = []
  let page!: PDFPage
  let y = 0
  const newPage = () => {
    page = doc.addPage([PW, PH]); pages.push(page)
    page.drawRectangle({ x: 0, y: PH - 6, width: PW, height: 6, color: brand })
    y = PH - M
  }
  newPage()

  // ── Header: logo + company (start side) · title block (end side) ──
  let headerBottom = y
  let cy = y
  if (logo) {
    const h = 46, w = Math.min(160, (logo.width / logo.height) * h)
    page.drawImage(logo, { x: X(0, w), y: cy - h, width: w, height: h })
    cy -= h + 10
  }
  W.draw(page, company || ' ', { x: SX(0), y: cy - 14, size: 15, bold: true, rtl })
  cy -= 20
  for (const line of [settings.brand.address, [settings.brand.phone, settings.brand.email].filter(Boolean).join(' · '), settings.brand.website, settings.brand.tax_id ? `${L.tax_id}: ${settings.brand.tax_id}` : ''].filter(Boolean)) {
    for (const l of W.wrap(line, 9, CW * 0.5)) { W.draw(page, l, { x: SX(0), y: cy - 10, size: 9, color: MUTED, rtl }); cy -= 13 }
  }
  headerBottom = Math.min(headerBottom, cy)

  // Title block on the end side.
  let ty = y
  const endW = CW * 0.42
  const endStart = CW - endW
  W.draw(page, L.title, { x: SX(endStart), y: ty - 22, size: 24, bold: true, color: brand, rtl, align: 'end', width: endW })
  ty -= 36
  for (const [k, v] of [[L.number, q.number], [L.date, fmtDate(q.sent_at || q.created_at, lang)], [L.valid, fmtDate(q.valid_until, lang)]] as const) {
    W.draw(page, k, { x: SX(endStart), y: ty - 10, size: 9, color: MUTED, rtl })
    W.draw(page, v, { x: SX(endStart), y: ty - 10, size: 10, bold: true, rtl, align: 'end', width: endW })
    ty -= 16
  }
  y = Math.min(headerBottom, ty) - 18

  // ── Prepared for ──
  const billLines = [q.customer_name, q.customer_company, q.customer_phone ? `+${q.customer_phone}` : '', q.customer_email].filter(Boolean) as string[]
  const boxH = 24 + billLines.length * 14
  page.drawRectangle({ x: M, y: y - boxH, width: CW, height: boxH, color: SOFT, borderColor: LINE, borderWidth: 0.8 })
  W.draw(page, L.bill_to, { x: SX(12), y: y - 16, size: 8.5, color: MUTED, rtl })
  let by = y - 30
  billLines.forEach((l, i) => { W.draw(page, l, { x: SX(12), y: by, size: i === 0 ? 11 : 9.5, bold: i === 0, rtl }); by -= 14 })
  y -= boxH + 14
  if (q.title) {
    for (const l of W.wrap(q.title, 12, CW)) { W.draw(page, l, { x: SX(0), y: y - 12, size: 12, bold: true, rtl }); y -= 17 }
    y -= 6
  }

  // ── Items table ──
  // Columns from the start side: #, item, qty, price, tax, amount.
  const cols = [
    { key: 'n', w: 22, align: 'start' as const },
    { key: 'item', w: CW - 22 - 46 - 84 - 46 - 92, align: 'start' as const },
    { key: 'qty', w: 46, align: 'end' as const },
    { key: 'price', w: 84, align: 'end' as const },
    { key: 'tax', w: 46, align: 'end' as const },
    { key: 'amount', w: 92, align: 'end' as const },
  ]
  const colStart = (i: number) => cols.slice(0, i).reduce((a, c) => a + c.w, 0)
  const drawHeader = () => {
    page.drawRectangle({ x: M, y: y - 22, width: CW, height: 22, color: brand })
    const heads = ['#', L.item, L.qty, L.price, L.tax, L.amount]
    heads.forEach((h, i) => W.draw(page, h, { x: SX(colStart(i) + 6), y: y - 15, size: 8.5, bold: true, color: rgb(1, 1, 1), rtl, align: cols[i].align, width: cols[i].w - 12 }))
    y -= 22
  }
  drawHeader()
  const qtyText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))
  q.items.forEach((it, idx) => {
    const nameLines = W.wrap(it.name, 10, cols[1].w - 12, true)
    const descLines = it.description ? W.wrap(it.description, 8.5, cols[1].w - 12) : []
    const extra = it.discount_pct ? 1 : 0
    const rowH = 10 + nameLines.length * 13 + descLines.length * 11 + extra * 11
    if (y - rowH < M + 60) { newPage(); drawHeader() }
    if (idx % 2 === 1) page.drawRectangle({ x: M, y: y - rowH, width: CW, height: rowH, color: SOFT })
    const top = y - 15
    W.draw(page, String(idx + 1), { x: SX(colStart(0) + 6), y: top, size: 9, color: MUTED, rtl })
    let ly = top
    nameLines.forEach(l => { W.draw(page, l, { x: SX(colStart(1) + 6), y: ly, size: 10, bold: true, rtl }); ly -= 13 })
    descLines.forEach(l => { W.draw(page, l, { x: SX(colStart(1) + 6), y: ly, size: 8.5, color: MUTED, rtl }); ly -= 11 })
    if (it.discount_pct) W.draw(page, `-${it.discount_pct}%`, { x: SX(colStart(1) + 6), y: ly, size: 8.5, color: brand, rtl })
    W.draw(page, qtyText(it.qty), { x: SX(colStart(2) + 6), y: top, size: 9.5, rtl, align: 'end', width: cols[2].w - 12 })
    W.draw(page, money(it.unit_price), { x: SX(colStart(3) + 6), y: top, size: 9.5, rtl, align: 'end', width: cols[3].w - 12 })
    W.draw(page, it.tax_pct ? `${it.tax_pct}%` : '—', { x: SX(colStart(4) + 6), y: top, size: 9.5, rtl, align: 'end', width: cols[4].w - 12 })
    W.draw(page, money(it.net), { x: SX(colStart(5) + 6), y: top, size: 9.5, bold: true, rtl, align: 'end', width: cols[5].w - 12 })
    y -= rowH
    page.drawLine({ start: { x: M, y }, end: { x: M + CW, y }, thickness: 0.6, color: LINE })
  })

  // ── Totals (end side) ──
  const rows: Array<[string, string, boolean]> = [[L.subtotal, money(q.subtotal), false]]
  if (q.discount_total > 0) rows.push([q.discount_type === 'percent' ? `${L.discount} (${q.discount_value}%)` : L.discount, `-${money(q.discount_total)}`, false])
  if (q.tax_total > 0) rows.push([L.tax_total, money(q.tax_total), false])
  const totalsH = rows.length * 18 + 34
  if (y - totalsH < M + 40) newPage()
  y -= 12
  const tW = 230, tStart = CW - tW
  rows.forEach(([k, v]) => {
    W.draw(page, k, { x: SX(tStart), y: y - 12, size: 9.5, color: MUTED, rtl })
    W.draw(page, v, { x: SX(tStart), y: y - 12, size: 9.5, rtl, align: 'end', width: tW })
    y -= 18
  })
  page.drawRectangle({ x: X(tStart, tW), y: y - 30, width: tW, height: 28, color: brand })
  W.draw(page, L.total, { x: SX(tStart + 10), y: y - 20, size: 11, bold: true, color: rgb(1, 1, 1), rtl })
  W.draw(page, money(q.total), { x: SX(tStart + 10), y: y - 20, size: 12, bold: true, color: rgb(1, 1, 1), rtl, align: 'end', width: tW - 20 })
  y -= 48

  // ── Decision stamp ──
  if (q.status === 'accepted' || q.status === 'declined') {
    const txt = q.status === 'accepted'
      ? fill(L.accepted, { date: fmtDate(q.accepted_at, lang), name: q.decision_name || q.customer_name || '' })
      : fill(L.declined, { date: fmtDate(q.declined_at, lang) })
    const color = q.status === 'accepted' ? rgb(0.086, 0.396, 0.204) : rgb(0.639, 0.161, 0.231)
    W.draw(page, txt, { x: SX(0), y: y, size: 10, bold: true, color, rtl })
    y -= 22
  }

  // ── Terms and notes ──
  for (const [label, body] of [[L.terms, q.terms], [L.notes, q.notes]] as const) {
    if (!body) continue
    const lines = W.wrap(body, 9, CW)
    if (y - 30 < M + 30) newPage()
    W.draw(page, label, { x: SX(0), y: y - 10, size: 10, bold: true, rtl })
    y -= 24
    for (const l of lines) {
      if (y < M + 30) newPage()
      W.draw(page, l, { x: SX(0), y, size: 9, color: MUTED, rtl })
      y -= 13
    }
    y -= 10
  }

  // ── Footer on every page ──
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: M, y: M - 6 }, end: { x: PW - M, y: M - 6 }, thickness: 0.6, color: LINE })
    if (settings.brand.footer) W.draw(p, W.wrap(settings.brand.footer, 8, CW - 80)[0] || '', { x: SX(0), y: M - 20, size: 8, color: MUTED, rtl })
    W.draw(p, fill(L.page, { n: String(i + 1), t: String(pages.length) }), { x: SX(CW - 80), y: M - 20, size: 8, color: MUTED, rtl, align: 'end', width: 80 })
  })

  return doc.save()
}
