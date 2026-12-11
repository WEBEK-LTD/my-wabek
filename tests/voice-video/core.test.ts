import test from 'node:test'
import assert from 'node:assert/strict'
import { vvAccessFromPlan, effectiveCap, remaining, monthKey, billableMinutes, shouldAlert } from '@/lib/voice-video/plan'
import { DEFAULT_RATES, mergeRates, estimateVoice, estimateVideos, scriptSeconds, voiceCostPerMinute, videoRateKey } from '@/lib/voice-video/costs'
import { parseCredential, isProvider, CRED_FIELDS, PROVIDERS } from '@/lib/voice-video/credentials-spec'
import { signBody, verifyBody, signedHeaders } from '@/lib/voice-video/service-auth'
import { ctext, fmtDuration, asLang } from '@/lib/voice-video/texts'
import { CUSTOMER_TEXT } from '@/locales/dashboard/voice-video/customer-text'
import { VV_PLAN_FIELDS } from '@/lib/voice-video/plan-fields'

test('plan access: explicit true only, limits only when the feature is on', () => {
  assert.deepEqual(vvAccessFromPlan(null), { voice: false, video: false, maxNumbers: 0, maxMinutesMonth: 0, maxVideosMonth: 0 })
  assert.deepEqual(vvAccessFromPlan({ allow_voice_bot: true, max_voice_numbers: 2, max_voice_minutes_month: 500, allow_ai_videos: 'true', max_ai_videos_month: 300 }),
    { voice: true, video: false, maxNumbers: 2, maxMinutesMonth: 500, maxVideosMonth: 0 })
  assert.deepEqual(vvAccessFromPlan({ allow_voice_bot: true, max_voice_numbers: -1, max_voice_minutes_month: -5, allow_ai_videos: true, max_ai_videos_month: null }),
    { voice: true, video: true, maxNumbers: -1, maxMinutesMonth: -1, maxVideosMonth: 0 })
  assert.deepEqual([...VV_PLAN_FIELDS], ['allow_voice_bot', 'allow_ai_videos', 'max_voice_numbers', 'max_voice_minutes_month', 'max_ai_videos_month'])
})

test('caps: account cap never above the plan; -1 unlimited; remaining', () => {
  assert.equal(effectiveCap(500, null), 500)
  assert.equal(effectiveCap(500, 100), 100)
  assert.equal(effectiveCap(500, 900), 500)
  assert.equal(effectiveCap(-1, 900), 900)
  assert.equal(effectiveCap(-1, null), -1)
  assert.equal(effectiveCap(0, 50), 0)
  assert.equal(remaining(-1, 10), Infinity)
  assert.equal(remaining(10, 12), 0)
  assert.equal(remaining(10, 3), 7)
})

test('metering helpers', () => {
  assert.equal(monthKey(Date.parse('2026-12-31T23:59:59Z')), '2026-12-01')
  assert.equal(monthKey(Date.parse('2027-01-01T00:00:00Z')), '2027-01-01')
  assert.equal(billableMinutes(0), 0)
  assert.equal(billableMinutes(1), 1)
  assert.equal(billableMinutes(60), 1)
  assert.equal(billableMinutes(61), 2)
  assert.equal(billableMinutes(null), 0)
  assert.equal(shouldAlert(100, 79, 80, null, '2026-12'), false)
  assert.equal(shouldAlert(100, 80, 80, null, '2026-12'), true)
  assert.equal(shouldAlert(100, 95, 80, '2026-12', '2026-12'), false)
  assert.equal(shouldAlert(100, 95, 80, '2026-11', '2026-12'), true)
  assert.equal(shouldAlert(-1, 1e6, 80, null, '2026-12'), false)
})

