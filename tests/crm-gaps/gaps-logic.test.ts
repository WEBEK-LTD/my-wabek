import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXPORT_MAX_DAYS, csvLine, fieldColumns, parseExportFilter, safeCell, submissionsCsv } from '../../lib/lead-capture/export.ts'
import { parseImagePayload, sniffLandingImage, LANDING_IMAGE_MAX_BYTES } from '../../lib/journeys/landing-image.ts'
import { assignDecision, memberMayOwn } from '../../lib/crm-automation/assign-record-core.ts'
import { replyPreview, ticketReplyRecipients } from '../../lib/crm-support/reply-notify-core.ts'
import { migrationAlertText } from '../../lib/migration/admin-notify-core.ts'
import { cancelsWithOrder, courierShouldHear } from '../../lib/delivery/core.ts'
import { samplesFromDeals } from '../../lib/reports/core/member-metrics.ts'
import { SCOPE_COLUMNS, applyScope, scopeOrFilter, type RecordScope } from '../../lib/governance/scope-logic.ts'

const F1 = '11111111-1111-4111-8111-111111111111'
const F2 = '22222222-2222-4222-8222-222222222222'
const M = '33333333-3333-4333-8333-333333333333'
const OWNER = '44444444-4444-4444-8444-444444444444'

// ── #6 lead form export ────────────────────────────────────────────────────
test('parseExportFilter: forms, dates and limits', () => {
  const ok = parseExportFilter({ forms: `${F1},${F2},${F1}`, from: '2026-11-01', to: '2026-11-30' })
  assert.ok(ok.ok)
  if (ok.ok) {
    assert.deepEqual(ok.filter.formIds, [F1, F2])
    assert.equal(ok.filter.fromIso, '2026-11-01T00:00:00.000Z')
    assert.equal(ok.filter.toIso, '2026-11-30T23:59:59.999Z')
  }
  assert.deepEqual(parseExportFilter({}), { ok: true, filter: { formIds: [], fromIso: null, toIso: null } })
  assert.equal((parseExportFilter({ forms: 'abc' }) as { code: string }).code, 'invalid_form')
  assert.equal((parseExportFilter({ from: '2026-13-40' }) as { code: string }).code, 'invalid_date')
  assert.equal((parseExportFilter({ from: '2026-12-02', to: '2026-12-01' }) as { code: string }).code, 'invalid_date')
  assert.equal((parseExportFilter({ from: '2024-01-01', to: '2026-01-01' }) as { code: string }).code, 'range_too_long')
  assert.ok(parseExportFilter({ from: '2025-01-01', to: '2025-12-31' }).ok, `${EXPORT_MAX_DAYS} days fit`)
})

test('safeCell / csvLine guard formulas and quote properly', () => {
  assert.equal(safeCell('=HYPERLINK("x")'), `'=HYPERLINK("x")`)
  assert.equal(safeCell('+966 50 123 4567'), '+966 50 123 4567')
  assert.equal(safeCell(null), '')
  assert.equal(csvLine(['a,b', 'he said "hi"', 'ok']), '"a,b","he said ""hi""",ok')
})

test('submissionsCsv: union of fields, Arabic, booleans, BOM', () => {
  const forms = [
    { id: F1, name: 'Offices', fields: [{ key: 'name', label: 'Name' }, { key: 'city', label: 'City' }] },
    { id: F2, name: 'Agents', fields: [{ key: 'city', label: 'Town' }, { key: 'agree', label: 'Agree' }] },
  ]
  assert.deepEqual(fieldColumns(forms).map(f => f.label), ['Name', 'City', 'Agree'])
  const csv = submissionsCsv(forms, [
    { form_id: F2, created_at: '2026-12-01T10:00:00Z', data: { city: 'الرياض', agree: true }, utm: { utm_source: 'ig' }, consent: true, welcome_status: 'sent', contacts: { name: 'سارة', phone: '966501234567' } },
  ])
  assert.ok(csv.startsWith('﻿'))
  const lines = csv.slice(1).trim().split('\r\n')
  assert.equal(lines.length, 2)
  assert.ok(lines[0].startsWith('submitted_at,form,contact_name,contact_phone,contact_email,consent,welcome_status,page_url,referrer,utm_source'))
  assert.ok(lines[0].includes(',Name,City,Agree,contact_id,deal_id,form_id'))
  assert.ok(lines[1].includes('Agents,سارة,966501234567,,yes,sent'))
  assert.ok(lines[1].includes(',,الرياض,yes,'))
})

// ── #7 landing images ──────────────────────────────────────────────────────
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
test('landing images: bytes decide the type; SVG and oversize refused', () => {
  assert.equal(sniffLandingImage(PNG)?.mime, 'image/png')
  assert.equal(sniffLandingImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))?.mime, undefined)
  const ok = parseImagePayload({ image: `data:image/svg+xml;base64,${PNG.toString('base64')}` })
  assert.ok(ok.ok && ok.mime === 'image/png' && ok.ext === 'png', 'declared type is ignored')
  const svg = parseImagePayload({ image: Buffer.from('<svg/>').toString('base64') })
  assert.equal(!svg.ok && svg.code, 'unsupported_type')
  const big = parseImagePayload({ image: Buffer.alloc(LANDING_IMAGE_MAX_BYTES + 10).toString('base64') })
  assert.equal(!big.ok && big.status, 413)
  assert.equal((parseImagePayload({ image: 'not base64!' }) as { code: string }).code, 'invalid_image')
  assert.equal((parseImagePayload({}) as { code: string }).code, 'invalid_image')
})

