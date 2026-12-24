// CRM settings: a value that cannot be stored is refused with its field, never dropped in silence.
// Run: node scripts/run-ts-tests.mjs tests/growth/settings.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://127.0.0.1:1'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'k'

test('refused with the field; everything else is taken', async () => {
  const { settingsProblem, sanitizeSettings } = await import('../../lib/growth/settings')
  const now = sanitizeSettings({})
  const why = (raw: unknown) => { const p = settingsProblem(raw, now); return p && [p.code, p.field, ...(p.step ? [p.step] : [])] }
  assert.deepEqual(why({ brand: { logo_url: 'http://a.com/l.png' } }), ['link_https', 'brand.logo_url'])
  assert.deepEqual(why({ brand: { website: 'not a link' } }), ['link_invalid', 'brand.website'])
  assert.deepEqual(why({ brand: { color: 'red' } }), ['color_invalid', 'brand.color'])
  assert.deepEqual(why({ reviews: { google_review_url: 'javascript:alert(1)' } }), ['link_https', 'reviews.google_review_url'])
  assert.deepEqual(why({ messaging: { template_name: 'قالب' } }), ['template_name_invalid', 'messaging.template_name'])
  assert.deepEqual(why({ loyalty: { extra_keywords: Array.from({ length: 11 }, (_, i) => `w${i}`) } }), ['too_many_words', 'loyalty.extra_keywords'])
  assert.deepEqual(why({ cart: { steps: [{ delay_minutes: 60 }, { delay_minutes: 30 }] } }), ['cart_steps_order', 'cart.steps', 2])
  assert.deepEqual(why({ cart: { steps: [{ delay_minutes: 2880 }], expire_days: 1 } }), ['cart_step_after_stop', 'cart.steps', 1])
  for (const fine of [{}, { cart: { enabled: true } }, { brand: { logo_url: '', website: 'http://a.com', color: '' } }, { reviews: { google_review_url: 'g.page/r/abc/review' } }]) assert.equal(why(fine), null, JSON.stringify(fine))

  const s = sanitizeSettings({ brand: { website: 'http://a.com', logo_url: 'www.a.com/l.png' }, reviews: { google_review_url: 'g.page/r/abc/review' }, messaging: { template_name: 'Order Update' } })
  assert.deepEqual([s.brand.website, s.brand.logo_url, s.reviews.google_review_url, s.messaging.template_name], ['http://a.com', 'https://www.a.com/l.png', 'https://g.page/r/abc/review', 'order_update'])
})
