// Signed contract PDF: the contract text, the signature and an audit trail
// page (pdf-lib + fontkit, DejaVu Sans for Latin / Arabic / Turkish / French).
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import { baseDirection, visualRuns, wrapParagraph, type Dir } from './arabic-shape'

export interface PdfAuditEvent { type: string; at: string; ip?: string | null; user_agent?: string | null; detail?: string | null }

export interface ContractPdfInput {
  contractId: string
  title: string
  body: string
  language: string
  businessName: string
  signerName: string
  signerPhoneMasked: string
  signedAt: string
  signature: { method: 'draw'; png: Uint8Array } | { method: 'type'; text: string }
  bodyHash: string
  events: PdfAuditEvent[]
  fonts: { regular: Uint8Array; bold: Uint8Array }
}

const LABELS: Record<string, Record<string, string>> = {
  en: { contract_id: 'Contract ID', signed_by: 'Signed by', phone: 'WhatsApp number', signed_at: 'Signed at (UTC)', method_draw: 'Drawn signature', method_type: 'Typed signature', audit: 'Audit trail', doc_hash: 'Document SHA-256 (contract text at send time)', pdf_hash_note: 'The SHA-256 of this PDF file is recorded in the audit log of the issuer’s account.', event: 'Event', time: 'Time (UTC)', ip: 'IP address', device: 'Device', otp_note: 'Identity verified with a one-time code sent to the signer’s WhatsApp number.', page: 'Page', issued_by: 'Issued by', created: 'Created', sent: 'Link sent', viewed: 'Viewed', otp_sent: 'Code sent', otp_failed: 'Wrong code', otp_verified: 'Code verified', signed: 'Signed', declined: 'Declined', voided: 'Voided', expired: 'Expired', downloaded: 'Downloaded' },
  ar: { contract_id: 'رقم العقد', signed_by: 'وقّع بواسطة', phone: 'رقم واتساب', signed_at: 'وقت التوقيع', method_draw: 'توقيع مرسوم', method_type: 'توقيع مكتوب', audit: 'سجل التدقيق', doc_hash: 'بصمة SHA-256 للمستند (نص العقد وقت الإرسال)', pdf_hash_note: 'بصمة SHA-256 لملف PDF هذا محفوظة في سجل التدقيق في حساب الجهة المُصدِرة.', event: 'الحدث', time: 'الوقت', ip: 'عنوان IP', device: 'الجهاز', otp_note: 'تم التحقق من الهوية برمز لمرة واحدة أُرسل إلى رقم واتساب الموقّع.', page: 'صفحة', issued_by: 'صادر عن', created: 'أُنشئ', sent: 'أُرسل الرابط', viewed: 'تم العرض', otp_sent: 'أُرسل الرمز', otp_failed: 'رمز خاطئ', otp_verified: 'تم التحقق من الرمز', signed: 'تم التوقيع', declined: 'تم الرفض', voided: 'أُلغي', expired: 'انتهت الصلاحية', downloaded: 'تم التنزيل' },
  fr: { contract_id: 'N° de contrat', signed_by: 'Signé par', phone: 'Numéro WhatsApp', signed_at: 'Signé le (UTC)', method_draw: 'Signature dessinée', method_type: 'Signature saisie', audit: 'Piste d’audit', doc_hash: 'SHA-256 du document (texte du contrat à l’envoi)', pdf_hash_note: 'Le SHA-256 de ce fichier PDF est enregistré dans le journal d’audit du compte émetteur.', event: 'Événement', time: 'Heure (UTC)', ip: 'Adresse IP', device: 'Appareil', otp_note: 'Identité vérifiée par un code à usage unique envoyé au numéro WhatsApp du signataire.', page: 'Page', issued_by: 'Émis par', created: 'Créé', sent: 'Lien envoyé', viewed: 'Consulté', otp_sent: 'Code envoyé', otp_failed: 'Code erroné', otp_verified: 'Code vérifié', signed: 'Signé', declined: 'Refusé', voided: 'Annulé', expired: 'Expiré', downloaded: 'Téléchargé' },
  tr: { contract_id: 'Sözleşme no', signed_by: 'İmzalayan', phone: 'WhatsApp numarası', signed_at: 'İmza zamanı (UTC)', method_draw: 'Çizilmiş imza', method_type: 'Yazılmış imza', audit: 'Denetim kaydı', doc_hash: 'Belge SHA-256 (gönderim anındaki sözleşme metni)', pdf_hash_note: 'Bu PDF dosyasının SHA-256 değeri, düzenleyen hesabın denetim kaydında saklanır.', event: 'Olay', time: 'Zaman (UTC)', ip: 'IP adresi', device: 'Cihaz', otp_note: 'Kimlik, imzalayanın WhatsApp numarasına gönderilen tek kullanımlık kodla doğrulandı.', page: 'Sayfa', issued_by: 'Düzenleyen', created: 'Oluşturuldu', sent: 'Bağlantı gönderildi', viewed: 'Görüntülendi', otp_sent: 'Kod gönderildi', otp_failed: 'Yanlış kod', otp_verified: 'Kod doğrulandı', signed: 'İmzalandı', declined: 'Reddedildi', voided: 'İptal edildi', expired: 'Süresi doldu', downloaded: 'İndirildi' },
}

