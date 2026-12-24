// Reseller certificate PDF (roadmap #127): landscape A4, pdf-lib + fontkit.
// Same fonts as the quote PDF (public/fonts/pdf, Noto Sans + Noto Sans
// Arabic, SIL OFL) and the same small bidi pass, so Arabic names and course
// titles are shaped and ordered correctly. The QR code (vector, drawn from
// the qrcode-generator matrix) points to the public verification page.
import fs from 'fs'
import path from 'path'
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { bidiRuns } from '@/lib/growth/core/bidi'
import { drawRun, runWidth } from '@/lib/pdf-text'
import { qrMatrix } from '@/lib/appointments/qr'
import { pickText, type LangText } from './core'

const LABELS = {
  en: { eyebrow: 'WABEK ACADEMY', title: 'Certificate of Certification', certifies: 'This certifies that', completed: 'has completed the WABEK reseller certification path', courses: 'Courses passed', issued: 'Issued on', serial: 'Certificate no.', verify: 'Verify this certificate', of: 'of' },
  ar: { eyebrow: 'أكاديمية WABEK', title: 'شهادة اعتماد', certifies: 'تشهد هذه الوثيقة بأن', completed: 'قد أتمّ مسار اعتماد الموزّعين في WABEK', courses: 'الدورات المجتازة', issued: 'تاريخ الإصدار', serial: 'رقم الشهادة', verify: 'تحقّق من هذه الشهادة', of: 'من' },
  fr: { eyebrow: 'ACADÉMIE WABEK', title: 'Certificat de certification', certifies: 'Ce document certifie que', completed: 'a terminé le parcours de certification revendeur WABEK', courses: 'Cours réussis', issued: 'Délivré le', serial: 'Certificat n°', verify: 'Vérifier ce certificat', of: 'de' },
  tr: { eyebrow: 'WABEK AKADEMİ', title: 'Sertifika', certifies: 'Bu belge,', completed: 'adlı kişinin WABEK bayi sertifika yolunu tamamladığını onaylar', courses: 'Tamamlanan kurslar', issued: 'Veriliş tarihi', serial: 'Sertifika no.', verify: 'Bu sertifikayı doğrulayın', of: '/' },
} as const
export type CertLang = keyof typeof LABELS

const FONT_FILES = { latin: 'NotoSans-Regular.ttf', latinBold: 'NotoSans-Bold.ttf', arabic: 'NotoSansArabic-Regular.ttf', arabicBold: 'NotoSansArabic-Bold.ttf' } as const
type FontKey = keyof typeof FONT_FILES
const cache = new Map<FontKey, Uint8Array>()

async function fontBytes(key: FontKey): Promise<Uint8Array> {
  const hit = cache.get(key)
  if (hit) return hit
  const file = FONT_FILES[key]
  let bytes: Uint8Array | null = null
  try { bytes = new Uint8Array(fs.readFileSync(path.join(process.cwd(), 'public', 'fonts', 'pdf', file))) } catch { /* fetch below */ }
  if (!bytes) {
    // Serverless bundles may not ship /public: fetch it from the site itself.
    const base = (process.env.NEXT_PUBLIC_APP_URL || process.env.URL || 'https://waabek.com').replace(/\/+$/, '')
    const r = await fetch(`${base}/fonts/pdf/${file}`)
    if (!r.ok) throw new Error(`font ${file} unavailable (${r.status})`)
    bytes = new Uint8Array(await r.arrayBuffer())
  }
  cache.set(key, bytes)
  return bytes
}

const INK = rgb(0.016, 0.157, 0.173)     // #04282C
const MUTED = rgb(0.36, 0.45, 0.47)
const TEAL = rgb(0.043, 0.541, 0.573)    // #0B8A92
const MINT = rgb(0.071, 0.71, 0.745)     // #12B5BE
const SOFT = rgb(0.918, 0.969, 0.961)    // #EAF7F5

interface Fonts { latin: PDFFont; latinBold: PDFFont; arabic: PDFFont; arabicBold: PDFFont }

