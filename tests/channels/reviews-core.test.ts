import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  starToNumber, isNegative, clampThreshold, normalizeReview, mergePages, needMorePages, diffReviews, fillTemplate,
  computeStats, matchRequest, nameTokens, parseSettings, parseFilter, v4LocationPath, formatAddress, reviewsStateUser,
} from '../../lib/google-reviews/core'

test('star enum mapping', () => {
  assert.equal(starToNumber('FIVE'), 5)
  assert.equal(starToNumber('one'), 1)
  assert.equal(starToNumber('THREE'), 3)
  assert.equal(starToNumber('STAR_RATING_UNSPECIFIED'), null)
  assert.equal(starToNumber(undefined), null)
  assert.equal(starToNumber(4), 4)
  assert.equal(starToNumber(6), null)
})

test('negative threshold', () => {
  assert.equal(isNegative(3, 3), true)
  assert.equal(isNegative(4, 3), false)
  assert.equal(isNegative(2, 1), false)
  assert.equal(isNegative(1, 1), true)
  assert.equal(isNegative(null, 3), false)
  assert.equal(clampThreshold(9), 3)
  assert.equal(clampThreshold('2'), 2)
  assert.equal(isNegative(3, 0), true, 'invalid threshold falls back to 3')
})

test('normalize and merge pages (newest update wins, no id dropped)', () => {
  const a = { reviewId: 'r1', starRating: 'FOUR', comment: 'ok', createTime: '2026-11-01T10:00:00Z', updateTime: '2026-11-01T10:00:00Z', reviewer: { displayName: 'Sara K' } }
  const a2 = { ...a, starRating: 'TWO', updateTime: '2026-11-03T10:00:00Z' }
  const b = { name: 'accounts/1/locations/2/reviews/r2', starRating: 'FIVE', createTime: '2026-11-02T10:00:00Z', reviewReply: { comment: 'Thanks', updateTime: '2026-11-02T12:00:00Z' }, reviewer: { profilePhotoUrl: 'http://insecure/x.png', isAnonymous: true } }
  const rows = mergePages([[a2, b], [a, { comment: 'no id' }]])
  assert.equal(rows.length, 2)
  assert.equal(rows.find(r => r.review_id === 'r1')!.star, 2)
  const r2 = rows.find(r => r.review_id === 'r2')!
  assert.equal(r2.reply, 'Thanks')
  assert.equal(r2.reviewer_photo_url, null, 'only https photos')
  assert.equal(r2.is_anonymous, true)
  assert.equal(r2.review_updated_at, '2026-11-02T10:00:00.000Z', 'falls back to createTime')
  assert.equal(normalizeReview({ reviewId: '' }), null)
})

test('pagination stops at the last sync', () => {
  const page = [{ updateTime: '2026-11-05T00:00:00Z' }, { updateTime: '2026-11-02T00:00:00Z' }]
  assert.equal(needMorePages(page, null, 1, 10), true)
  assert.equal(needMorePages(page, '2026-11-01T00:00:00.000Z', 1, 10), true)
  assert.equal(needMorePages(page, '2026-11-03T00:00:00.000Z', 1, 10), false)
  assert.equal(needMorePages(page, null, 10, 10), false)
  assert.equal(needMorePages([], null, 1, 10), false)
})

test('diff new vs updated vs unchanged', () => {
  const known = [
    { review_id: 'a', review_updated_at: '2026-11-01T00:00:00.000Z', reply: null, star: 5 },
    { review_id: 'b', review_updated_at: '2026-11-01T00:00:00.000Z', reply: null, star: 4 },
    { review_id: 'c', review_updated_at: '2026-11-01T00:00:00.000Z', reply: null, star: 3 },
  ]
  const base = { comment: null, reviewer_name: null, reviewer_photo_url: null, is_anonymous: false, review_created_at: null, reply_updated_at: null }
  const incoming = [
    { ...base, review_id: 'a', review_updated_at: '2026-11-01T00:00:00.000Z', reply: null, star: 5 },
    { ...base, review_id: 'b', review_updated_at: '2026-11-01T00:00:00.000Z', reply: 'Thanks!', star: 4 },
    { ...base, review_id: 'c', review_updated_at: '2026-11-04T00:00:00.000Z', reply: null, star: 1 },
    { ...base, review_id: 'd', review_updated_at: '2026-11-04T00:00:00.000Z', reply: null, star: 2 },
  ]
  const d = diffReviews(known, incoming)
  assert.deepEqual(d.created.map(r => r.review_id), ['d'])
  assert.deepEqual(d.updated.map(r => r.review_id).sort(), ['b', 'c'])
  assert.equal(d.unchanged, 1)
})

