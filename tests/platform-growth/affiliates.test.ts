// Run: node --experimental-strip-types --no-warnings --import ./scripts/ts-test-loader.mjs --test tests/platform-growth/affiliates.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SETTINGS, balances, canonicalEmail, cardFraudFlags, commissionAmount, coveredMonths, earningShare, earnsForPeriod, monthNumber, unreviewedFlags, landingPath, maskEmail,
  normalizeCode, payoutProblem, rateFor, reversalTotal, sanitizeSettings, signupFraudFlags,
} from '@/lib/platform-growth/affiliates/core'
import { signAffCookie, verifyAffCookie } from '@/lib/platform-growth/affiliates/cookie'
import { parseAffiliateInput } from '@/lib/platform-growth/affiliates/input'

const S = sanitizeSettings({ ...DEFAULT_SETTINGS, enabled: true })

test('settings: defaults, clamping, tiers sorted and deduplicated, OFF by default', () => {
  assert.equal(sanitizeSettings(null).enabled, false)
  const s = sanitizeSettings({ enabled: true, base_rate_pct: 500, cookie_days: 0, recurring_months: 0, tiers: [{ min_paid: 50, rate_pct: 30 }, { min_paid: 10, rate_pct: 25 }, { min_paid: 10, rate_pct: 26 }, { min_paid: 0, rate_pct: 40 }], payout_methods: ['paypal', 'cash'] })
  assert.equal(s.base_rate_pct, 90)
  assert.equal(s.cookie_days, 1)
  assert.equal(s.recurring_months, 1)
  assert.deepEqual(s.tiers, [{ min_paid: 10, rate_pct: 26 }, { min_paid: 50, rate_pct: 30 }])
  assert.deepEqual(s.payout_methods, ['paypal'])
  assert.equal(sanitizeSettings({ recurring_months: -1 }).recurring_months, -1)
})

test('rate: base, tiers by paid referrals, personal override wins', () => {
  assert.equal(rateFor(S, 0, null), 20)
  assert.equal(rateFor(S, 9, null), 20)
  assert.equal(rateFor(S, 10, null), 25)
  assert.equal(rateFor(S, 120, null), 30)
  assert.equal(rateFor(S, 120, 12.5), 12.5)
  assert.equal(rateFor(S, 0, 0), 0)
})

test('recurring cap: 12 paid months, or lifetime with -1', () => {
  assert.equal(earnsForPeriod(S, 1), true)
  assert.equal(earnsForPeriod(S, 12), true)
  assert.equal(earnsForPeriod(S, 13), false)
  assert.equal(earnsForPeriod({ ...S, recurring_months: -1 }, 400), true)
  assert.equal(earnsForPeriod(S, 0), false)
})

test('the period is counted in months from the first payment, not in invoices', () => {
  const at = (d: string) => Date.parse(`${d}T10:00:00Z`)
  const n = (d: string, first = '2026-01-31') => monthNumber(at(first), at(d))
  assert.deepEqual(['2026-01-31', '2026-02-15', '2026-02-28', '2026-03-30', '2026-12-31', '2027-01-31'].map(d => n(d)), [1, 1, 2, 3, 12, 13])
  const day = 86400, month = { amount: 1000, period: { start: day, end: 32 * day } }, year = { amount: 9900, period: { start: day, end: 366 * day } }
  assert.equal(coveredMonths([month]), 1)
  assert.equal(coveredMonths([{ amount: -300, period: year.period }, { amount: 500, period: { start: day, end: 13 * day } }]), 1, 'a credit line does not count')
  assert.equal(coveredMonths([year]), 12)
  assert.equal(coveredMonths([]), 1)
  assert.equal(earningShare(S, 1, 12), 1)
  assert.equal(earningShare(S, 7, 12), 0.5)
  assert.equal(earningShare(S, 12, 1), 1)
  assert.equal(earningShare(S, 13, 1), 0)
  assert.equal(earningShare({ ...S, recurring_months: -1 }, 60, 12), 1)
})

