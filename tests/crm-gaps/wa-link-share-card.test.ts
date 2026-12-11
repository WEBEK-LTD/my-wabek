import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SHARE_DESCRIPTION, DEFAULT_SHARE_DESCRIPTION_AR, SHARE_IMAGE_H, SHARE_IMAGE_W,
  coverCrop, escapeHtml, httpsUrl, imageSize, isPreviewCrawler, linkableNumbers, outputSize, shareCard, shareCardHtml, shareFields, waPhoneDigits,
} from '../../lib/crm-qw/share-card'
import { linkFields } from '../../lib/crm-qw/links'

// ── crawler detection ──────────────────────────────────────────────────────
test('isPreviewCrawler: link-preview fetchers', () => {
  for (const ua of [
    'WhatsApp/2.23.20.0 A',
    'WhatsApp/2.2412.54 i',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'facebookexternalhit/1.1 Facebot Twitterbot/1.0', // iMessage
    'Facebot',
    'Twitterbot/1.0',
    'TelegramBot (like TwitterBot)',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
    'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    'Mozilla/5.0 (Windows NT 6.1; WOW64) SkypeUriPreview Preview/0.5',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1)',
    'Pinterest/0.2 (+https://www.pinterest.com/bot.html)',
    'Mozilla/5.0 (compatible; Pinterestbot/1.0; +http://www.pinterest.com/bot.html)',
    'Mozilla/5.0 (compatible; vkShare; +http://vk.com/dev/Share)',
    'Mozilla/5.0 (compatible; redditbot/1.0; +http://www.reddit.com/feedback)',
  ]) assert.equal(isPreviewCrawler(ua), true, ua)
})

test('isPreviewCrawler: people and other clients keep the redirect', () => {
  for (const ua of [
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
    // In-app browsers of Facebook / Instagram are people tapping the link
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/460.0]',
    'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Instagram 330.0.0.0 Android',
    'curl/8.5.0',
    '',
  ]) assert.equal(isPreviewCrawler(ua), false, ua)
  assert.equal(isPreviewCrawler(undefined), false)
  assert.equal(isPreviewCrawler(42), false)
})

// ── phone + numbers ────────────────────────────────────────────────────────
test('waPhoneDigits: digits with the country code', () => {
  assert.equal(waPhoneDigits('+966 50 123 4567'), '966501234567')
  assert.equal(waPhoneDigits('00966501234567'), '966501234567')
  assert.equal(waPhoneDigits('201001234567:12@s.whatsapp.net'), '201001234567')
  assert.equal(waPhoneDigits('+1 (555) 010-9999'), '15550109999')
  assert.equal(waPhoneDigits(201001234567), '201001234567')
  assert.equal(waPhoneDigits('0501234567'), null) // local number: no country code
  assert.equal(waPhoneDigits('pending'), null)
  assert.equal(waPhoneDigits('unknown'), null)
  assert.equal(waPhoneDigits('1234567'), null)
  assert.equal(waPhoneDigits('1234567890123456'), null)
  assert.equal(waPhoneDigits(null), null)
})

test('linkableNumbers: every channel with a real phone, connected + default first', () => {
  const out = linkableNumbers([
    { id: 'a', display_name: 'Old', phone_number: '+20 100 123 4567', status: 'disconnected', instance_type: 'wa_web' },
    { id: 'b', display_name: null, phone_number: 'pending', status: 'qr_pending', instance_type: 'wa_web' },
    { id: 'c', display_name: 'Cloud', phone_number: '+1 555-010-9999', status: 'connected', instance_type: 'cloud_api' },
    { id: 'd', name: 'Web', phone_number: '966501234567', status: 'connected', is_default: true, type: 'wa_web' },
    { id: 'e', phone_number: 'unknown', status: 'connected' },
  ])
  assert.deepEqual(out.map(n => n.id), ['d', 'c', 'a'])
  assert.equal(out[1].phone_number, '15550109999')
  assert.equal(out[1].channel, 'cloud_api')
  assert.equal(out[0].name, 'Web')
  assert.deepEqual(linkableNumbers(null), [])
})