const A4: [number, number] = [595.28, 841.89]
const M = 56
const INK = rgb(0.06, 0.13, 0.15)
const MUTED = rgb(0.38, 0.45, 0.47)
const LINE = rgb(0.85, 0.89, 0.9)
const BRAND = rgb(0.07, 0.71, 0.75)

/** "2026-12-10 14:03:22 UTC" */
export const utcStamp = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
}

/** Replace characters the font cannot draw (emoji…) so pdf-lib never throws. */
function cleaner(font: PDFFont) {
  const set = new Set(font.getCharacterSet())
  return (s: string) => Array.from((s || '').replace(/\r/g, '')).map(ch => {
    const cp = ch.codePointAt(0)!
    if (ch === '\n' || ch === '\t') return ch
    if (cp >= 0x064B && cp <= 0x065F) return set.has(cp) ? ch : '' // harakat
    return set.has(cp) ? ch : ''
  }).join('')
}

class Writer {
  page!: PDFPage
  y = 0
  pages: PDFPage[] = []
  constructor(private doc: PDFDocument, public fonts: { regular: PDFFont; bold: PDFFont }, public dir: Dir) { this.newPage() }

  newPage() {
    this.page = this.doc.addPage(A4)
    this.pages.push(this.page)
    this.y = A4[1] - M
  }

  ensure(h: number) { if (this.y - h < M + 24) this.newPage() }

  /** One already-wrapped line, aligned to the paragraph direction. */
  line(text: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; x?: number; width?: number; dir?: Dir } = {}) {
    const size = opts.size ?? 11
    const font = opts.bold ? this.fonts.bold : this.fonts.regular
    const dir = opts.dir ?? this.dir
    const x0 = opts.x ?? M
    const width = opts.width ?? A4[0] - 2 * M
    const runs = visualRuns(text, dir)
    const total = runs.reduce((s, r) => s + font.widthOfTextAtSize(r.text, size), 0)
    let x = dir === 'rtl' ? x0 + width - total : x0
    for (const r of runs) {
      if (r.text) this.page.drawText(r.text, { x, y: this.y - size, size, font, color: opts.color ?? INK })
      x += font.widthOfTextAtSize(r.text, size)
    }
  }

  /** A paragraph with wrapping; returns the height used. */
  paragraph(text: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; gap?: number; dir?: Dir } = {}) {
    const size = opts.size ?? 11
    const font = opts.bold ? this.fonts.bold : this.fonts.regular
    const lh = size * 1.55
    const width = A4[0] - 2 * M
    for (const para of text.split('\n')) {
      const dir = opts.dir ?? baseDirection(para, this.dir)
      const lines = para.trim() ? wrapParagraph(para.trim(), width, s => font.widthOfTextAtSize(s, size)) : ['']
      for (const l of lines) {
        this.ensure(lh)
        if (l) this.line(l, { ...opts, dir })
        this.y -= lh
      }
    }
    this.y -= opts.gap ?? 0
  }

  rule(gap = 10) {
    this.ensure(gap * 2)
    this.y -= gap
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.7, color: LINE })
    this.y -= gap
  }
}

