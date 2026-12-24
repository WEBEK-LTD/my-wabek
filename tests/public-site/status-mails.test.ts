// Status page: every confirmed subscriber gets one mail, also when a run stops, the
// mail server is down or a newer change replaces the mailing; the stop link; "since".
import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb } from '../governance/fake-postgrest'

const id = (n: number) => `aaaaaaaa-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const INC = id(90)
let db: FakeDb
let M: typeof import('../../lib/status-notify')
const box: { to: string; subject: string; text: string; headers?: Record<string, string> }[] = []
let answer: (to: string) => 'sent' | 'refused' | 'down' = () => 'sent'
let onSend: (() => void | Promise<void>) | null = null

const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: id(i), type: 'email', value: `p${i}@x.test`, confirmed_at: '2026-01-01T00:00:00Z', language: i % 2 ? 'ar' : 'fr' }))

before(async () => {
  db = await startFakeDb({ status_subscribers: [], status_incidents: [], system_settings: [], users: [], notifications: [], email_templates: [] }, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'x'.repeat(40)
  Object.defineProperty(await import('../../lib/email'), 'openMailer', {
    value: async () => ({ send: async (m: typeof box[number]) => { await onSend?.(); const r = answer(m.to); if (r === 'sent') box.push(m); return r }, close: () => {} }),
  })
  M = await import('../../lib/status-notify')
})
after(() => db.close())
beforeEach(() => {
  box.length = 0; answer = () => 'sent'; onSend = null
  db.tables.status_subscribers = [...people(12), { id: id(50), type: 'email', value: 'unconfirmed@x.test', confirmed_at: null, language: 'en' }]
  db.tables.status_incidents = [{ id: INC, title: 'Slow sending', status: 'investigating', duration: null, incident_date: '2026-12-20' }]
})
const inc = () => db.tables.status_incidents[0]

test('everybody confirmed gets exactly one mail in their language, with a stop link', async () => {
  assert.deepEqual(await M.queueStatusMail(INC, 'created'), { total: 12 })
  const r = await M.runStatusMails({ budgetMs: 10_000 })
  assert.deepEqual(r, { sent: 12, failed: 0, more: false })
  assert.equal(new Set(box.map(m => m.to)).size, 12)
  assert.ok(inc().notify_finished_at)
  assert.equal(inc().notify_sent, 12)
  const subjects = new Set(box.map(m => m.subject))
  assert.equal(subjects.size, 2, 'one subject per language')
  const token = /unsubscribe=([^>\s]+)/.exec(box[0].headers!['List-Unsubscribe'])![1]
  assert.ok(box[0].text.includes(token) && !box[0].text.includes('link.invalid'))
  assert.equal(M.readStatusStopToken(token), db.tables.status_subscribers.find(s => s.value === box[0].to)!.id)
  assert.deepEqual(await M.runStatusMails({ budgetMs: 10_000 }), { sent: 0, failed: 0, more: false })
})

test('a run without time left stops, the next one goes on where it was', async () => {
  await M.queueStatusMail(INC, 'created')
  const first = await M.runStatusMails({ budgetMs: -1 })
  assert.deepEqual(first, { sent: 0, failed: 0, more: true })
  await M.runStatusMails({ budgetMs: 10_000 })
  assert.equal(box.length, 12)
})

test('mail server down: the same people again later, given up after six hours', async () => {
  await M.queueStatusMail(INC, 'created')
  answer = () => 'down'
  assert.deepEqual(await M.runStatusMails({ budgetMs: 10_000 }), { sent: 0, failed: 0, more: false })
  assert.equal(inc().notify_after, null)
  answer = () => 'sent'
  await M.runStatusMails({ budgetMs: 10_000 })
  assert.equal(box.length, 12)
  box.length = 0; answer = () => 'down'
  await M.queueStatusMail(INC, 'updated')
  const late = await M.runStatusMails({ budgetMs: 10_000, now: Date.now() + 7 * 3600_000 })
  assert.deepEqual([late.failed, !!inc().notify_finished_at], [12, true])
})

test('one refused address does not stop the others', async () => {
  await M.queueStatusMail(INC, 'created')
  answer = to => (to === 'p3@x.test' ? 'refused' : 'sent')
  assert.deepEqual(await M.runStatusMails({ budgetMs: 10_000 }), { sent: 11, failed: 1, more: false })
})

test('a newer change replaces the mailing under way', async () => {
  await M.queueStatusMail(INC, 'created')
  let once = false
  onSend = async () => { if (!once) { once = true; await M.queueStatusMail(INC, 'updated') } }
  await M.runStatusMails({ budgetMs: 10_000 })
  assert.ok(box.length <= 5, 'the old one stops after its group')
  box.length = 0
  inc().notify_lease = null
  await M.runStatusMails({ budgetMs: 10_000 })
  assert.equal(box.length, 12)
})

test('a changed or foreign stop token is refused', () => {
  const t = M.statusStopToken(id(1))!
  assert.equal(M.readStatusStopToken(t), id(1))
  assert.equal(M.readStatusStopToken(t.replace(id(1), id(2))), null)
  for (const bad of ['', 'x', `${id(1)}.`, null, ['a']]) assert.equal(M.readStatusStopToken(bad), null)
})

test('a service that is not fine keeps its start time; reminder after a day, then weekly', async () => {
  const { nextServiceStatus, readServiceStatus } = await import('../../lib/service-status')
  const { serviceReminderDue, remindServiceStatus } = await import('../../lib/service-status-reminder')
  const old = readServiceStatus({ value: JSON.stringify({ api: 'degraded', web: 'operational' }), updated_at: '2026-06-17T00:00:00Z' })
  assert.deepEqual(old.since, { api: '2026-06-17T00:00:00Z' })
  const next = nextServiceStatus(old, { api: 'degraded', web: 'outage' }, '2026-12-23T00:00:00Z')
  assert.deepEqual(next.since, { api: '2026-06-17T00:00:00Z', web: '2026-12-23T00:00:00Z' })
  assert.deepEqual(readServiceStatus({ value: next }).services, { api: 'degraded', web: 'outage' })

  const now = Date.parse('2026-12-23T00:00:00Z'), DAY = 86400_000
  const ago = (d: number) => new Date(now - d * DAY).toISOString()
  assert.equal(serviceReminderDue([ago(0.5)], NaN, now), null)
  assert.deepEqual(serviceReminderDue([ago(3)], NaN, now), { n: 1, days: 3 })
  assert.equal(serviceReminderDue([ago(3)], now - DAY, now), null, 'told yesterday')
  assert.ok(serviceReminderDue([ago(20)], now - 8 * DAY, now), 'again after a week')

  db.tables.users = [{ id: id(70), role: 'admin', is_active: true }]
  db.tables.system_settings = [{ key: 'service_status', value: JSON.stringify({ api: 'degraded', since: { api: ago(3) } }), updated_at: ago(3) }]
  assert.equal(await remindServiceStatus(now), 1)
  assert.equal(await remindServiceStatus(now + 3600_000), 0)
  assert.equal(db.tables.notifications.filter(n => n.code === 'service_status_old').length, 1)
})