// ── field validation ───────────────────────────────────────────────────────
test('shareFields: lengths, https only, clearing', () => {
  assert.deepEqual(shareFields({}), {})
  const ok = shareFields({ share_title: '  Summer\nsale  ', share_description: 'Up to 50% off', share_image_url: 'https://cdn.example.com/a.jpg', share_image_width: 1200, share_image_height: 630 })
  assert.deepEqual(ok, { share_title: 'Summer sale', share_description: 'Up to 50% off', share_image_url: 'https://cdn.example.com/a.jpg', share_image_width: 1200, share_image_height: 630 })
  assert.ok('error' in shareFields({ share_title: 'x'.repeat(101) }))
  assert.ok('error' in shareFields({ share_description: 'x'.repeat(201) }))
  assert.ok('error' in shareFields({ share_image_url: 'http://example.com/a.jpg' }))
  assert.ok('error' in shareFields({ share_image_url: 'javascript:alert(1)' }))
  assert.ok('error' in shareFields({ share_image_url: '/brand/logo.png' }))
  assert.ok('error' in shareFields({ share_image_url: 'https://user:pw@example.com/a.jpg' }))
  assert.ok('error' in shareFields({ share_image_url: 'https://example.com/' + 'a'.repeat(1000) }))
  assert.deepEqual(shareFields({ share_image_url: '' }), { share_image_url: null, share_image_width: null, share_image_height: null })
  assert.deepEqual(shareFields({ share_title: '', share_description: null }), { share_title: null, share_description: null })
  // Width without height (or nonsense) is dropped
  assert.deepEqual(shareFields({ share_image_url: 'https://e.com/a.png', share_image_width: 1200 }), { share_image_url: 'https://e.com/a.png', share_image_width: null, share_image_height: null })
  assert.deepEqual(shareFields({ share_image_url: 'https://e.com/a.png', share_image_width: -1, share_image_height: 'x' }), { share_image_url: 'https://e.com/a.png', share_image_width: null, share_image_height: null })
})

test('linkFields: share fields join the link fields; errors pass through', () => {
  const f = linkFields({ name: 'Ad', share_title: 'Hi' }) as Record<string, unknown>
  assert.equal(f.name, 'Ad')
  assert.equal(f.share_title, 'Hi')
  assert.ok('error' in linkFields({ name: 'Ad', share_image_url: 'ftp://x.com/a.png' }))
})

test('httpsUrl', () => {
  assert.equal(httpsUrl('https://x.supabase.co/storage/v1/object/public/a b.jpg'), 'https://x.supabase.co/storage/v1/object/public/a%20b.jpg')
  assert.equal(httpsUrl('https://localhost/a.png'), null)
  assert.equal(httpsUrl(null), null)
})

// ── card values ────────────────────────────────────────────────────────────
const link = { name: 'Instagram summer ad' }
test('shareCard: own values', () => {
  const c = shareCard({ code: 'AB3XK9', origin: 'https://waabek.com/', businessName: 'Cafe', link: { ...link, share_title: 'Summer menu', share_description: 'New drinks', share_image_url: 'https://cdn.example.com/c.webp', share_image_width: 1200, share_image_height: 630 } })
  assert.equal(c.title, 'Summer menu')
  assert.equal(c.description, 'New drinks')
  assert.equal(c.url, 'https://waabek.com/w/AB3XK9')
  assert.deepEqual(c.image, { url: 'https://cdn.example.com/c.webp', width: 1200, height: 630, type: 'image/webp' })
  assert.equal(c.large, true)
})

test('shareCard: defaults — business name, generic text, logo, then the WABEK mark', () => {
  const a = shareCard({ code: 'AB3XK9', origin: 'https://waabek.com', businessName: 'Cafe Nour', logoUrl: 'https://cdn.example.com/logo.png', link })
  assert.equal(a.title, 'Cafe Nour')
  assert.equal(a.description, DEFAULT_SHARE_DESCRIPTION)
  assert.equal(a.image.url, 'https://cdn.example.com/logo.png')
  assert.equal(a.large, false)
  const b = shareCard({ code: 'AB3XK9', origin: 'https://brand.example', link, logoUrl: '/relative.png' })
  assert.equal(b.title, 'Instagram summer ad')
  assert.deepEqual(b.image, { url: 'https://brand.example/brand/logo-mark-512.png', width: 512, height: 512, type: 'image/png' })
  const ar = shareCard({ code: 'AB3XK9', origin: 'https://waabek.com', link: { name: 'إعلان رمضان' } })
  assert.equal(ar.description, DEFAULT_SHARE_DESCRIPTION_AR)
})

