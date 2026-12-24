import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LOG_SOURCES, classifySource, maskCodes, failureSources, messageSourceFilter, preview, searchDigits, statusBucket, successRate, tabOf,
} from '../../lib/message-logs/sources'
import { applyCursor, mergePage, parseCursor, parseFilters } from '../../lib/message-logs/query'
import { csvCell, toCsv } from '../../lib/message-logs/csv'

test('classifySource: raw values fold into log sources', () => {
  const cases: Array<[Record<string, unknown> | null, string | null, string]> = [
    [{ source: 'api' }, null, 'api'],
    [{ source: 'wa_flow_api' }, null, 'api'],
    [{ source: 'API' }, null, 'api'],
    [{ source: 'campaign' }, 'c1', 'campaign'],
    [null, 'c1', 'campaign'],
    [{}, null, 'untagged'],
    [null, null, 'untagged'],
    [{ source: 'live_chat' }, null, 'inbox'],
    [{ source: 'support_reply' }, null, 'inbox'],
    [{ source: 'chatbot' }, null, 'chatbot'],
    [{ source: 'ai_assistant' }, null, 'ai'],
    [{ source: 'notification' }, null, 'notification'],
    [{ source: 'opt_out_confirmation' }, null, 'notification'],
    [{ source: 'crm_sequence' }, null, 'sequence'],
    [{ source: 'automation' }, null, 'automation'],
    [{ source: 'automation', journey_id: 'j' }, null, 'journey'],
    [{ source: 'automation', sequence_id: 's' }, null, 'sequence'],
    [{ source: 'automation', growth: 'birthday' }, null, 'auto_campaign'],
    [{ source: 'journey' }, null, 'journey'],
    [{ source: 'wa_flow_dashboard' }, null, 'flow'],
    [{ source: 'wa_flow_whatever' }, null, 'flow'],
    [{ source: 'commerce' }, null, 'commerce'],
    [{ source: 'cod_confirmation' }, null, 'commerce'],
    [{ source: 'appointments' }, null, 'appointments'],
    [{ source: 'something_new' }, null, 'other'],
  ]
  for (const [meta, campaign, want] of cases) assert.equal(classifySource(meta, campaign), want, JSON.stringify(meta))
  assert.equal(tabOf('api'), 'api')
  for (const s of LOG_SOURCES.filter(x => x !== 'api')) assert.equal(tabOf(s), 'system')
})

test('messageSourceFilter: API tab, System tab and per-source filters', () => {
  assert.equal(messageSourceFilter('api'), 'meta->>source.in.("api","wa_flow_api")')
  assert.equal(messageSourceFilter('system'), 'meta->>source.is.null,meta->>source.not.in.("api","wa_flow_api")')
  assert.equal(messageSourceFilter('system', 'untagged'), 'and(meta->>source.is.null,campaign_id.is.null)')
  assert.match(messageSourceFilter('system', 'campaign')!, /and\(meta->>source\.is\.null,campaign_id\.not\.is\.null\)/)
  assert.match(messageSourceFilter('system', 'journey')!, /meta->>journey_id\.not\.is\.null/)
  assert.match(messageSourceFilter('system', 'automation')!, /meta->>journey_id\.is\.null.*meta->>growth\.is\.null/)
  assert.equal(messageSourceFilter('system', 'inbox'), 'meta->>source.in.("inbox","live_chat","support_reply","channel_echo")')
  assert.deepEqual(failureSources('api'), ['api'])
  assert.deepEqual(failureSources('system', 'chatbot'), ['chatbot'])
  assert.equal(failureSources('system'), null)
})

test('status buckets and success rate', () => {
  assert.equal(statusBucket('read'), 'success')
  assert.equal(statusBucket('delivered'), 'success')
  assert.equal(statusBucket('sent'), 'pending')
  assert.equal(statusBucket('failed'), 'failed')
  assert.equal(statusBucket(null), 'pending')
  assert.equal(successRate({ success: 0, pending: 0, failed: 0 }), null)
  assert.equal(successRate({ success: 2, pending: 1, failed: 0 }), 66.7)
  assert.equal(successRate({ success: 9, pending: 0, failed: 1 }), 90)
})

test('preview, search digits and OTP masking', () => {
  assert.equal(preview('a\n\n b'), 'a b')
  assert.equal(preview('x'.repeat(200), 10).length, 10)
  assert.equal(searchDigits('+966 50-1'), '966501')
  assert.equal(searchDigits('12'), null)
  assert.equal(maskCodes('Your verification code is 123456'), 'Your verification code is ••••')
  assert.equal(maskCodes('رمز التحقق: 4321'), 'رمز التحقق: ••••')
  assert.equal(maskCodes('Order 12345 shipped'), 'Order 12345 shipped')
})

