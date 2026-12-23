import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeBlocks, sanitizeTheme, sanitizeSeo, templateBlocks, PAGE_TEMPLATES, SLUG_RE, RESERVED_SLUGS, samePage, slugify, waLink, type FormField } from '../../lib/journeys/landing-blocks'
import { validateLead, shortName, publicPath } from '../../lib/journeys/landing'

test('every page template is clean and has no made-up testimonials or products', () => {
  for (const t of PAGE_TEMPLATES) for (const lang of ['en', 'ar', 'fr', 'tr']) {
    const { blocks, kind } = templateBlocks(t, lang)
    assert.deepEqual(sanitizeBlocks(blocks)?.length, blocks.length, `${t}/${lang}`)
    for (const b of blocks) {
      if (b.type === 'testimonials') assert.deepEqual(b.review_ids, [])
      if (b.type === 'products') assert.deepEqual(b.product_ids, [])
    }
    assert.equal(kind, t === 'creator' ? 'bio' : 'landing')
  }
})

test('blocks are sanitised', () => {
  const b = sanitizeBlocks([
    { id: 'a', type: 'hero', title: 'Hi', image_url: 'http://insecure.example/x.png', cta_target: 'evil' },
    { id: 'a', type: 'text', body: 'dup id' },
    { id: 'f', type: 'form', fields: [{ key: 'Name', type: 'text' }, { key: 'email', type: 'email' }, { key: '1bad' }] },
    { id: 'r', type: 'testimonials', review_ids: ['not-a-uuid', '0b8f6a4e-3f0c-4c55-9b8d-2f7d1c1f2a11'] },
    { id: 'x', type: 'script', html: '<script>' },
    { id: 'l', type: 'links', items: [{ label: 'Shop', url: 'javascript:alert(1)' }, { label: 'Site', url: 'https://example.com' }] },
  ])!
  assert.equal(b.length, 4)
  assert.equal(b[0].image_url, '')
  assert.equal(b[0].cta_target, 'whatsapp')
  const form = b[1]
  assert.deepEqual((form.fields as FormField[]).map(f => f.key), ['phone', 'name', 'email'])
  assert.deepEqual(b[2].review_ids, ['0b8f6a4e-3f0c-4c55-9b8d-2f7d1c1f2a11'])
  assert.equal((b[3].items as unknown[]).length, 1)
  assert.equal(sanitizeBlocks('x'), null)
  assert.deepEqual(sanitizeTheme({ color: 'red', background: 'dark' }), { color: '#12B5BE', background: 'dark', radius: 'soft', button: 'solid' })
  assert.equal(sanitizeSeo({ title: 'x'.repeat(100) }).title.length, 70)
})

test('slugs', () => {
  assert.ok(SLUG_RE.test('my-shop'))
  assert.ok(!SLUG_RE.test('-shop') && !SLUG_RE.test('a') && SLUG_RE.test('ab1'))
  assert.ok(RESERVED_SLUGS.has('admin'))
  assert.equal(slugify('Café Été 2026!'), 'cafe-ete-2026')
  assert.equal(publicPath('bio', 'sara'), '/bio/sara')
  assert.equal(publicPath('landing', 'offer'), '/p/offer')
  assert.equal(waLink('+966 50 123', 'Hi there'), 'https://wa.me/96650123?text=Hi%20there')
})

test('lead validation', () => {
  const fields: FormField[] = [
    { key: 'phone', label: 'WhatsApp', type: 'tel', required: true },
    { key: 'email', label: 'Email', type: 'email', required: false },
    { key: 'plan', label: 'Plan', type: 'select', required: true, options: ['Basic', 'Pro'] },
  ]
  assert.deepEqual(validateLead(fields, { phone: '+966 50 123 4567', plan: 'Pro' }), { ok: true, values: { phone: '966501234567', plan: 'Pro' } })
  assert.deepEqual(validateLead(fields, { phone: '123', email: 'nope', plan: 'Gold' }), { ok: false, fields: ['phone', 'email', 'plan'] })
})

test('public names are shortened', () => {
  assert.equal(shortName('Sara Ahmed Ali'), 'Sara A.')
  assert.equal(shortName('Omar'), 'Omar')
  assert.equal(shortName(null), '')
})

test('lead phone numbers get their country code', () => {
  const fields: FormField[] = [{ key: 'phone', label: 'WhatsApp', type: 'tel', required: true }]
  const phone = (v: string, cc?: string) => { const r = validateLead(fields, { phone: v }, cc); return r.ok ? r.values.phone : null }
  assert.equal(phone('01012345678', '20'), '201012345678')
  assert.equal(phone('00966512345678', '20'), '966512345678')
  assert.equal(phone('+٩٦٦ ٥١٢ ٣٤٥ ٦٧٨'), '966512345678')
  assert.equal(phone('01012345678'), null)
  assert.equal(phone('12345'), null)
})

test('a draft differs from the live page in what visitors see, not in key order', () => {
  const block = { id: 'a', type: 'text', heading: 'Hi', body: 'Text' }
  const page = { title: 'Offer', kind: 'landing', language: 'en', theme: { color: '#12B5BE', background: 'light' }, seo: { title: 'Offer' }, blocks: [block] }
  assert.ok(samePage(page, { ...page, theme: { background: 'light', color: '#12B5BE' }, blocks: [{ body: 'Text', heading: 'Hi', type: 'text', id: 'a' }] }))
  for (const change of [{ title: 'Sale' }, { kind: 'bio' }, { language: 'ar' }, { theme: { color: '#111827' } }, { seo: { title: 'Sale' } }, { blocks: [{ ...block, body: 'New' }] }, { blocks: [] }]) {
    assert.ok(!samePage(page, { ...page, ...change }), JSON.stringify(change))
  }
})