test('cost estimates', () => {
  const r = mergeRates({ telephony_per_min: 0.02, bogus: 5, ai_per_min: -1, tts_per_1k_chars: 'x' })
  assert.equal(r.telephony_per_min, 0.02)
  assert.equal(r.ai_per_min, DEFAULT_RATES.ai_per_min)
  assert.equal(r.tts_per_1k_chars, DEFAULT_RATES.tts_per_1k_chars)
  const plain = estimateVoice(DEFAULT_RATES, { minutes: 100, elevenlabs: false, recording: false })
  assert.deepEqual(plain.lines.map(l => l.key), ['telephony', 'speech_to_text', 'ai'])
  assert.equal(plain.perMinute, Math.round((0.0085 + 0.03 + 0.002) * 10000) / 10000)
  assert.equal(plain.total, Math.round(plain.perMinute * 100 * 100) / 100)
  const full = estimateVoice(DEFAULT_RATES, { minutes: 100, elevenlabs: true, recording: true })
  assert.deepEqual(full.lines.map(l => l.key), ['telephony', 'speech_to_text', 'ai', 'tts', 'recording'])
  assert.ok(full.total > plain.total)
  assert.equal(voiceCostPerMinute(DEFAULT_RATES, { elevenlabs: true, recording: false }).find(l => l.key === 'tts')!.amount, 0.081)
  assert.deepEqual(estimateVideos(DEFAULT_RATES, 'render', 100, 30), { perVideo: 0, total: 0 })
  assert.deepEqual(estimateVideos(DEFAULT_RATES, 'heygen', 10, 30), { perVideo: 0.5, total: 5 })
  assert.equal(videoRateKey('did'), 'video_did_per_min')
  assert.equal(scriptSeconds(''), 5)
  assert.equal(scriptSeconds('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'), 8)
})

test('credentials: only known fields, patterns, public meta and last4', () => {
  assert.equal(isProvider('twilio'), true)
  assert.equal(isProvider('skype'), false)
  for (const p of PROVIDERS) assert.ok(CRED_FIELDS[p].length > 0)
  const tw = parseCredential('twilio', { account_sid: ' AC' + 'a'.repeat(32) + ' ', auth_token: 'b'.repeat(28) + 'wxyz', extra: 'no' })
  assert.equal(tw.ok, true)
  if (tw.ok) {
    assert.deepEqual(tw.secret, { account_sid: 'AC' + 'a'.repeat(32), auth_token: 'b'.repeat(28) + 'wxyz' })
    assert.deepEqual(tw.meta, { account_sid: 'AC' + 'a'.repeat(32), last4: 'wxyz' })
  }
  assert.deepEqual(parseCredential('twilio', { account_sid: 'XX', auth_token: 'b'.repeat(32) }), { ok: false, field: 'account_sid' })
  const pem = '-----BEGIN PRIVATE KEY-----\r\nMIIEv\r\n-----END PRIVATE KEY-----'
  const vo = parseCredential('vonage', { application_id: '123e4567-e89b-12d3-a456-426614174000', private_key: pem, signature_secret: 'sig' })
  assert.equal(vo.ok, true)
  if (vo.ok) { assert.ok(!vo.secret.private_key.includes('\r')); assert.equal(vo.meta.application_id, '123e4567-e89b-12d3-a456-426614174000') }
  assert.deepEqual(parseCredential('heygen', { api_key: 'short' }), { ok: false, field: 'api_key' })
})

test('service request signing', () => {
  const now = 1_800_000_000
  const sig = signBody('secret', now, '{"call_id":"x"}')
  assert.equal(verifyBody('secret', String(now), '{"call_id":"x"}', sig, now + 100), true)
  assert.equal(verifyBody('secret', String(now), '{"call_id":"y"}', sig, now), false)
  assert.equal(verifyBody('secret', String(now), '{"call_id":"x"}', sig, now + 400), false)
  assert.equal(verifyBody('secret', 'abc', '', sig, now), false)
  assert.equal(verifyBody('', String(now), '', sig, now), false)
  const h = signedHeaders('k', 'body', now)
  assert.equal(verifyBody('k', h['x-vv-timestamp'], 'body', h['x-vv-signature'], now), true)
})

test('customer texts: every language has every key and the same placeholders', () => {
  const en = CUSTOMER_TEXT.en
  for (const lang of ['ar', 'fr', 'tr'] as const) {
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      const ph = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join(',')
      assert.ok(CUSTOMER_TEXT[lang][k], `${lang}.${k}`)
      assert.equal(ph(CUSTOMER_TEXT[lang][k]), ph(en[k]), `${lang}.${k} placeholders`)
    }
  }
  assert.equal(ctext('ar', 'agreed_order', { number: 12, items: '2 × قهوة', total: '30 AED' }), '🛒 الطلب رقم 12: 2 × قهوة — الإجمالي 30 AED')
  assert.equal(fmtDuration(187), '3:07')
  assert.equal(asLang('ar-EG'), 'ar')
  assert.equal(asLang('de'), 'en')
})
