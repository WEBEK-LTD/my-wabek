// Opening hours past midnight, free times of the phone bot and the video queue.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { computeSlots, hoursComplete, localTimeIn, rangesOn, sanitizeWorkingHours, withinWorkingHours } from '../../lib/appointments/core'
import { isOpen } from '../../lib/voice-video/voice/rules'
import { parseNumberInput } from '../../lib/voice-video/voice/number-input'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'

const TZ = 'Asia/Riyadh' // UTC+3, no summer time
const at = (local: string) => Date.parse(`${local.replace(' ', 'T')}:00+03:00`)
const night = { start: '18:00', end: '02:00' }

test('a range may end after midnight', () => {
  const thu = { thu: [night] } // 24 December 2026 is a Thursday
  assert.deepEqual(sanitizeWorkingHours(thu), thu)
  for (const [when, open] of [['2026-12-24 17:59', false], ['2026-12-24 18:00', true], ['2026-12-24 23:59', true], ['2026-12-25 01:30', true], ['2026-12-25 02:00', false], ['2026-12-24 01:00', false]] as const) assert.equal(isOpen(thu, TZ, at(when)), open, when)
  assert.equal(withinWorkingHours(at('2026-12-24 23:45'), 30, thu, TZ), true, 'an appointment across midnight')
  assert.equal(withinWorkingHours(at('2026-12-25 01:45'), 30, thu, TZ), false)
  // Back to back: the night of Thursday and Friday from midnight.
  assert.deepEqual(rangesOn({ thu: [{ start: '18:00', end: '24:00' }], fri: [{ start: '00:00', end: '03:00' }] }, '2026-12-25'), [{ from: 0, to: 180 }])
  assert.deepEqual(sanitizeWorkingHours({ mon: [night, { start: '20:00', end: '22:00' }] }), { mon: [night] })
  assert.deepEqual(sanitizeWorkingHours({ mon: [{ start: '18:00', end: '00:00' }] }), { mon: [{ start: '18:00', end: '00:00' }] })
})

test('free slots of an overnight range belong to the day they start on', () => {
  const slots = (dateKey: string) => computeSlots({ dateKey, tz: TZ, workingHours: { thu: [night] }, durationMin: 60, intervalMin: 60, busy: [], now: 0 }).map(s => localTimeIn(s, TZ))
  assert.deepEqual(slots('2026-12-24'), ['18', '19', '20', '21', '22', '23'].map(h => `2026-12-24 ${h}:00`))
  assert.deepEqual(slots('2026-12-25'), ['2026-12-25 00:00', '2026-12-25 01:00'])
})

test('phone number hours: always open and never open are two things, half a range is refused', () => {
  const parse = (business_hours: unknown) => parseNumberInput({ business_hours }, { partial: true })
  const kept = (h: unknown) => { const r = parse(h); return r.ok ? r.values.business_hours : r.field }
  assert.deepEqual(kept({}), {})
  assert.deepEqual(kept({ sun: [], mon: [] }), { mon: [] })
  assert.deepEqual(kept({ sun: [night], mon: [] }), { sun: [night] })
  assert.equal(kept({ sun: [{ start: '09:00', end: '09:00' }] }), 'business_hours')
  assert.equal(kept({ sun: [{ start: '', end: '17:00' }] }), 'business_hours')
  assert.equal(hoursComplete({ sun: [night] }), true)
  assert.equal(isOpen({}, TZ, at('2026-12-24 10:00')), true)
  assert.equal(isOpen({ mon: [] }, TZ, at('2026-12-24 10:00')), false)
})

test('phone bot: the times closest to the one asked for, and a word that there are more', async () => {
  const { freeTimes } = await import('../../lib/voice-video/voice/tools')
  const slots = Array.from({ length: 18 }, (_, i) => ({ start: new Date(at('2026-12-24 09:00') + i * 1800_000).toISOString() }))
  const get = (around: string) => freeTimes(slots, TZ, around, s => localTimeIn(Date.parse(s), TZ).slice(11))
  assert.ok(get('16:00').times.some(x => x.spoken === '16:00'))
  assert.equal(get('16:00').times.length, 8)
  assert.deepEqual([get('').times[0].spoken, get('').times[7].spoken, get('').more_times, get('').last_free], ['09:00', '17:30', true, '17:30'])
  assert.equal(freeTimes(slots.slice(0, 3), TZ, '16:00', s => s).more_times, undefined)
})

// ── Video queue ─────────────────────────────────────────────────────────────

const tables: Record<string, Row[]> = {}
let db: FakeDb
before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
})
after(() => db.close())

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
test('a paused campaign holds no place, accounts take turns, a crash moves the video back', async () => {
  const video = (n: number, user: number, campaign: number | null, over: Row = {}): Row => ({
    id: uid(1000 + n), user_id: uid(user), campaign_id: campaign && uid(campaign), template_id: null, status: 'queued', send_requested: false, attempts: 0, next_poll_at: null,
    created_at: new Date(Date.now() - 3600_000 + n * 1000).toISOString(), updated_at: new Date().toISOString(), usage_month: null, vars: {}, ...over,
  })
  Object.assign(tables, {
    voice_calls: [], vv_usage: [], voice_video_settings: [], ai_video_templates: [], users: [],
    ai_video_campaigns: [{ id: uid(1), user_id: uid(91), status: 'paused', created_at: 'a' }, { id: uid(2), user_id: uid(92), status: 'generating', created_at: 'b' }, { id: uid(3), user_id: uid(93), status: 'generating', created_at: 'c' }],
    ai_videos: [
      ...Array.from({ length: 30 }, (_, i) => video(i, 91, 1)),        // paused
      ...Array.from({ length: 40 }, (_, i) => video(100 + i, 92, 2)),  // one big campaign
      video(200, 94, null, { template_id: uid(7) }),                  // a single test video, last in line
    ],
  })
  // Its template cannot be read: submitting throws.
  const { runVoiceVideoJobs } = await import('../../lib/voice-video/cron')
  const { supabaseAdmin } = await import('../../lib/supabase')
  const real = supabaseAdmin()
  const from = real.from.bind(real)
  const broken = Object.assign(Object.create(real), { from: (t: string) => { if (t === 'ai_video_templates') throw new Error('storage down'); return from(t) } })
  const out = await runVoiceVideoJobs(broken)
  assert.equal(out.error, undefined)
  const by = (s: string, user: number) => tables.ai_videos.filter(v => v.status === s && v.user_id === uid(user)).length
  assert.equal(by('queued', 91), 30, 'paused videos stay')
  assert.equal(by('failed', 92), 9, 'nine places for the big campaign (no template: failed)')
  const single = tables.ai_videos.find(v => v.user_id === uid(94))!
  assert.deepEqual([single.status, single.attempts, single.error], ['queued', 1, 'storage down'])
  assert.ok(Date.parse(String(single.next_poll_at)) > Date.now())
  assert.deepEqual(tables.ai_video_campaigns.map(c => c.status), ['paused', 'generating', 'completed'])
})