/** Build the signed contract PDF. Pure apart from pdf-lib. */
export async function buildContractPdf(input: ContractPdfInput): Promise<Uint8Array> {
  const lang = LABELS[input.language] ? input.language : 'en'
  const L = LABELS[lang]
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  doc.setTitle(input.title)
  doc.setAuthor(input.businessName)
  doc.setSubject(`${L.contract_id}: ${input.contractId}`)
  doc.setCreator('WABEK')
  doc.setProducer('WABEK e-signature')
  doc.setCreationDate(new Date(input.signedAt))
  const regular = await doc.embedFont(input.fonts.regular, { subset: true })
  const bold = await doc.embedFont(input.fonts.bold, { subset: true })
  const clean = cleaner(regular)
  const dir: Dir = lang === 'ar' ? 'rtl' : 'ltr'
  const w = new Writer(doc, { regular, bold }, dir)

  // Header
  w.paragraph(clean(input.businessName), { size: 10, bold: true, color: BRAND })
  w.paragraph(clean(input.title), { size: 19, bold: true, gap: 2 })
  w.paragraph(`${L.contract_id}: ${input.contractId}`, { size: 8.5, color: MUTED, dir })
  w.rule(8)

  // Body
  w.paragraph(clean(input.body), { size: 11, gap: 8 })

  // Signature block
  w.ensure(170)
  w.rule(10)
  const boxW = 240, boxH = 90
  const boxX = dir === 'rtl' ? A4[0] - M - boxW : M
  w.page.drawRectangle({ x: boxX, y: w.y - boxH, width: boxW, height: boxH, borderColor: LINE, borderWidth: 0.8, color: rgb(0.98, 0.99, 0.99) })
  if (input.signature.method === 'draw') {
    const img = await doc.embedPng(input.signature.png)
    const scale = Math.min((boxW - 20) / img.width, (boxH - 16) / img.height)
    const iw = img.width * scale, ih = img.height * scale
    w.page.drawImage(img, { x: boxX + (boxW - iw) / 2, y: w.y - boxH + (boxH - ih) / 2, width: iw, height: ih })
  } else {
    const typed = clean(input.signature.text)
    const size = 22
    const runs = visualRuns(typed, baseDirection(typed, dir))
    const total = runs.reduce((s, r) => s + bold.widthOfTextAtSize(r.text, size), 0)
    let x = boxX + (boxW - Math.min(total, boxW - 16)) / 2
    for (const r of runs) {
      w.page.drawText(r.text, { x, y: w.y - boxH / 2 - size / 3, size, font: bold, color: rgb(0.05, 0.2, 0.45) })
      x += bold.widthOfTextAtSize(r.text, size)
    }
  }
  w.y -= boxH + 10
  w.paragraph(`${L.signed_by}: ${clean(input.signerName)}`, { size: 10, bold: true, dir })
  w.paragraph(`${L.phone}: ${input.signerPhoneMasked}`, { size: 9.5, color: MUTED, dir })
  w.paragraph(`${L.signed_at}: ${utcStamp(input.signedAt)}`, { size: 9.5, color: MUTED, dir })
  w.paragraph(input.signature.method === 'draw' ? L.method_draw : L.method_type, { size: 9.5, color: MUTED, dir })

  // Audit trail page
  w.newPage()
  w.paragraph(L.audit, { size: 16, bold: true, gap: 2 })
  w.paragraph(`${L.contract_id}: ${input.contractId}`, { size: 9, color: MUTED, dir })
  w.paragraph(`${L.issued_by}: ${clean(input.businessName)}`, { size: 9, color: MUTED, dir })
  w.rule(8)
  w.paragraph(L.doc_hash, { size: 9.5, bold: true, dir })
  w.paragraph(input.bodyHash, { size: 9, dir: 'ltr' })
  w.paragraph(L.pdf_hash_note, { size: 8.5, color: MUTED, gap: 4, dir })
  w.paragraph(L.otp_note, { size: 9, gap: 6, dir })
  w.rule(6)
  for (const e of input.events) {
    w.ensure(60)
    w.paragraph(`${L[e.type] || e.type} — ${utcStamp(e.at)}`, { size: 10, bold: true, dir })
    if (e.ip) w.paragraph(`${L.ip}: ${e.ip}`, { size: 8.5, color: MUTED, dir })
    if (e.user_agent) w.paragraph(`${L.device}: ${clean(e.user_agent).slice(0, 180)}`, { size: 8, color: MUTED, dir })
    if (e.detail) w.paragraph(clean(e.detail), { size: 8.5, color: MUTED, dir })
    w.y -= 6
  }

  // Footer with page numbers
  const total = w.pages.length
  w.pages.forEach((p, i) => {
    const label = `${L.page} ${i + 1} / ${total} · ${input.contractId}`
    const runs = visualRuns(label, dir)
    const width = runs.reduce((s, r) => s + regular.widthOfTextAtSize(r.text, 7.5), 0)
    let x = (A4[0] - width) / 2
    for (const r of runs) { p.drawText(r.text, { x, y: 28, size: 7.5, font: regular, color: MUTED }); x += regular.widthOfTextAtSize(r.text, 7.5) }
  })
  return doc.save()
}
