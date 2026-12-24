import { test } from 'node:test'
import assert from 'node:assert/strict'
import { blockProblems, cleanBlocks, cleanUrl, draftBlocks, extractLinks, hasContent, renderEmail, applyMerge, escapeHtml, defaultBlock } from '../../lib/email-marketing/blocks'
import { computeRfm, quintile, bucketFor, countBuckets } from '../../lib/email-marketing/rfm'

const footer = { reason: 'You are a customer of Acme.', unsubscribe: 'Unsubscribe' }

test('cleanBlocks sanitizes and drops unknown blocks', () => {
  const b = cleanBlocks([
    { id: 'h1', type: 'heading', text: 'Hi', level: 2, align: 'center' },
    { type: 'image', url: 'http://insecure.example/a.png', link: 'javascript:alert(1)' },
    { type: 'button', label: 'Shop', url: 'https://shop.example/x', color: 'red' },
    { type: 'spacer', height: 999 },
    { type: 'script', text: 'x' },
    null,
  ])
  assert.equal(b.length, 4)
  assert.deepEqual(b[0], { id: 'h1', type: 'heading', text: 'Hi', level: 2, align: 'center' })
  assert.equal((b[1] as { url: string }).url, '') // images must be https
  assert.equal((b[1] as { link: string }).link, '')
  assert.equal((b[2] as { color: string }).color, '#0b8a92')
  assert.equal((b[3] as { height: number }).height, 96)
  assert.equal(cleanUrl('https://u:p@x.example/'), '')
  assert.equal(cleanBlocks('nope').length, 0)
  assert.equal(defaultBlock('spacer').type, 'spacer')
})

test('links + content detection', () => {
  const b = cleanBlocks([
    { type: 'button', label: 'A', url: 'https://a.example/' },
    { type: 'image', url: 'https://cdn.example/i.png', link: 'https://b.example/' },
    { type: 'button', label: 'Again', url: 'https://a.example/' },
  ])
  assert.deepEqual(extractLinks(b), ['https://a.example/', 'https://b.example/'])
  assert.equal(hasContent(cleanBlocks([{ type: 'text', text: '   ' }, { type: 'divider' }])), false)
  assert.equal(hasContent(b), true)
})

test('merge tags with fallbacks', () => {
  assert.equal(applyMerge('Hi {{first_name|there}}!', { name: 'Sara Ali' }), 'Hi Sara!')
  assert.equal(applyMerge('Hi {{first_name|there}}!', { name: '' }), 'Hi there!')
  assert.equal(applyMerge('{{email}}', { email: 'a@b.co' }), 'a@b.co')
  assert.equal(applyMerge('{{unknown}}', {}), '{{unknown}}')
})

test('render: escaping, tracking links, footer, RTL, text part', () => {
  const blocks = cleanBlocks([
    { type: 'heading', text: '<b>Sale</b> for {{first_name}}', level: 1 },
    { type: 'text', text: 'Line 1\nLine 2\n\nPara 2 & more' },
    { type: 'button', label: 'Shop "now"', url: 'https://shop.example/?a=1&b=2' },
  ])
  const { html, text } = renderEmail(blocks, {
    subject: 'Sale', preheader: 'Up to 50%', lang: 'en', footer, company: 'Acme', address: '1 Main St\nCairo',
    unsubscribeUrl: 'https://w.example/unsub?t=x', linkHref: (u, i) => `https://w.example/c?i=${i}&u=${encodeURIComponent(u)}`,
    openPixelUrl: 'https://w.example/o?t=1', merge: { name: '<Sara>' },
  })
  assert.ok(html.includes('&lt;b&gt;Sale&lt;/b&gt; for &lt;Sara&gt;'))
  assert.ok(!html.includes('<Sara>'))
  assert.ok(html.includes('Line 1<br>Line 2'))
  assert.ok(html.includes('Para 2 &amp; more'))
  assert.ok(html.includes('href="https://w.example/c?i=0&amp;u=https%3A%2F%2Fshop.example%2F%3Fa%3D1%26b%3D2"'))
  assert.ok(html.includes('Shop &quot;now&quot;'))
  assert.ok(html.includes('https://w.example/o?t=1'))
  assert.ok(html.includes('1 Main St, Cairo'))
  assert.ok(html.includes('dir="ltr"'))
  assert.ok(html.includes('prefers-color-scheme:dark'))
  assert.ok(text.includes('Shop "now": https://shop.example/?a=1&b=2'))
  assert.ok(text.includes('Unsubscribe: https://w.example/unsub?t=x'))
  const ar = renderEmail(blocks, { subject: 'x', lang: 'ar', footer, unsubscribeUrl: '#' }).html
  assert.ok(ar.includes('dir="rtl"') && ar.includes('text-align:right'))
  assert.equal(escapeHtml(`<'">&`), '&lt;&#39;&quot;&gt;&amp;')
})