function font(f: Fonts, rtl: boolean, bold: boolean) { return rtl ? (bold ? f.arabicBold : f.arabic) : (bold ? f.latinBold : f.latin) }

function width(f: Fonts, text: string, size: number, bold: boolean, rtlPara: boolean): number {
  return bidiRuns(text, rtlPara).reduce((w, r) => w + runWidth(font(f, r.rtl, bold), r.text, size), 0)
}

/** Draws one line; `align` is relative to [x, x + box]. */
function line(page: PDFPage, f: Fonts, text: string, o: { x: number; y: number; box: number; size: number; bold?: boolean; color?: RGB; rtl: boolean; align: 'left' | 'center' | 'right' }) {
  const runs = bidiRuns(text, o.rtl)
  const widths = runs.map(r => runWidth(font(f, r.rtl, !!o.bold), r.text, o.size))
  const total = widths.reduce((a, b) => a + b, 0)
  let cx = o.align === 'left' ? o.x : o.align === 'right' ? o.x + o.box - total : o.x + (o.box - total) / 2
  const order = o.rtl ? runs.map((_, i) => runs.length - 1 - i) : runs.map((_, i) => i)
  for (const i of order) {
    drawRun(page, font(f, runs[i].rtl, !!o.bold), runs[i].text, { x: cx, y: o.y, size: o.size, color: o.color || INK })
    cx += widths[i]
  }
}

/** Largest size ≤ max at which `text` fits in `box`. */
function fit(f: Fonts, text: string, max: number, min: number, box: number, bold: boolean, rtl: boolean): number {
  let s = max
  while (s > min && width(f, text, s, bold, rtl) > box) s -= 1
  return s
}

export interface CertificateInput {
  holderName: string
  company: string | null
  serial: string
  issuedAt: string
  courses: LangText[]
  verifyUrl: string
  lang: CertLang
}

