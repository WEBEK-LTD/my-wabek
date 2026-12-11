import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { PDFDocument } from 'pdf-lib'
import { buildContractPdf } from '@/lib/crm-support/contract-pdf'
import { maskPhone } from '@/lib/crm-support/contracts-core'

const fonts = {
  regular: fs.readFileSync(path.join(process.cwd(), 'public/fonts/DejaVuSans.ttf')),
  bold: fs.readFileSync(path.join(process.cwd(), 'public/fonts/DejaVuSans-Bold.ttf')),
}
// 2×1 opaque PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR42mNkYPj/n4GBgQEAEA8B/6cLQ6IAAAAASUVORK5CYII=', 'base64')

const events = [
  { type: 'created', at: '2026-12-10T10:00:00Z' },
  { type: 'sent', at: '2026-12-10T10:00:05Z' },
  { type: 'viewed', at: '2026-12-10T11:00:00Z', ip: '203.0.113.7', user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' },
  { type: 'otp_verified', at: '2026-12-10T11:02:00Z', ip: '203.0.113.7' },
  { type: 'signed', at: '2026-12-10T11:03:00Z', ip: '203.0.113.7' },
]

test('Arabic contract PDF (drawn signature) is valid and has an audit page', async () => {
  const bytes = await buildContractPdf({
    contractId: 'b7a1c0de-0000-4000-8000-000000000001', title: 'عقد صيانة سنوي',
    body: 'يتفق الطرفان على ما يلي:\n١. يقدّم المزوّد خدمة الصيانة كل 6 أشهر للجهاز (طراز X200).\n٢. قيمة العقد 1,200 ريال سعودي تُدفع مقدمًا. 🙂\n\nThis clause is in English inside an Arabic contract.',
    language: 'ar', businessName: 'متجر الأمل', signerName: 'سارة أحمد', signerPhoneMasked: maskPhone('966501234567'),
    signedAt: '2026-12-10T11:03:00Z', signature: { method: 'draw', png: PNG }, bodyHash: 'a'.repeat(64), events, fonts,
  })
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString(), '%PDF-')
  const doc = await PDFDocument.load(bytes)
  assert.equal(doc.getPageCount() >= 2, true)
  if (process.env.CONTRACT_PDF_OUT) fs.writeFileSync(path.join(process.env.CONTRACT_PDF_OUT, 'sample-ar.pdf'), bytes)
})

test('English contract PDF (typed signature, long text paginates)', async () => {
  const body = Array.from({ length: 60 }, (_, i) => `${i + 1}. The customer agrees to the terms of service, including payment within 30 days of the invoice date.`).join('\n')
  const bytes = await buildContractPdf({
    contractId: 'c-2', title: 'Service agreement', body, language: 'en', businessName: 'Acme Ltd', signerName: 'Ali Yılmaz',
    signerPhoneMasked: maskPhone('905321112233'), signedAt: '2026-12-10T11:03:00Z', signature: { method: 'type', text: 'Ali Yılmaz' },
    bodyHash: 'b'.repeat(64), events, fonts,
  })
  const doc = await PDFDocument.load(bytes)
  assert.equal(doc.getPageCount() >= 3, true)
  if (process.env.CONTRACT_PDF_OUT) fs.writeFileSync(path.join(process.env.CONTRACT_PDF_OUT, 'sample-en.pdf'), bytes)
})

test('phone masking keeps country code and last digits', () => {
  assert.equal(maskPhone('966501234567'), '+9665•••••567')
  assert.equal(maskPhone('12'), '••')
})