test('RFM quintiles and buckets', () => {
  assert.equal(quintile(5, [1, 2, 3, 4, 5]), 5)
  assert.equal(quintile(1, [1, 2, 3, 4, 5]), 1)
  assert.equal(quintile(7, [7]), 5)
  assert.equal(quintile(2, [2, 2, 2, 9, 9]), 3)
  assert.equal(bucketFor(5, 5, 5), 'champions')
  assert.equal(bucketFor(3, 4, 2), 'loyal')
  assert.equal(bucketFor(5, 1, 1), 'new')
  assert.equal(bucketFor(4, 2, 3), 'potential')
  assert.equal(bucketFor(1, 3, 2), 'at_risk')
  assert.equal(bucketFor(2, 1, 5), 'at_risk')
  assert.equal(bucketFor(1, 1, 1), 'lost')
  assert.equal(bucketFor(3, 2, 2), 'hibernating')

  const now = new Date('2026-12-01T00:00:00Z')
  const day = (n: number) => new Date(now.getTime() - n * 86400000).toISOString()
  const orders = [
    ...[1, 5, 9, 20, 30].map(d => ({ contact_id: 'champ', total: 500, created_at: day(d) })),
    { contact_id: 'newbie', total: 20, created_at: day(2) },
    { contact_id: 'gone', total: 15, created_at: day(400) },
    ...[300, 320, 340].map(d => ({ contact_id: 'risk', total: 200, created_at: day(d) })),
    { contact_id: null, total: 999, created_at: day(1) },
    { contact_id: 'bad', total: 5, created_at: 'not a date' },
  ]
  const rows = computeRfm(orders, now)
  const by = Object.fromEntries(rows.map(r => [r.contact_id, r]))
  assert.equal(rows.length, 4)
  assert.equal(by.champ.bucket, 'champions')
  assert.equal(by.champ.orders, 5)
  assert.equal(by.champ.spent, 2500)
  assert.equal(by.newbie.bucket, 'new')
  assert.equal(by.gone.bucket, 'lost')
  assert.equal(by.risk.bucket, 'at_risk')
  const counts = countBuckets(rows)
  assert.equal(counts.champions + counts.new + counts.lost + counts.at_risk, 4)
  assert.equal(counts.loyal, 0)
})

test('a draft keeps what was typed and says what is wrong with it; only clean links go out', () => {
  const typed = [
    { id: 'a', type: 'button', label: 'Shop', url: 'shop.example/sale', color: 'ABC' },
    { id: 'b', type: 'button', label: '', url: 'htp:/x', color: 'red' },
    { id: 'c', type: 'image', url: 'http://pics.example/a.jpg', link: 'nowhere' },
  ]
  const draft = draftBlocks(typed)
  assert.deepEqual(draft.map(b => (b as { url: string }).url), ['https://shop.example/sale', 'htp:/x', 'http://pics.example/a.jpg'])
  assert.deepEqual(blockProblems(draft).map(p => [p.id, p.field, p.code]).sort(), [
    ['b', 'color', 'color_invalid'], ['b', 'label', 'label_missing'], ['b', 'url', 'url_invalid'], ['c', 'link', 'url_invalid'], ['c', 'url', 'image_url_invalid'],
  ])
  const sent = cleanBlocks(typed) as { url: string; color: string }[]
  assert.deepEqual([sent[0].url, sent[0].color, sent[1].url], ['https://shop.example/sale', '#aabbcc', ''])
  assert.deepEqual(blockProblems(draftBlocks([typed[0]])), [])
  assert.equal(applyMerge('Hi {{First_Name}}, welcome', { name: null, email: 'a@b.example' }), 'Hi, welcome')
})