// ── #8 assignment ──────────────────────────────────────────────────────────
test('assignDecision keeps manual owners unless overwriting', () => {
  assert.equal(assignDecision(null, M, false), 'assign')
  assert.equal(assignDecision(M, M, false), 'already')
  assert.equal(assignDecision(OWNER, M, false), 'kept')
  assert.equal(assignDecision(OWNER, M, true), 'assign')
  assert.equal(memberMayOwn({ ownerId: OWNER, memberId: OWNER, allowed: null }), true)
  assert.equal(memberMayOwn({ ownerId: OWNER, memberId: M, allowed: null }), false)
  assert.equal(memberMayOwn({ ownerId: OWNER, memberId: M, allowed: new Set([M]) }), true)
})

test('samplesFromDeals matches the challenge definitions', () => {
  const deals = [
    { owner_member_id: M, value: 100, currency: 'SAR' },
    { owner_member_id: null, value: 50, currency: 'SAR' },
    { owner_member_id: M, value: 10, currency: 'USD' },
    { owner_member_id: 'someone-else', value: 999, currency: 'SAR' },
  ]
  assert.deepEqual(samplesFromDeals(deals, 'deals_won', OWNER, [M, OWNER], null), [{ member: M, value: 1 }, { member: OWNER, value: 1 }, { member: M, value: 1 }])
  assert.deepEqual(samplesFromDeals(deals, 'revenue', OWNER, [M, OWNER], 'SAR'), [{ member: M, value: 100 }, { member: OWNER, value: 50 }])
  assert.deepEqual(samplesFromDeals(deals, 'revenue', OWNER, [M], null), [])
})

// ── #4 notifications ───────────────────────────────────────────────────────
test('ticket reply goes to the owner and an allowed assignee once', () => {
  assert.deepEqual(ticketReplyRecipients({ ownerId: OWNER, assigneeId: null, allowedMembers: null }), [OWNER])
  assert.deepEqual(ticketReplyRecipients({ ownerId: OWNER, assigneeId: OWNER, allowedMembers: new Set([OWNER]) }), [OWNER])
  assert.deepEqual(ticketReplyRecipients({ ownerId: OWNER, assigneeId: M, allowedMembers: new Set([M]) }), [OWNER, M])
  assert.deepEqual(ticketReplyRecipients({ ownerId: OWNER, assigneeId: M, allowedMembers: new Set() }), [OWNER], 'no support access → not told')
  assert.equal(replyPreview('  a\n\n b  '), 'a b')
  assert.equal(replyPreview('x'.repeat(200)).length, 140)
})

test('migration alert text', () => {
  const t = migrationAlertText({ origin: 'public', source_crm: 'other', source_other: 'Zoho\nCRM', data_size: 'medium', contact_name: 'Ali', contact_email: 'a@b.co', company: 'Acme', billing: 'paid', price: 199, currency: 'USD' })
  assert.equal(t.title, 'New migration request from Acme')
  assert.equal(t.message, 'Ali <a@b.co> asked to migrate from Zoho CRM (medium data, 199 USD) via the public /migrate page.')
  assert.deepEqual(t.params, { from: 'Acme', source: 'Zoho CRM', size: 'medium' })
  assert.match(migrationAlertText({ origin: 'app', source_crm: 'hubspot', data_size: 'small', contact_name: 'B', contact_email: 'b@c.co', billing: 'quote' }).message, /quote needed\) via the dashboard\.$/)
})

// ── #5 delivery ────────────────────────────────────────────────────────────
test('which delivery jobs stop with their order, and when the courier hears', () => {
  for (const s of ['unassigned', 'assigned', 'picked_up', 'on_the_way', 'failed']) assert.ok(cancelsWithOrder(s), s)
  for (const s of ['delivered', 'cancelled']) assert.ok(!cancelsWithOrder(s), s)
  assert.ok(courierShouldHear({ status: 'on_the_way', courier_id: 'c' }))
  assert.ok(!courierShouldHear({ status: 'unassigned', courier_id: null }))
  assert.ok(!courierShouldHear({ status: 'failed', courier_id: 'c' }))
})

// ── #2 record scopes ───────────────────────────────────────────────────────
test('record scopes cover conversations and quotes', () => {
  const scope: RecordScope = { mode: 'members', level: 'own', memberIds: [M] }
  assert.equal(scopeOrFilter(scope, SCOPE_COLUMNS.conversation), `assigned_to.in.(${M})`)
  assert.equal(scopeOrFilter(scope, SCOPE_COLUMNS.quote), `created_by.in.(${M})`)
  const calls: string[] = []
  const q = { or(f: string) { calls.push(f); return q } }
  applyScope(q, { mode: 'all' }, SCOPE_COLUMNS.quote)
  applyScope(q, scope, SCOPE_COLUMNS.quote)
  assert.deepEqual(calls, [`created_by.in.(${M})`])
})
