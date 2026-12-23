import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregate, badgesFor, leaderKey, phaseOf, prizeWinners, doubleTeamName, sanitizePrizes, sanitizeTeams, standings } from '@/lib/field-team/core/challenges'
import { endDay, notificationText } from '@/lib/notification-text'

const members = ['a', 'b', 'c', 'd']

test('count metric: ties share a rank, members without data score 0', () => {
  const rows = standings('deals_won', [{ member: 'a', value: 100 }, { member: 'b', value: 5 }, { member: 'a', value: 1 }, { member: 'b', value: 9 }, { member: 'c', value: 1 }], { members, mode: 'individual' })
  assert.deepEqual(rows.map(r => [r.key, r.score, r.rank]), [['a', 2, 1], ['b', 2, 1], ['c', 1, 3], ['d', 0, 4]])
  assert.equal(leaderKey(rows), 'a,b')
})

test('revenue sums values; unknown members are ignored', () => {
  const s = aggregate('revenue', [{ member: 'a', value: 10.5 }, { member: 'a', value: 4.25 }, { member: 'x', value: 99 }], ['a'])
  assert.deepEqual(s.get('a'), { score: 14.75, n: 2, sum: 14.75 })
})

test('response time: lower wins, too few replies are not ranked', () => {
  const samples = [
    ...Array.from({ length: 5 }, () => ({ member: 'a', value: 10 })),
    ...Array.from({ length: 6 }, () => ({ member: 'b', value: 4 })),
    { member: 'c', value: 1 },
  ]
  const rows = standings('response_time', samples, { members, mode: 'individual', target: 5 })
  assert.deepEqual(rows.map(r => [r.key, r.rank]), [['b', 1], ['a', 2], ['c', null], ['d', null]])
  assert.equal(rows[0].target_hit, true)
  assert.equal(rows[1].target_hit, false)
  assert.equal(rows[1].progress, 0.5)
})

test('team mode merges samples; averages are over all samples', () => {
  const samples = [{ member: 'a', value: 5 }, { member: 'a', value: 5 }, { member: 'b', value: 2 }, { member: 'c', value: 4 }, { member: 'c', value: 4 }, { member: 'd', value: 4 }]
  const rows = standings('csat', samples, { members, mode: 'team', teams: [{ name: 'North', members: ['a', 'b'] }, { name: 'South', members: ['c', 'd'] }] })
  assert.equal(rows[0].team, 'North')
  assert.equal(rows[0].score, 4)
  assert.equal(rows[1].score, 4)
  assert.equal(rows[1].rank, 1) // tie
})

test('prizes and badges', () => {
  const rows = standings('visits', [{ member: 'a', value: 1 }, { member: 'a', value: 1 }, { member: 'b', value: 1 }, { member: 'c', value: 1 }], { members, mode: 'individual', target: 2 })
  const won = prizeWinners(rows, [{ rank: 1, text: 'Dinner' }, { rank: 2, text: 'Voucher' }])
  assert.deepEqual(won.map(w => [w.row.key, w.prize.text]), [['a', 'Dinner'], ['b', 'Voucher'], ['c', 'Voucher']])
  const badges = badgesFor(rows, 'individual')
  assert.deepEqual(badges, [
    { member: 'a', badge: 'champion' }, { member: 'a', badge: 'target_hit' },
    { member: 'b', badge: 'podium' }, { member: 'c', badge: 'podium' },
  ])
  // Nobody scored: no prizes, no badges, no leader.
  const empty = standings('visits', [], { members, mode: 'individual' })
  assert.deepEqual(prizeWinners(empty, [{ rank: 1, text: 'x' }]), [])
  assert.deepEqual(badgesFor(empty, 'individual'), [])
  assert.equal(leaderKey(empty), null)
})

test('several data points in one sample count as many', () => {
  const s = aggregate('response_time', [{ member: 'a', value: 30, n: 6 }, { member: 'a', value: 10, n: 4 }], ['a']).get('a')
  assert.deepEqual(s, { score: 4, n: 10, sum: 40 })
  const [team] = standings('response_time', [{ member: 'a', value: 30, n: 6 }], { members: ['a'], mode: 'team', teams: [{ name: 'T', members: ['a'] }] })
  assert.deepEqual([team.score, team.samples], [5, 6])
})

test('the last day of a challenge is the day before when it ends at midnight', () => {
  assert.equal(endDay('2027-02-01T00:00:00Z', 'en', 'UTC'), '31 January 2027')
  assert.equal(endDay('2027-01-31T21:30:00Z', 'en', 'Africa/Cairo'), '31 January 2027')
  assert.match(notificationText({ code: 'field_challenge_started', params: { name: 'X', ends_at: '2027-01-15T12:00:00Z' } }, 'fr').body, /15 janvier 2027/)
})

test('phases, teams and prizes sanitising', () => {
  const now = new Date('2026-06-15T00:00:00Z')
  assert.equal(phaseOf({ starts_at: '2026-06-16T00:00:00Z', ends_at: '2026-06-20T00:00:00Z', status: 'active' }, now), 'upcoming')
  assert.equal(phaseOf({ starts_at: '2026-06-01T00:00:00Z', ends_at: '2026-06-20T00:00:00Z', status: 'active' }, now), 'live')
  assert.equal(phaseOf({ starts_at: '2026-06-01T00:00:00Z', ends_at: '2026-06-10T00:00:00Z', status: 'active' }, now), 'ended')
  const teams = sanitizeTeams([{ name: 'A', members: ['a', 'b', 'zz'] }, { name: 'a', members: ['c'] }, { name: 'B', members: ['b', 'c'] }], new Set(members))
  assert.deepEqual(teams, [{ name: 'A', members: ['a', 'b'] }, { name: 'B', members: ['c'] }])
  assert.deepEqual(sanitizePrizes([{ rank: 2, text: ' B ' }, { rank: 1, text: 'A' }, { rank: 1, text: 'dup' }, { rank: 0, text: 'x' }]), [{ rank: 1, text: 'A' }, { rank: 2, text: 'B' }])
  assert.equal(doubleTeamName([{ name: 'North' }, { name: ' north ' }]), 'north')
  assert.equal(doubleTeamName([{ name: 'North' }, { name: 'South' }, { name: '' }, { name: '' }]), null)
})