// ── crawler HTML ───────────────────────────────────────────────────────────
test('escapeHtml', () => {
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
})

test('shareCardHtml: all tags present', () => {
  const c = shareCard({ code: 'AB3XK9', origin: 'https://waabek.com', link: { ...link, share_image_url: 'https://cdn.example.com/c.jpg', share_image_width: 1200, share_image_height: 630 } })
  const html = shareCardHtml(c, 'https://wa.me/966501234567?text=Hi%20(ref%20AB3XK9)')
  for (const tag of [
    '<meta property="og:title" content="Instagram summer ad">',
    '<meta property="og:description" content="Chat with us on WhatsApp">',
    '<meta property="og:url" content="https://waabek.com/w/AB3XK9">',
    '<meta property="og:image" content="https://cdn.example.com/c.jpg">',
    '<meta property="og:image:type" content="image/jpeg">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<link rel="canonical" href="https://waabek.com/w/AB3XK9">',
    '<a href="https://wa.me/966501234567?text=Hi%20(ref%20AB3XK9)">',
  ]) assert.ok(html.includes(tag), tag)
  assert.ok(html.startsWith('<!doctype html>'))
  assert.ok(!html.includes('og:site_name')) // no business name → tag left out
})

test('shareCardHtml: hostile values are escaped everywhere', () => {
  const evil = `"><script>alert('x')</script><meta property="og:title" content="pwn`
  const c = shareCard({ code: 'AB3XK9', origin: 'https://waabek.com', businessName: evil, link: { name: evil, share_title: evil, share_description: `</title><img src=x onerror=alert(1)>` } })
  const html = shareCardHtml(c, `https://wa.me/1?text="><script>`)
  assert.ok(!html.includes('<script>'))
  assert.ok(!html.includes('<img'))
  assert.ok(!html.includes(`content="pwn`))
  assert.equal((html.match(/property="og:title"/g) || []).length, 1)
  assert.ok(html.includes('&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;'))
})

// ── image helpers ──────────────────────────────────────────────────────────
test('coverCrop + outputSize: 1.91:1 centre crop, never upscaled', () => {
  assert.deepEqual(coverCrop(2400, 1260), { sx: 0, sy: 0, sw: 2400, sh: 1260 })
  assert.deepEqual(coverCrop(1000, 1000), { sx: 0, sy: 238, sw: 1000, sh: 525 })
  assert.deepEqual(coverCrop(4000, 1000), { sx: 1048, sy: 0, sw: 1905, sh: 1000 })
  assert.deepEqual(outputSize(3000, 2000), { w: SHARE_IMAGE_W, h: SHARE_IMAGE_H })
  assert.deepEqual(outputSize(800, 800), { w: 800, h: 420 })
})

test('imageSize: PNG / JPEG / WebP headers', () => {
  const png = new Uint8Array(24)
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0xb0, 0, 0, 0x02, 0x76])
  assert.deepEqual(imageSize(png), { width: 1200, height: 630 })
  // SOI, APP0 (len 16), SOF0 (len 17): height 630, width 1200
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, 0x02, 0x76, 0x04, 0xb0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(imageSize(jpeg), { width: 1200, height: 630 })
  const vp8x = new Uint8Array(30)
  vp8x.set(Array.from('RIFF').map(c => c.charCodeAt(0)), 0)
  vp8x.set(Array.from('WEBPVP8X').map(c => c.charCodeAt(0)), 8)
  vp8x.set([0xaf, 0x04, 0x00, 0x75, 0x02, 0x00], 24) // 1199+1, 629+1
  assert.deepEqual(imageSize(vp8x), { width: 1200, height: 630 })
  assert.equal(imageSize(new Uint8Array([1, 2, 3])), null)
})
