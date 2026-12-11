import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractLinks, linkifyText, renderEmail, textEmailBlocks, textUrls } from '../../lib/email-marketing/blocks.ts'
import { signToken, verifyToken } from '../../lib/email-marketing/core.ts'

const KEY = Buffer.from('test-key-test-key-test-key-12345')
const ID = '7d3c8c38-9a37-4a0e-9a1f-3c1f6f1b2a10'

test('single-send tokens round-trip and stay distinct from recipients', () => {
  const t = signToken({ s: ID, i: 2 }, KEY)
  assert.deepEqual(verifyToken(t, KEY), { s: ID, i: 2 })
  assert.equal(verifyToken(t.replace(/.$/, c => (c === 'A' ? 'B' : 'A')), KEY), null)
  assert.equal(verifyToken(signToken({ s: 'not-a-uuid' }, KEY), KEY), null)
})

test('textUrls finds bare URLs once, without trailing punctuation', () => {
  assert.deepEqual(textUrls('See https://a.example/x?y=1. Then https://b.example, and https://a.example/x?y=1!'), ['https://a.example/x?y=1', 'https://b.example/'])
  assert.deepEqual(textUrls('no links here, javascript:alert(1)'), [])
})

test('linkifyText escapes text and wraps URLs with the given href', () => {
  const html = linkifyText('Hi <b> & see https://shop.example/a?b=1&c=2.', u => `T(${u})`)
  assert.match(html, /^Hi &lt;b&gt; &amp; see <a href="T\(https:\/\/shop\.example\/a\?b=1&amp;c=2\)" target="_blank">https:\/\/shop\.example\/a\?b=1&amp;c=2<\/a>\.$/)
})

test('autolink blocks feed extractLinks; plain text blocks do not', () => {
  const body = 'Our offer: https://shop.example/sale'
  assert.deepEqual(extractLinks(textEmailBlocks(body)), [])
  assert.deepEqual(extractLinks(textEmailBlocks(body, { autolink: true })), ['https://shop.example/sale'])
})

test('rendered journey email carries tracked links and the open pixel', () => {
  const blocks = textEmailBlocks('Hello\n\nBuy at https://shop.example/sale', { autolink: true })
  const links = extractLinks(blocks)
  const { html } = renderEmail(blocks, {
    subject: 'S', preheader: null, lang: 'en', brandColor: '#0B8A92', company: 'Co', address: '',
    footer: { reason: 'r', unsubscribe: 'u' }, unsubscribeUrl: 'https://app.example/u',
    linkHref: (u) => `https://app.example/c?i=${links.indexOf(u)}`, openPixelUrl: 'https://app.example/o',
  })
  assert.ok(html.includes('href="https://app.example/c?i=0"'))
  assert.ok(html.includes('src="https://app.example/o"'))
})
