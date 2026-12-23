// Long CSV downloads in parts, the from / to days of the logs, backups that were
// cut off, and what members and agencies may open.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { startFakeDb, type FakeDb, type Row } from './fake-postgrest'
import { PERM_GROUPS, PRESET_MAPS, agencyPermissions, canOpenPath, effectivePermissions, presetOf } from '../../lib/team-permissions'

let db: FakeDb
const owner = randomUUID(), agency = randomUUID(), link = randomUUID()
const tables: Record<string, Row[]> = {
  users: [{ id: owner, email: 'o@example.com', timezone: 'Africa/Cairo' }, { id: agency, email: 'a@example.com', plan_id: 'biz' }],
  plans: [{ id: 'biz', name: 'Business', allow_agency_mode: true, max_linked_workspaces: 1 }],
  audit_events: Array.from({ length: 2500 }, (_, i) => ({
    id: randomUUID(), user_id: owner, action: 'update', entity_type: 'deal', summary: `n${i}`, created_at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
  })),
  workspace_links: [{ id: link, agency_id: agency, client_id: null, invite_email: 'late@example.com', status: 'pending', role: 'admin', created_at: '2026-01-01T00:00:00Z', expires_at: '2026-01-15T00:00:00Z' }],
  governance_settings: [], system_settings: [], white_label_settings: [],
}
before(async () => {
  db = await startFakeDb(tables, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-test'
  process.env.JWT_SECRET = 'exports-test-secret-0123456789abcdef'
})
after(async () => { await db.close() })

async function part(query: Row) {
  const { sendCsvPart } = await import('../../lib/governance/csv-export')
  const { auditQuery } = await import('../../lib/governance/audit-query')
  const head: Record<string, string> = {}
  let text = ''
  const res: any = { setHeader: (k: string, v: string) => { head[k.toLowerCase()] = v; return res }, status: () => res, send: (t: string) => { text = t; return res } }
  await sendCsvPart({ query } as never, res, ['created_at', 'summary'], 'audit', select => auditQuery(owner, {}, select))
  return { head, text }
}

test('an export holds every row once, newest first, with one header line', async () => {
  const { head, text } = await part({})
  const lines = text.trim().split(/\r?\n/)
  assert.deepEqual([head['x-export-rows'], head['x-export-next'], lines.length], ['2500', undefined, 2501])
  assert.match(lines[0], /created_at/); assert.match(lines[1], /n2499/); assert.match(lines[2500], /n0$/)
})

test('a later part goes on after the cursor without header or BOM', async () => {
  const from = tables.audit_events[1000]
  const { head, text } = await part({ cursor: `${from.created_at}|${from.id}`, done: '1499' })
  const lines = text.trim().split(/\r?\n/)
  assert.deepEqual([head['x-export-rows'], lines.length], ['1000', 1000])
  assert.match(lines[0], /n999/); assert.ok(!text.startsWith('\ufeff'))
})

test('the limit of rows is said, not hidden', async () => {
  const from = tables.audit_events[2400]
  const { head } = await part({ cursor: `${from.created_at}|${from.id}`, done: '99000' })
  assert.deepEqual([head['x-export-rows'], head['x-export-truncated'], head['x-export-next']], ['1000', '1', undefined])
})

test('from and to are days of the account’s time zone', async () => {
  const { auditFilter } = await import('../../lib/governance/audit-query')
  const f = await auditFilter(owner, { from: '2026-01-10', to: '2026-01-10' })
  assert.deepEqual([f.since, f.before], ['2026-01-09T22:00:00.000Z', '2026-01-10T22:00:00.000Z'])
})

test('a backup still running after ten minutes counts as failed', async () => {
  const { settledBackup } = await import('../../lib/governance/backup')
  const b = (min: number, status = 'running') => settledBackup({ status, created_at: new Date(Date.now() - min * 60_000).toISOString() }).status
  assert.deepEqual([b(2), b(11), b(11, 'ready')], ['running', 'failed', 'ready'])
})

test('an expired client invitation takes no place', async () => {
  const { workspaceState } = await import('../../lib/governance/workspaces')
  const s = await workspaceState(agency, agency)
  assert.deepEqual([s.clients.length, s.clients[0].expired, s.used_workspaces, s.max_workspaces], [1, true, 0, 1])
})

test('a section added after a member was saved follows the template, except private ones', () => {
  const areas: Row = { ...PRESET_MAPS.support }
  delete areas.support; delete areas.commerce; delete areas.appointments
  const now = effectivePermissions('agent', { preset: 'support', areas })
  assert.deepEqual([now.appointments, now.commerce, now.inbox], ['edit', 'none', 'edit'])
  assert.equal(effectivePermissions('agent', { preset: 'custom', areas }).appointments, 'none')
})

test('levels that differ from the template are called custom', () => {
  assert.equal(presetOf('agent', { preset: 'support', areas: PRESET_MAPS.support }), 'support')
  assert.equal(presetOf('agent', { preset: 'support', areas: { ...PRESET_MAPS.support, crm: 'none' } }), 'custom')
})

test('an agency with day-to-day work may edit deals and tickets, a viewer nothing', () => {
  const work = agencyPermissions('agent', null)
  assert.deepEqual([work.crm, work.support, work.inbox, work.integrations], ['edit', 'edit', 'edit', 'none'])
  assert.ok(PERM_GROUPS.every(g => agencyPermissions('viewer', null)[g] !== 'edit'))
})

test('security, backups and record access open for team admins only', () => {
  const all = PRESET_MAPS.admin
  for (const path of ['/dashboard/security', '/dashboard/backups', '/dashboard/record-access']) {
    assert.deepEqual([canOpenPath(path, all, 'admin'), canOpenPath(path, all, 'agent')], [true, false], path)
  }
  assert.equal(canOpenPath('/dashboard/workspaces', all, 'admin'), false)
})