test('template fill', () => {
  assert.equal(fillTemplate('Thank you {name}, see you at {business}!', { name: 'Sara Khalid', business: 'Café Nour' }), 'Thank you Sara, see you at Café Nour!')
  assert.equal(fillTemplate('Thank you {name}, we are sorry.', { name: null }), 'Thank you, we are sorry.')
  assert.equal(fillTemplate('شكراً {name}، نسعد بزيارتك', { name: 'محمد علي' }), 'شكراً محمد، نسعد بزيارتك')
  assert.equal(fillTemplate('شكراً {name}، نسعد بزيارتك', { name: '' }), 'شكراً، نسعد بزيارتك')
})

test('stats', () => {
  const now = new Date('2026-12-11T10:00:00Z')
  const s = computeStats([
    { star: 5, reply: 'x', review_created_at: '2026-12-02T00:00:00Z' },
    { star: 4, reply: null, review_created_at: '2026-11-20T00:00:00Z' },
    { star: 1, reply: null, review_created_at: '2026-12-05T00:00:00Z' },
    { star: null, reply: null, review_created_at: null },
  ], 3, now)
  assert.equal(s.total, 4)
  assert.equal(s.average, 3.3)
  assert.equal(s.byStar[5], 1)
  assert.equal(s.byStar[1], 1)
  assert.equal(s.replied, 1)
  assert.equal(s.responseRate, 25)
  assert.equal(s.unanswered, 3)
  assert.equal(s.newThisMonth, 2)
  assert.equal(s.negative, 1)
  assert.equal(computeStats([], 3, now).average, null)
})

test('review request attribution (best effort)', () => {
  const review = { reviewer_name: 'Sara Khalid', review_created_at: '2026-12-10T00:00:00Z' }
  const c = (id: string, name: string, sent: string, status = 'sent', contact = id) => ({ id, name, contact_id: contact, sent_at: sent, status })
  assert.equal(matchRequest(review, [c('1', 'Sara Khalid', '2026-12-08T00:00:00Z'), c('2', 'Omar', '2026-12-09T00:00:00Z')])?.id, '1')
  assert.equal(matchRequest(review, [c('1', 'Sara Ahmed', '2026-12-08T00:00:00Z')]), null, 'different last name')
  assert.equal(matchRequest(review, [c('1', 'Sara Khalid', '2026-10-01T00:00:00Z')]), null, 'older than 30 days')
  assert.equal(matchRequest(review, [c('1', 'Sara Khalid', '2026-12-11T00:00:00Z')]), null, 'sent after the review')
  assert.equal(matchRequest({ ...review, reviewer_name: 'Sara' }, [c('1', 'Sara', '2026-12-08T00:00:00Z'), c('2', 'Sara', '2026-12-09T00:00:00Z')]), null, 'ambiguous first names')
  assert.equal(matchRequest({ ...review, reviewer_name: 'Sara' }, [c('1', 'Sara', '2026-12-08T00:00:00Z', 'clicked'), c('2', 'Sara', '2026-12-09T00:00:00Z')])?.id, '1', 'clicked wins')
  assert.equal(matchRequest({ ...review, is_anonymous: true }, [c('1', 'Sara Khalid', '2026-12-08T00:00:00Z')]), null)
  assert.deepEqual(nameTokens('أحمد  محمّد'), ['احمد', 'محمد'])
})

test('settings, filters and paths', () => {
  assert.deepEqual(parseSettings({ negative_threshold: 2, auto_ticket: false }), { negative_threshold: 2, auto_ticket: false })
  assert.equal(parseSettings({ negative_threshold: 4 }), null)
  assert.equal(parseSettings({ alerts_enabled: 'yes' }), null)
  assert.equal(parseFilter('negative'), 'negative')
  assert.equal(parseFilter('x'), 'all')
  assert.equal(v4LocationPath('accounts/12', 'locations/34'), 'accounts/12/locations/34')
  assert.equal(v4LocationPath('accounts/12', '../x'), null)
  assert.equal(formatAddress({ addressLines: ['12 Main St'], locality: 'Cairo' }), '12 Main St, Cairo')
})

test('OAuth state payload', () => {
  const uid = '6f1c2d3e-4a5b-4c6d-8e7f-0123456789ab'
  assert.equal(reviewsStateUser({ k: 'gbp', uid }), uid)
  assert.equal(reviewsStateUser({ k: 'gcal', uid }), null, 'another flow\'s state')
  assert.equal(reviewsStateUser({ k: 'gbp', uid: '../x' }), null)
  assert.equal(reviewsStateUser(null), null)
})
