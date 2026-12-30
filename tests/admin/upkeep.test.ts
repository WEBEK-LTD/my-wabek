// Clean-up of old rows, the notes of background jobs, phone numbers in log lines.
// Run: node scripts/run-ts-tests.mjs tests/admin/upkeep.test.ts
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb, type Row } from '../governance/fake-postgrest'
import { logId, maskPhone } from '../../lib/governance/privacy-logic'

const tables: Record<string, Row[]> = {}
const down = new Set<string>()
const left: Record<string, number> = {}
const asked: string[] = []
let db: FakeDb
const real = globalThis.fetch
globalThis.fetch = (async (url: string, init?: RequestInit) => String(init?.body || '').includes('"otp_codes"')
  ? new Response(JSON.stringify({ code: '55P03', message: 'locked' }), { status: 500, headers: { 'content-type': 'application/json' } })
  : real(url, init)) as typeof fetch
before(async () => {
  db = await startFakeDb(tables, { down, rpc: {
    purge_aged_rows: ({ p_what, p_limit }: Row) => {
      asked.push(String(p_what))
      const n = Math.min(left[String(p_what)] || 0, Number(p_limit)); left[String(p_what)] = (left[String(p_what)] || 0) - n; return n
    },
  } } as never)
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'; process.env.JWT_SECRET = 'upkeep-secret-0123456789abcdef'
})
after(() => db.close())
beforeEach(() => {
  down.clear(); asked.length = 0
  Object.assign(tables, { system_settings: [], notifications: [], users: [{ id: 'a1', role: 'admin', is_active: true }, { id: 'u1', role: 'user', is_active: true }] })
})

test('clean-up: groups until nothing is left, one error stops only its own kind, the time limit holds', async () => {
  const { purgeAgedRows } = await import('../../lib/db-upkeep')
  Object.assign(left, { notifications: 1200, wix_sent: 3 })
  const r = await purgeAgedRows()
  assert.deepEqual([r.notifications, r.wix_sent, r.otp_codes, r.otp_pending], [1200, 3, 'error after 0', undefined])
  assert.equal(asked.filter(k => k === 'notifications').length, 3)
  left.notifications = 5000
  let t = 0
  const cut = await purgeAgedRows(3, () => t++)
  assert.ok(Number(cut.notifications) > 0 && left.notifications > 0)
})

test('jobs: a good run is noted, a failed one is not, admins hear once a day', async () => {
  const { watched, reportStalledJobs } = await import('../../lib/job-watch')
  const note = () => tables.system_settings.find(r => r.key === 'job_ok_crm-jobs')?.value as { at: string } | undefined
  assert.deepEqual(await reportStalledJobs(), [], 'a job that never ran here is not judged')
  await assert.rejects(watched('crm-jobs', async () => { throw new Error('x') }))
  await watched('crm-jobs', async () => ({ error: 'x' }), r => !('error' in r))
  assert.equal(note(), undefined)
  assert.equal(await watched('crm-jobs', async () => 7), 7)
  const at = Date.parse(note()!.at)
  assert.deepEqual(await reportStalledJobs(at + 10 * 60_000), [])
  assert.deepEqual(await reportStalledJobs(at + 25 * 60_000), ['crm-jobs'])
  assert.deepEqual(await reportStalledJobs(at + 85 * 60_000), [])
  assert.deepEqual(tables.notifications.map(n => [n.user_id, n.code]), [['a1', 'job_stalled']])
  assert.deepEqual(await reportStalledJobs(at + 26 * 3600_000), ['crm-jobs'])
})

test('backups: silent until the server wrote a note, then one missed backup is told once a day', async () => {
  const { reportStalledJobs } = await import('../../lib/job-watch')
  const at = Date.parse('2026-12-30T01:23:00Z'), H = 3600_000, note = (key: string) => ({ key, value: { at: new Date(at).toISOString() } })
  tables.system_settings.push(note('job_ok_db-backup'))
  assert.deepEqual(await reportStalledJobs(at + 12 * H), [], 'the next run in 6 hours may be late')
  assert.deepEqual(await reportStalledJobs(at + 14 * H), ['db-backup'])
  assert.deepEqual(await reportStalledJobs(at + 15 * H), [])
  tables.system_settings.push(note('job_ok_db-backup-offsite'))
  assert.deepEqual(await reportStalledJobs(at + 29 * H), [])
  assert.deepEqual(await reportStalledJobs(at + 31 * H), ['db-backup-offsite'])
  assert.deepEqual(tables.notifications.map(n => [n.user_id, n.code, (n.params as { hours: number }).hours]), [['a1', 'backup_stalled', 14], ['a1', 'backup_offsite_stalled', 31]])
})

test('log lines: neither the phone nor the message id gives the number away', () => {
  assert.ok(!maskPhone('201001234567').includes('1234'))
  const id = 'wamid.HBgMMjAxMDAxMjM0NTY3FQIAERgSQTk4NzY1NDMyMTBBQkNERUYA'
  assert.equal(logId(id), `…${id.slice(-12)}`)
  assert.equal(logId(null), 'none')
})
