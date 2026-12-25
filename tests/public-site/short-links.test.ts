// Short links: the visitor's text for WhatsApp (/l/<code>?text=…)
import test from 'node:test'
import assert from 'node:assert/strict'
import { LINK_TEXT_MAX, takesWhatsAppText, visitorText, withVisitorText } from '../../lib/short-link-text'

const WA = 'https://wa.me/905550001122'
const textOf = (url: string) => {
  const raw = /[?&]text=([^&#]*)/.exec(url)?.[1] ?? ''
  assert.ok(!raw.includes('+'), `a space is written %20, never "+": ${raw}`)
  return decodeURIComponent(raw)
}

test('the text arrives in WhatsApp exactly as written', () => {
  for (const text of ['Hello there', 'مرحبًا، أريد جلسة تصوير', 'Fotoğraf çekimi: İğne & şık', 'line 1\nline 2', '1+1 = 2', '50% #1 ?a=b&c=d', '👩‍👩‍👧 📸', '"quotes" <b>']) {
    const url = withVisitorText(WA, text)
    assert.ok(url.startsWith(`${WA}?text=`), url)
    assert.equal(textOf(url), text)
    assert.equal(new URL(url).searchParams.get('text'), text)
  }
})

test('the visitor\'s text replaces the stored one; the other parameters stay as they are', () => {
  assert.equal(withVisitorText(`${WA}?text=Hi%20you`, 'a b'), `${WA}?text=a%20b`)
  assert.equal(withVisitorText('https://api.whatsapp.com/send?phone=90555&text=x&lang=ar', 'a b'), 'https://api.whatsapp.com/send?phone=90555&lang=ar&text=a%20b')
  assert.equal(withVisitorText('https://api.whatsapp.com/send/?phone=90555', 'a'), 'https://api.whatsapp.com/send/?phone=90555&text=a')
})

test('without a text the stored address is opened unchanged', () => {
  for (const raw of [undefined, '', '  ', '\n', [], [''], 5]) assert.equal(withVisitorText(`${WA}?text=Hi`, raw), `${WA}?text=Hi`)
})

test('only a WhatsApp chat gets the text', () => {
  for (const url of ['https://shop.example/page', 'https://shop.example/page?text=x', 'https://chat.whatsapp.com/AbC', 'https://wa.me/message/ABC', 'https://wa.me/c/90555', 'https://whatsapp.com/channel/1',
    'https://wa.me.evil.example/90555', 'https://evil.example/wa.me/90555', 'https://wa.me@evil.example/1', 'https://user@wa.me/90555', 'https://wa.me:8443/90555', 'nonsense']) {
    assert.equal(takesWhatsAppText(url), false, url)
    assert.equal(withVisitorText(url, 'secret'), url)
  }
})

test('the text cannot change the address', () => {
  const url = new URL(withVisitorText(WA, 'x&phone=1#y\r\nLocation: https://evil.example\u0000'))
  assert.equal(url.host + url.pathname, 'wa.me/905550001122')
  assert.deepEqual([...url.searchParams.keys()], ['text'])
  assert.equal(url.searchParams.get('text'), 'x&phone=1#y\nLocation: https://evil.example')
})

test('odd input: repeated text, half characters, very long text', () => {
  assert.equal(visitorText(['first', 'second']), 'first')
  assert.equal(visitorText('a\uD83D'), 'a\uFFFD')
  assert.doesNotThrow(() => withVisitorText(WA, 'a\uD83D'))
  const long = visitorText('x' + '📸'.repeat(LINK_TEXT_MAX)) as string
  assert.ok(long.length <= LINK_TEXT_MAX)
  assert.doesNotThrow(() => encodeURIComponent(long))
})
