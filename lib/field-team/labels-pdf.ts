// Warranty label sheets (roadmap #118): one QR code + serial per sticker on
// common A4 / Letter label sheets. Vector QR (crisp at any printer DPI).
// Pure apart from pdf-lib — fonts are passed in (tests use the repo's fonts).
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { qrMatrix } from '@/lib/appointments/qr'
import { baseDirection, visualRuns } from '@/lib/crm-support/arabic-shape'
import { PAGE_MM, labelBox, layoutById, type LabelLayout } from './core/serials'

const MM = 72 / 25.4
const INK = rgb(0.02, 0.12, 0.14)
const MUTED = rgb(0.35, 0.42, 0.44)

export interface LabelSheetInput {
  layout: string
  product: string
  caption: string              // e.g. "Scan to register your warranty"
  items: { serial: string; url: string }[]
  fonts: { regular: Uint8Array; bold: Uint8Array }
  title?: string
  outline?: boolean            // thin cut lines (proof prints)
}

function cleaner(font: PDFFont) {
  const set = new Set(font.getCharacterSet())
  return (s: string) => Array.from(s || '').filter(ch => set.has(ch.codePointAt(0)!)).join('')
}

/** Shrink-to-fit single line, drawn in visual order (RTL safe), left-aligned at x. */
function drawLine(page: PDFPage, text: string, font: PDFFont, x: number, y: number, maxW: number, size: number, color = INK) {
  let s = size
  while (s > 4 && font.widthOfTextAtSize(text, s) > maxW) s -= 0.25
  let t = text
  while (t.length > 1 && font.widthOfTextAtSize(t, s) > maxW) t = t.slice(0, -2) + '…'
  const runs = visualRuns(t, baseDirection(t, 'ltr'))
  let cx = x
  for (const r of runs) {
    page.drawText(r.text, { x: cx, y, size: s, font, color })
    cx += font.widthOfTextAtSize(r.text, s)
  }
}

/** The QR as one filled path (one PDF operator set per code: small and fast). */
export function qrPath(url: string): { d: string; n: number } {
  const m = qrMatrix(url, 'M')
  const n = m.length
  let d = ''
  for (let r = 0; r < n; r++) {
    let c = 0
    while (c < n) {
      if (!m[r][c]) { c++; continue }
      let e = c
      while (e < n && m[r][e]) e++
      d += `M${c} ${r}h${e - c}v1h${c - e}z`
      c = e
    }
  }
  return { d, n }
}

function drawQr(page: PDFPage, url: string, x: number, y: number, size: number) {
  const { d, n } = qrPath(url)
  const quiet = 2 // modules of white border inside `size`
  const cell = size / (n + quiet * 2)
  // drawSvgPath: (x, y) is the top-left corner, SVG y grows downwards.
  page.drawSvgPath(d, { x: x + quiet * cell, y: y + size - quiet * cell, scale: cell, color: INK, borderWidth: 0 })
}

/** Labels per printable part (keeps each PDF small and quick to build). */
export const LABELS_PER_PART = 480

export async function buildLabelSheet(input: LabelSheetInput): Promise<Uint8Array> {
  const layout: LabelLayout = layoutById(input.layout)
  const page = PAGE_MM[layout.page]
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  doc.setTitle(input.title || input.product)
  doc.setCreator('WABEK')
  const regular = await doc.embedFont(input.fonts.regular, { subset: true })
  const bold = await doc.embedFont(input.fonts.bold, { subset: true })
  const cleanR = cleaner(regular)
  const cleanB = cleaner(bold)
  const product = cleanB(input.product)
  const caption = cleanR(input.caption)
  let current: PDFPage | null = null
  let currentIndex = -1
  input.items.forEach((it, i) => {
    const box = labelBox(layout, i)
    if (box.page !== currentIndex) { current = doc.addPage([page.w * MM, page.h * MM]); currentIndex = box.page }
    const p = current!
    const x = box.x * MM
    const yTop = (page.h - box.y) * MM
    const w = layout.w * MM
    const h = layout.h * MM
    const pad = Math.min(2.5 * MM, h * 0.08)
    if (input.outline) p.drawRectangle({ x, y: yTop - h, width: w, height: h, borderColor: rgb(0.8, 0.84, 0.85), borderWidth: 0.3 })
    const qr = h - pad * 2
    drawQr(p, it.url, x + pad, yTop - h + pad, qr)
    const tx = x + pad * 1.5 + qr
    const tw = w - (tx - x) - pad
    const big = Math.min(9, h * 0.2)
    drawLine(p, product, bold, tx, yTop - pad - big, tw, big)
    drawLine(p, caption, regular, tx, yTop - pad - big * 2.25, tw, big * 0.78, MUTED)
    drawLine(p, it.serial, bold, tx, yTop - h + pad + 1, tw, Math.min(10, h * 0.2))
  })
  if (!input.items.length) doc.addPage([page.w * MM, page.h * MM])
  return doc.save()
}
