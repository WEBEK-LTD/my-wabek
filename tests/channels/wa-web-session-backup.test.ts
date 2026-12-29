// The QR server's copy of a login in the database (wabek-baileys/session-backup.js).
// A copy is megabytes: written after every message it kept the database busy
// until it stopped answering.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBackupSchedule } from '../../wabek-baileys/session-backup'

const MIN = 60_000

/** A clock that is moved by hand; `copies` holds the minute of every copy. */
function setup(persistent: boolean, saves: () => boolean = () => true) {
  let time = 0
  let timers: { at: number; run: () => void }[] = []
  const copies: string[] = []
  const schedule = createBackupSchedule({
    persistent, now: () => time,
    copy: async (id: string) => { copies.push(`${id}@${Math.round(time / MIN)}`); return saves() },
    setTimer: ((run: () => void, ms: number) => { const t = { at: time + ms, run }; timers.push(t); return t }) as any,
    clearTimer: ((t: any) => { timers = timers.filter(x => x !== t) }) as any,
  })
  const pass = async (ms: number) => {
    const end = time + ms
    for (;;) {
      const next = timers.filter(t => t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      timers = timers.filter(t => t !== next)
      time = next.at
      next.run()
      await new Promise(r => setImmediate(r))
    }
    time = end
  }
  /** A message every ten seconds. */
  const busy = async (minutes: number, id = 'a') => { for (let i = 0; i < minutes * 6; i++) { schedule.changed(id); await pass(10_000) } }
  return { schedule, copies, pass, busy }
}

test('lasting disk: a busy number is copied once every half hour', async () => {
  const s = setup(true)
  await s.busy(95)
  assert.deepEqual(s.copies, ['a@0', 'a@30', 'a@60', 'a@90'])
})

test('lasting disk: the last change is still copied when the number goes quiet', async () => {
  const s = setup(true)
  await s.busy(5)
  await s.pass(60 * MIN)
  assert.deepEqual(s.copies, ['a@0', 'a@30'])
})

test('lasting disk: a number that was just linked is copied at once', async () => {
  const s = setup(true)
  await s.busy(3)
  s.schedule.changed('a', { delayMs: 500, linked: true })
  await s.pass(MIN)
  assert.deepEqual(s.copies, ['a@0', 'a@3'])
})

test('lasting disk: numbers do not wait for each other, and a forgotten one starts anew', async () => {
  const s = setup(true)
  await s.busy(1, 'a')
  await s.busy(1, 'b')
  s.schedule.changed('a')
  s.schedule.forget('a')
  await s.pass(60 * MIN)
  assert.deepEqual(s.copies, ['a@0', 'b@1', 'b@31'])
  s.schedule.changed('a')
  await s.pass(MIN)
  assert.equal(s.copies.at(-1), 'a@62')
})

test('lasting disk: a database that does not answer is asked again after five minutes, not with every message', async () => {
  let up = false
  const s = setup(true, () => up)
  await s.busy(11)
  assert.deepEqual(s.copies, ['a@0', 'a@5', 'a@10'])
  up = true
  await s.busy(20)
  assert.deepEqual(s.copies.slice(3), ['a@15'])
})

test('no lasting disk: every change is copied, a burst once', async () => {
  const s = setup(false)
  s.schedule.changed('a'); s.schedule.changed('a'); s.schedule.changed('a')
  await s.pass(3000)
  assert.equal(s.copies.length, 1)
  await s.busy(1)
  assert.equal(s.copies.length, 7)
})
