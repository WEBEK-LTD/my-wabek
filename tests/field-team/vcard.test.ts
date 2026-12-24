import test from 'node:test'
import assert from 'node:assert/strict'
import { buildVCard, cardSlug, CARD_SLUG_RE, foldLine, safeWebsite, socialUrl, splitName, vcardFilename, vEscape } from '@/lib/field-team/core/vcard'

test('vCard has the required lines and CRLF endings', () => {
  const v = buildVCard({ fullName: 'Sara Al Harbi', title: 'Sales, Riyadh', company: 'Acme; Co', phone: '966500000001', whatsapp: '966500000002', email: 'sara@example.com', url: 'https://waabek.com/card/sara' })
  assert.ok(v.startsWith('BEGIN:VCARD\r\nVERSION:3.0\r\n'))
  assert.ok(v.endsWith('END:VCARD\r\n'))
  assert.match(v, /\r\nN:Harbi;Sara Al;;;\r\n/)
  assert.match(v, /\r\nTITLE:Sales\\, Riyadh\r\n/)
  assert.match(v, /\r\nORG:Acme\\; Co\r\n/)
  assert.match(v, /TEL;TYPE=WORK,VOICE:\+966500000001/)
  assert.match(v, /TEL;TYPE=CELL:\+966500000002/)
  assert.match(v, /X-SOCIALPROFILE;TYPE=whatsapp:https:\/\/wa\.me\/966500000002/)
  assert.ok(!/\n(?<!\r)/.test(v.replace(/\r\n/g, '')))
})

test('same phone and WhatsApp number is listed once', () => {
  const v = buildVCard({ fullName: 'A', phone: '123456789', whatsapp: '123456789' })
  assert.equal(v.match(/TEL/g)?.length, 1)
})

test('long Arabic lines are folded at 75 octets without splitting a character', () => {
  const line = 'NOTE:' + 'مرحبا بكم في متجرنا '.repeat(8)
  const folded = foldLine(line)
  for (const part of folded.split('\r\n')) assert.ok(new TextEncoder().encode(part).length <= 75)
  assert.equal(folded.split('\r\n').map((p, i) => (i ? p.slice(1) : p)).join(''), line)
})

test('escaping and names', () => {
  assert.equal(vEscape('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne')
  assert.deepEqual(splitName('Mohamed'), { given: 'Mohamed', family: '' })
  assert.equal(vcardFilename('سارة'), 'contact.vcf')
  assert.equal(vcardFilename('Émile Zola'), 'Emile-Zola.vcf')
})

test('social links: handles and URLs of the right network only', () => {
  assert.equal(socialUrl('instagram', '@shop.ksa'), 'https://www.instagram.com/shop.ksa')
  assert.equal(socialUrl('linkedin', 'https://linkedin.com/in/sara'), 'https://linkedin.com/in/sara')
  assert.equal(socialUrl('linkedin', 'https://evil.com/in/sara'), null)
  assert.equal(socialUrl('x', 'javascript:alert(1)'), null)
  assert.equal(safeWebsite('example.com'), 'https://example.com/')
  assert.equal(safeWebsite('localhost'), null)
})

test('slugs', () => {
  assert.equal(cardSlug('Sara Al-Harbi', 'k3'), 'sara-al-harbi-k3')
  assert.ok(CARD_SLUG_RE.test(cardSlug('سارة', 'ab12')))
  assert.ok(CARD_SLUG_RE.test(cardSlug('Émile', '')))
})
