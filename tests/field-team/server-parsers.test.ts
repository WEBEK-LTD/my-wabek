import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { buildLabelSheet } from '@/lib/field-team/labels-pdf'
import { parseCardInput } from '@/lib/field-team/cards'
import { parseChallengeInput, membersOf } from '@/lib/field-team/challenges'
import { HttpError } from '@/lib/field-team/server'
import { sanitizeKioskSettings } from '@/lib/field-team/core/kiosk'

const fonts = { regular: new Uint8Array(fs.readFileSync('public/fonts/DejaVuSans.ttf')), bold: new Uint8Array(fs.readFileSync('public/fonts/DejaVuSans-Bold.ttf')) }

test('label sheet PDF: one page per sheet, Arabic product name, valid PDF', async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ serial: `AB-2345678${i % 10}-K`, url: `https://waabek.com/warranty/drill?s=AB-${i}` }))
  const bytes = await buildLabelSheet({ layout: 'a4_3x8', product: 'مثقاب كهربائي Pro 500', caption: 'امسح لتسجيل ضمانك', items, fonts, outline: true })
  const doc = await PDFDocument.load(bytes)
  assert.equal(doc.getPageCount(), 2) // 24 + 6
  const [w, h] = [doc.getPage(0).getWidth(), doc.getPage(0).getHeight()]
  assert.ok(Math.abs(w - 595.28) < 0.5 && Math.abs(h - 841.89) < 0.5)
  const letter = await PDFDocument.load(await buildLabelSheet({ layout: 'letter_3x10', product: 'Drill', caption: 'Scan', items: [...items, { serial: 'X', url: 'https://x' }], fonts }))
  assert.equal(letter.getPageCount(), 2)
  assert.ok(Math.abs(letter.getPage(0).getWidth() - 612) < 0.5)
  const empty = await PDFDocument.load(await buildLabelSheet({ layout: 'a4_2x7', product: 'X', caption: 'Y', items: [], fonts }))
  assert.equal(empty.getPageCount(), 1)
})

test('card input: phone digits, socials by network, bad email refused', () => {
  const v = parseCardInput({ member_id: '11111111-1111-4111-8111-111111111111', full_name: ' Sara ', phone: '+966 50 000 0001', socials: { instagram: '@sara.sales' }, theme_color: '' }, false)
  assert.equal(v.full_name, 'Sara')
  assert.equal(v.phone, '966500000001')
  assert.deepEqual(v.socials, { instagram: 'https://www.instagram.com/sara.sales' })
  assert.equal(v.theme_color, '#12B5BE')
  assert.throws(() => parseCardInput({ email: 'not-an-email' }, true), (e: unknown) => e instanceof HttpError && e.code === 'invalid_email')
  assert.throws(() => parseCardInput({ socials: { linkedin: 'https://evil.example/x' } }, true), (e: unknown) => e instanceof HttpError && e.code === 'invalid_social')
  assert.throws(() => parseCardInput({ theme_color: 'nope' }, true), (e: unknown) => e instanceof HttpError && e.code === 'invalid_color' && e.extra?.field === 'theme_color')
  assert.throws(() => parseCardInput({ photo_url: 'http://x.example/a.png' }, true), (e: unknown) => e instanceof HttpError && e.code === 'invalid_photo_url')
  assert.throws(() => parseCardInput({ full_name: 'A' }, false), (e: unknown) => e instanceof HttpError && e.code === 'invalid_member')
})

const people = [
  { id: 'a', name: 'A', email: null, role: 'owner' as const, avatar_url: null },
  { id: 'b', name: 'B', email: null, role: 'agent' as const, avatar_url: null },
  { id: 'c', name: 'C', email: null, role: 'agent' as const, avatar_url: null },
]

test('challenge input: dates, metric, participants from the team only, teams need two', () => {
  const v = parseChallengeInput({ name: 'Sprint', metric: 'visits', starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-08T00:00:00Z', participants: ['a', 'zz'], prizes: [{ rank: 1, text: 'Dinner' }] }, people, false)
  assert.deepEqual(v.participants, ['a'])
  assert.equal(v.mode, 'individual')
  assert.throws(() => parseChallengeInput({ name: 'x', metric: 'visits', starts_at: '2026-12-08T00:00:00Z', ends_at: '2026-12-01T00:00:00Z' }, people, false), (e: unknown) => e instanceof HttpError && e.code === 'invalid_dates')
  assert.throws(() => parseChallengeInput({ name: 'x', metric: 'likes', starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-02T00:00:00Z' }, people, false), (e: unknown) => e instanceof HttpError && e.code === 'invalid_metric')
  assert.throws(() => parseChallengeInput({ name: 'x', metric: 'visits', mode: 'team', teams: [{ name: 'T1', members: ['a'] }], starts_at: '2026-12-01T00:00:00Z', ends_at: '2026-12-02T00:00:00Z' }, people, false), (e: unknown) => e instanceof HttpError && e.code === 'invalid_teams')
  assert.deepEqual(membersOf({ participants: [], mode: 'individual', teams: [] }, people), ['a', 'b', 'c'])
  assert.deepEqual(membersOf({ participants: [], mode: 'team', teams: [{ name: 'X', members: ['b'] }, { name: 'Y', members: ['c', 'b'] }] }, people), ['b', 'c'])
})

test('kiosk settings keep the base for missing keys and validate the country code', () => {
  const base = sanitizeKioskSettings({ brand_color: '#112233', idle_seconds: 90 })
  const next = sanitizeKioskSettings({ country_code: '+966' }, base)
  assert.equal(next.brand_color, '#112233')
  assert.equal(next.idle_seconds, 90)
  assert.equal(next.country_code, '966')
  assert.equal(sanitizeKioskSettings({ country_code: '12345' }).country_code, null)
})