export async function renderCertificatePdf(c: CertificateInput): Promise<Uint8Array> {
  const L = LABELS[c.lang] || LABELS.en
  const rtl = c.lang === 'ar'
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const [latin, latinBold, arabic, arabicBold] = await Promise.all((['latin', 'latinBold', 'arabic', 'arabicBold'] as FontKey[]).map(async k => doc.embedFont(await fontBytes(k), { subset: true })))
  const f: Fonts = { latin, latinBold, arabic, arabicBold }
  doc.setTitle(`${L.title} — ${c.holderName}`)
  doc.setAuthor('WABEK')
  doc.setSubject(c.serial)

  const W = 841.89, H = 595.28
  const page = doc.addPage([W, H])
  // Frame: soft panel + double border + gradient-like top band.
  page.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 1, 1) })
  page.drawRectangle({ x: 22, y: 22, width: W - 44, height: H - 44, borderColor: TEAL, borderWidth: 1.6 })
  page.drawRectangle({ x: 30, y: 30, width: W - 60, height: H - 60, borderColor: MINT, borderWidth: 0.6 })
  page.drawRectangle({ x: 30.3, y: H - 40, width: (W - 60.6) / 2, height: 9.7, color: TEAL })
  page.drawRectangle({ x: 30.3 + (W - 60.6) / 2, y: H - 40, width: (W - 60.6) / 2, height: 9.7, color: MINT })
  // Corner ornaments.
  for (const [x, y] of [[44, 44], [W - 44, 44], [44, H - 56], [W - 44, H - 56]] as const) {
    page.drawCircle({ x, y, size: 3, color: TEAL })
  }

  const left = 80, box = W - 160
  line(page, f, L.eyebrow, { x: left, y: H - 105, box, size: 12, bold: true, color: TEAL, rtl, align: 'center' })
  line(page, f, L.title, { x: left, y: H - 150, box, size: fit(f, L.title, 34, 20, box, true, rtl), bold: true, rtl, align: 'center' })
  page.drawRectangle({ x: W / 2 - 40, y: H - 168, width: 80, height: 2, color: MINT })
  line(page, f, L.certifies, { x: left, y: H - 205, box, size: 13, color: MUTED, rtl, align: 'center' })
  const nameRtl = /[؀-ۿ]/.test(c.holderName) && !/[A-Za-z]/.test(c.holderName) ? true : rtl
  line(page, f, c.holderName, { x: left, y: H - 252, box, size: fit(f, c.holderName, 36, 18, box, true, nameRtl), bold: true, rtl: nameRtl, align: 'center' })
  let y = H - 280
  if (c.company) {
    line(page, f, c.company, { x: left, y, box, size: fit(f, c.company, 15, 10, box, false, rtl), color: TEAL, rtl, align: 'center' })
    y -= 30
  } else y -= 10
  line(page, f, L.completed, { x: left, y, box, size: fit(f, L.completed, 14, 10, box, false, rtl), color: INK, rtl, align: 'center' })
  y -= 30
  const titles = c.courses.map(t => pickText(t, c.lang)).filter(Boolean)
  if (titles.length) {
    const joined = titles.join('  ·  ')
    line(page, f, `${L.courses}: ${joined}`, { x: left, y, box, size: fit(f, `${L.courses}: ${joined}`, 11, 7, box, false, rtl), color: MUTED, rtl, align: 'center' })
  }

  // Bottom row: date | serial | QR (mirrored in Arabic).
  const issued = formatDate(c.issuedAt, c.lang)
  const colW = 220
  const startX = rtl ? W - 80 - colW : 80
  const endX = rtl ? 80 : W - 80 - colW
  const bottom = 80
  page.drawLine({ start: { x: startX, y: bottom + 34 }, end: { x: startX + colW - 40, y: bottom + 34 }, thickness: 0.7, color: MUTED })
  line(page, f, issued, { x: startX, y: bottom + 42, box: colW - 40, size: 13, bold: true, rtl, align: rtl ? 'right' : 'left' })
  line(page, f, L.issued, { x: startX, y: bottom + 18, box: colW - 40, size: 9.5, color: MUTED, rtl, align: rtl ? 'right' : 'left' })

  line(page, f, c.serial, { x: W / 2 - 110, y: bottom + 42, box: 220, size: 13, bold: true, rtl: false, align: 'center' })
  page.drawLine({ start: { x: W / 2 - 90, y: bottom + 34 }, end: { x: W / 2 + 90, y: bottom + 34 }, thickness: 0.7, color: MUTED })
  line(page, f, L.serial, { x: W / 2 - 110, y: bottom + 18, box: 220, size: 9.5, color: MUTED, rtl, align: 'center' })

  // QR code (vector) + label + URL.
  const m = qrMatrix(c.verifyUrl, 'M')
  const qrSize = 78
  const cell = qrSize / m.length
  const qrX = rtl ? endX : endX + colW - qrSize
  const qrY = bottom - 6
  page.drawRectangle({ x: qrX - 5, y: qrY - 5, width: qrSize + 10, height: qrSize + 10, color: SOFT })
  m.forEach((row, r) => row.forEach((dark, col) => {
    if (dark) page.drawRectangle({ x: qrX + col * cell, y: qrY + qrSize - (r + 1) * cell, width: cell + 0.05, height: cell + 0.05, color: INK })
  }))
  const textBox = colW - qrSize - 18
  const textX = rtl ? qrX + qrSize + 14 : endX
  line(page, f, L.verify, { x: textX, y: bottom + 42, box: textBox, size: fit(f, L.verify, 10.5, 8, textBox, true, rtl), bold: true, rtl, align: rtl ? 'left' : 'right' })
  const shortUrl = c.verifyUrl.replace(/^https?:\/\//, '')
  line(page, f, shortUrl, { x: textX, y: bottom + 26, box: textBox, size: fit(f, shortUrl, 8, 5.5, textBox, false, false), color: TEAL, rtl: false, align: rtl ? 'left' : 'right' })
  return doc.save()
}

function formatDate(iso: string, lang: CertLang): string {
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : lang === 'en' ? 'en-GB' : lang
  try { return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(iso)) } catch { return iso.slice(0, 10) }
}

export function certLang(v: unknown): CertLang {
  return (['en', 'ar', 'fr', 'tr'] as const).includes(String(v) as CertLang) ? String(v) as CertLang : 'en'
}
