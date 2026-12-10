import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normQuality, qualityDropped, tierLimit, normTier, cloudSeverity, limitUsagePct, tierRank } from '../../lib/number-health/tiers'
import { webHealthScore } from '../../lib/number-health/web-score'
import { capForDay, capToday, schedule, validateWarmup, planDay } from '../../lib/number-health/warmup'

test('quality and tiers', () => {
  assert.equal(normQuality('green'), 'GREEN')
  assert.equal(normQuality('NA'), 'UNKNOWN')
  assert.equal(qualityDropped('GREEN', 'YELLOW'), true)
  assert.equal(qualityDropped('YELLOW', 'GREEN'), false)
  assert.equal(qualityDropped('UNKNOWN', 'RED'), false)
  assert.equal(tierLimit('TIER_1K'), 1000)
  assert.equal(tierLimit('TIER_250'), 250)
  assert.equal(tierLimit('TIER_UNLIMITED'), null)
  assert.equal(normTier('10K'), 'TIER_10K')
  assert.equal(normTier('garbage'), null)
  assert.ok(tierRank('TIER_10K') > tierRank('TIER_1K'))
  assert.equal(limitUsagePct(200, 'TIER_250'), 80)
  assert.equal(limitUsagePct(5, 'TIER_UNLIMITED'), null)
})

test('cloud severity', () => {
  assert.equal(cloudSeverity({ quality: 'GREEN', status: 'CONNECTED' }), 'ok')
  assert.equal(cloudSeverity({ quality: 'YELLOW', status: 'CONNECTED' }), 'warning')
  assert.equal(cloudSeverity({ quality: 'GREEN', status: 'CONNECTED', usagePct: 85 }), 'warning')
  assert.equal(cloudSeverity({ quality: 'RED' }), 'critical')
  assert.equal(cloudSeverity({ quality: 'GREEN', status: 'RESTRICTED' }), 'critical')
  assert.equal(cloudSeverity({ quality: 'GREEN', flagged: true }), 'critical')
})

test('wa web score', () => {
  const healthy = webHealthScore({ sent: 500, failed: 2, recipients: 400, repliers: 120, blocks: 0, peakDay: 100, ageDays: 200 })
  assert.equal(healthy.severity, 'ok')
  assert.ok(healthy.score >= 95)
  const bad = webHealthScore({ sent: 1000, failed: 150, recipients: 900, repliers: 20, blocks: 15, peakDay: 900, ageDays: 5 })
  assert.equal(bad.severity, 'critical')
  assert.deepEqual([...bad.reasons].sort(), ['blocks', 'burst', 'failures', 'low_replies', 'new_number'])
  assert.equal(webHealthScore({ sent: 0, failed: 0, recipients: 0, repliers: 0, blocks: 0, peakDay: 0, ageDays: null }).severity, 'info')
})

test('warm-up schedule', () => {
  const p = { days: 10, start_cap: 50, target_cap: 1000, curve: 'exponential' as const }
  const s = schedule(p)
  assert.equal(s.length, 10)
  assert.equal(s[0], 50)
  assert.equal(s[9], 1000)
  for (let i = 1; i < s.length; i++) assert.ok(s[i] >= s[i - 1], 'non-decreasing')
  assert.equal(capForDay({ ...p, curve: 'linear' }, 5), 470)
  assert.equal(planDay('2026-12-01', '2026-12-01'), 1)
  assert.equal(planDay('2026-12-01', '2026-12-10'), 10)
  const plan = { ...p, start_date: '2026-12-01', status: 'active' as const }
  assert.deepEqual(capToday(plan, '2026-11-30'), { cap: 50, day: 0 })
  assert.deepEqual(capToday(plan, '2026-12-03'), { cap: s[2], day: 3 })
  assert.equal(capToday(plan, '2026-12-11').cap, null)
  assert.equal(capToday({ ...plan, status: 'skipped' }, '2026-12-03').cap, null)
  assert.equal(validateWarmup({ days: 2, start_cap: 1, target_cap: 2 }), 'days')
  assert.equal(validateWarmup({ days: 14, start_cap: 100, target_cap: 50 }), 'target_cap')
  assert.equal(validateWarmup({ days: 14, start_cap: 50, target_cap: 1000, curve: 'linear', start_date: '2026-12-01' }), null)
})