test('a reviewed warning does not hold the next payment, a new one does', () => {
  assert.deepEqual(unreviewedFlags(['same_ip'], ['same_ip']), [])
  assert.deepEqual(unreviewedFlags(['same_ip', 'shared_card'], ['same_ip']), ['shared_card'])
  assert.deepEqual(unreviewedFlags(['same_ip'], null), ['same_ip'])
})

test('commission amount rounds to cents', () => {
  assert.equal(commissionAmount(79, 20), 15.8)
  assert.equal(commissionAmount(29.99, 25), 7.5)
  assert.equal(commissionAmount(-5, 20), 0)
})

test('reversal: proportional, cumulative and idempotent for refunds; full for disputes', () => {
  // 50% refunded of a 7900-cent charge → half of a 15.80 commission
  assert.equal(reversalTotal({ kind: 'refund', commission: 15.8, alreadyReversed: 0, chargeAmount: 7900, amountRefunded: 3950 }), 7.9)
  // Stripe replays the same event → same total (no double reversal)
  assert.equal(reversalTotal({ kind: 'refund', commission: 15.8, alreadyReversed: 7.9, chargeAmount: 7900, amountRefunded: 3950 }), 7.9)
  // A second refund brings it to 100%
  assert.equal(reversalTotal({ kind: 'refund', commission: 15.8, alreadyReversed: 7.9, chargeAmount: 7900, amountRefunded: 7900 }), 15.8)
  assert.equal(reversalTotal({ kind: 'dispute', commission: 15.8, alreadyReversed: 0, chargeAmount: 7900, amountRefunded: 0 }), 15.8)
  // never below what was already reversed
  assert.equal(reversalTotal({ kind: 'refund', commission: 10, alreadyReversed: 6, chargeAmount: 100, amountRefunded: 10 }), 6)
})

test('cookie: signed, tamper-proof, expires with the program cookie length', () => {
  const now = Date.UTC(2026, 11, 11)
  const v = signAffCookie({ code: 'ABCD2345', visitor: 'visitor_123456', ts: now }, 'secret')
  assert.deepEqual(verifyAffCookie(v, 'secret', 60, now + 1000), { code: 'ABCD2345', visitor: 'visitor_123456', ts: now })
  assert.equal(verifyAffCookie(v, 'other-secret', 60, now), null)
  assert.equal(verifyAffCookie(v.replace('ABCD2345', 'ZZZZ2345'), 'secret', 60, now), null)
  assert.equal(verifyAffCookie(v, 'secret', 60, now + 61 * 86400_000), null)
  assert.equal(verifyAffCookie('garbage', 'secret', 60, now), null)
  assert.equal(verifyAffCookie(v, '', 60, now), null)
})

test('codes and landing paths are validated', () => {
  assert.equal(normalizeCode(' abcd2345 '), 'ABCD2345')
  assert.equal(normalizeCode('a%b'), null)
  assert.equal(landingPath('/pricing'), '/pricing')
  assert.equal(landingPath('https://evil.example'), '/')
  assert.equal(landingPath('//evil.example'), '/')
})

test('fraud: self-referral, e-mail variants, same IP / device, IP burst', () => {
  const affiliate = { user_id: 'u1', email: 'Sam.Smith@gmail.com', signup_ip_hash: 'h:ip1', signup_device_hash: 'd:dev1' }
  assert.deepEqual(signupFraudFlags({ affiliate, user: { id: 'u2', email: 'other@example.com' }, ipHash: 'h:ip9', deviceHash: 'd:dev9', recentSameIp: 0 }), [])
  assert.ok(signupFraudFlags({ affiliate, user: { id: 'u1' }, recentSameIp: 0 }).includes('self_referral'))
  assert.ok(signupFraudFlags({ affiliate, user: { id: 'u3', email: 'samsmith+promo@googlemail.com' }, recentSameIp: 0 }).includes('same_email'))
  const f = signupFraudFlags({ affiliate, user: { id: 'u4' }, ipHash: 'h:ip1', deviceHash: 'd:dev1', recentSameIp: 0 })
  assert.ok(f.includes('same_ip') && f.includes('same_device'))
  assert.ok(signupFraudFlags({ affiliate, user: { id: 'u5' }, ipHash: 'h:ip7', recentSameIp: 2 }).includes('ip_burst'))
  assert.ok(!signupFraudFlags({ affiliate, user: { id: 'u5' }, ipHash: 'h:ip7', recentSameIp: 1 }).includes('ip_burst'))
  assert.equal(canonicalEmail('A.B+x@Gmail.com'), 'ab@gmail.com')
})