test('parseFilters: defaults, clamps and validation', () => {
  const now = Date.parse('2026-12-11T12:00:00Z')
  const d = parseFilters({}, now)
  assert.equal(d.tab, 'api')
  assert.equal(d.to, '2026-12-11T12:00:00.000Z')
  assert.equal(d.from, '2026-12-04T12:00:00.000Z')
  const f = parseFilters({ tab: 'system', from: '2026-01-01', to: '2026-12-10', status: 'failed', source: 'chatbot', api_key_id: '0b5a7c3e-1111-4222-8333-944455556666', channel: 'fax', q: '+966 50' }, now)
  assert.equal(f.tab, 'system')
  assert.equal(f.to, '2026-12-10T23:59:59.999Z')
  assert.equal(Date.parse(f.to) - Date.parse(f.from), 92 * 86400_000)
  assert.equal(f.status, 'failed')
  assert.equal(f.source, 'chatbot')
  assert.equal(f.apiKeyId, null) // only on the API tab
  assert.equal(f.channel, null)
  assert.equal(f.q, '96650')
  assert.equal(parseFilters({ tab: 'system', source: 'api' }, now).source, null)
  const c = parseFilters({ cursor: '2026-12-10T10:00:00.000Z|0b5a7c3e-1111-4222-8333-944455556666' }, now)
  assert.deepEqual(c.cursor, { at: '2026-12-10T10:00:00.000Z', id: '0b5a7c3e-1111-4222-8333-944455556666' })
  assert.equal(parseFilters({ cursor: 'nope' }, now).cursor, null)
  // It is quoted into a filter: only a timestamp passes.
  assert.equal(parseFilters({ cursor: '2026-12-10T10:00:00Z",id.neq.0,created_at.lt."2027-01-01|0b5a7c3e-1111-4222-8333-944455556666' }, now).cursor, null)
})

test('mergePage: newest first across both lists, cursor on the last row', () => {
  const a = [{ id: 'b', created_at: '2026-12-10T10:00:03Z' }, { id: 'a', created_at: '2026-12-10T10:00:01Z' }]
  const b = [{ id: 'c', created_at: '2026-12-10T10:00:02Z' }, { id: 'd', created_at: '2026-12-10T10:00:01Z' }]
  const p = mergePage(a, b, 3)
  assert.deepEqual(p.rows.map(r => r.id), ['b', 'c', 'd'])
  assert.equal(p.next, '2026-12-10T10:00:01Z|d')
  assert.equal(mergePage(a, [], 5).next, null)
})

test('paging: rows written in the same millisecond or in one insert appear exactly once', () => {
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  // One insert of 120 rows (same microsecond) between single rows 100 µs apart.
  const rows = Array.from({ length: 300 }, (_, i) => ({ id: uuid((i * 7919) % 100003), created_at: `2026-12-10T10:00:00.${i >= 90 && i < 210 ? '5' : String(123400 + i * 100)}+00:00` }))
  const at = (s: string) => Number(/\.(\d+)/.exec(s)![1].padEnd(6, '0'))
  const query = (list: typeof rows) => ({ list, or(f: string) {
    const [, lt, eq, id] = /^created_at\.lt\."(.+)",and\(created_at\.eq\."(.+)",id\.lt\.(.+)\)$/.exec(f)!
    return query(this.list.filter(r => at(r.created_at) < at(lt) || (at(r.created_at) === at(eq) && r.id < id)))
  } })
  const seen: string[] = []
  let next: string | null = null
  do {
    const read = (part: typeof rows) => applyCursor(query(part), parseCursor(next)).list.sort((x, y) => at(y.created_at) - at(x.created_at) || (x.id < y.id ? 1 : -1)).slice(0, 51)
    const page = mergePage(read(rows.filter((_, i) => i % 3)), read(rows.filter((_, i) => !(i % 3))), 50)
    seen.push(...page.rows.map(r => r.id))
    next = page.next
  } while (next && seen.length <= rows.length)
  assert.equal(seen.length, rows.length)
  assert.equal(new Set(seen).size, rows.length)
})

test('csv: quoting, formula guard, BOM', () => {
  assert.equal(csvCell('a,b'), '"a,b"')
  assert.equal(csvCell('say "hi"'), '"say ""hi"""')
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)")
  assert.equal(csvCell(null), '')
  assert.equal(toCsv(['x'], [[1]]), '﻿x\r\n1\r\n')
})