test('fraud: same card across referrals or the affiliate’s own card', () => {
  assert.deepEqual(cardFraudFlags('fp1', [], []), [])
  assert.deepEqual(cardFraudFlags('fp1', ['fp1'], []), ['same_card'])
  assert.deepEqual(cardFraudFlags('fp1', [], ['fp1']), ['own_card'])
  assert.deepEqual(cardFraudFlags(null, ['fp1'], ['fp1']), [])
})

test('balances: hold, flagged, reversals, payouts, per currency', () => {
  const now = Date.UTC(2026, 11, 11)
  const past = new Date(now - 86400_000).toISOString(), future = new Date(now + 86400_000).toISOString()
  const b = balances([
    { amount: 20, currency: 'USD', status: 'pending', available_at: past },
    { amount: 10, currency: 'USD', status: 'pending', available_at: future },
    { amount: 5, currency: 'USD', status: 'flagged', available_at: past },
    { amount: 8, reversed_amount: 8, currency: 'USD', status: 'reversed', available_at: past },
    { amount: 12, reversed_amount: 2, currency: 'USD', status: 'approved', available_at: future },
    { amount: 40, currency: 'EUR', status: 'approved', available_at: past },
  ], [
    { amount: 15, currency: 'USD', status: 'paid' },
    { amount: 5, currency: 'USD', status: 'requested' },
    { amount: 99, currency: 'USD', status: 'rejected' },
  ], now)
  const usd = b.find(x => x.currency === 'USD')!
  assert.equal(usd.pending, 10)
  assert.equal(usd.on_hold, 5)
  assert.equal(usd.paid, 15)
  assert.equal(usd.requested, 5)
  assert.equal(usd.available, 10) // 20 + 10 (approved net) − 5 − 15
  assert.equal(usd.lifetime, 45)
  assert.equal(b.find(x => x.currency === 'EUR')!.available, 40)
})

test('payout validation', () => {
  const ok = { amount: 60, available: 80, minPayout: 50, hasOpenRequest: false, approved: true, programEnabled: true, hasDetails: true }
  assert.equal(payoutProblem(ok), null)
  assert.equal(payoutProblem({ ...ok, amount: 40 }), 'below_minimum')
  assert.equal(payoutProblem({ ...ok, amount: 90 }), 'over_balance')
  assert.equal(payoutProblem({ ...ok, amount: 60.123 }), 'invalid_amount')
  assert.equal(payoutProblem({ ...ok, hasOpenRequest: true }), 'open_request')
  assert.equal(payoutProblem({ ...ok, hasDetails: false }), 'no_payout_details')
  assert.equal(payoutProblem({ ...ok, approved: false }), 'not_approved')
  assert.equal(payoutProblem({ ...ok, programEnabled: false }), 'program_off')
})

test('masking and input validation', () => {
  assert.equal(maskEmail('sara@example.com'), 's***@e***.com')
  assert.equal(maskEmail('bad'), '***')
  const ok = parseAffiliateInput({ channels: 'YouTube channel', payout_method: 'paypal', payout_details: 'me@pay.com', website: 'https://x.com' }, ['paypal'], false)
  assert.ok(ok.ok)
  assert.equal((parseAffiliateInput({ channels: 'x', payout_method: 'paypal', payout_details: 'not-an-email' }, ['paypal'], false) as { code: string }).code, 'invalid_payout_details')
  assert.equal((parseAffiliateInput({ channels: 'x', payout_method: 'wise' }, ['paypal'], false) as { code: string }).code, 'invalid_payout_method')
  assert.equal((parseAffiliateInput({ payout_method: 'paypal' }, ['paypal'], false) as { code: string }).code, 'channels_required')
  assert.equal((parseAffiliateInput({ website: 'javascript:alert(1)', channels: 'x', payout_method: 'paypal' }, ['paypal'], false) as { code: string }).code, 'invalid_website')
})
