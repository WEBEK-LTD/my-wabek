import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { ipBytes, parseIpRule, ruleMatches, ipInList, normalizeAllowlist, ipAllowed } from '../../lib/governance/ip'
import { levelFor, resolveScope, scopeOrFilter, rowInScope, applyScope, SCOPE_COLUMNS } from '../../lib/governance/scope-logic'
import { auditDiff, redact, toCsv } from '../../lib/governance/audit-logic'
import { consentState, maskPhone, eraseConfirmationOk, anonymisedContactPatch } from '../../lib/governance/privacy-logic'
import { issuerFor, normalizeDomains, checkIdClaims, authorizeUrl, newPkce, tenantFromIssuer, GOOGLE_ISSUER } from '../../lib/governance/oidc-logic'
import { buildZip, crc32 } from '../../lib/governance/zip'

// ── IP allow-list ────────────────────────────────────────────────────────────
test('ip parsing (v4, v6, mapped, invalid)', () => {
  assert.deepEqual(ipBytes('10.1.2.3'), [10, 1, 2, 3])
  assert.deepEqual(ipBytes('::ffff:10.1.2.3'), [10, 1, 2, 3])
  assert.equal(ipBytes('2001:db8::1')?.length, 16)
  assert.equal(ipBytes('2001:db8::1')?.[15], 1)
  assert.equal(ipBytes('999.1.1.1'), null)
  assert.equal(ipBytes('not-an-ip'), null)
  assert.equal(ipBytes(''), null)
})

test('ip rules and CIDR matching', () => {
  const r = parseIpRule('198.51.100.0/24')!
  assert.ok(ruleMatches(r, '198.51.100.250'))
  assert.ok(!ruleMatches(r, '198.51.101.1'))
  assert.ok(ruleMatches(parseIpRule('203.0.113.9')!, '203.0.113.9'))
  assert.ok(!ruleMatches(parseIpRule('203.0.113.9')!, '203.0.113.10'))
  assert.ok(ruleMatches(parseIpRule('2001:db8::/32')!, '2001:db8:ffff::1'))
  assert.ok(!ruleMatches(parseIpRule('2001:db8::/32')!, '2001:db9::1'))
  assert.ok(!ruleMatches(r, '2001:db8::1'), 'v4 rule never matches v6')
  assert.equal(parseIpRule('10.0.0.0/4'), null, 'too wide')
  assert.equal(parseIpRule('10.0.0.0/33'), null)
  assert.equal(parseIpRule('10.0.0.0/8/1'), null)
  assert.ok(ipInList('10.9.9.9', ['bad', '10.0.0.0/8']))
})

test('allow-list normalisation', () => {
  assert.deepEqual(normalizeAllowlist('1.2.3.4, 10.0.0.0/8\n1.2.3.4'), { ok: true, list: ['1.2.3.4', '10.0.0.0/8'] })
  assert.deepEqual(normalizeAllowlist(['1.2.3.4', 'nope']), { ok: false, invalid: 'nope' })
  assert.deepEqual(normalizeAllowlist(null), { ok: true, list: [] })
  const many = Array.from({ length: 101 }, (_, i) => `10.0.${Math.floor(i / 250)}.${i % 250}`)
  assert.equal(normalizeAllowlist(many).ok, false)
})

test('ipAllowed: off, empty, owner exemption, API flag', () => {
  const p = { ip_allowlist_enabled: true, ip_allowlist: ['198.51.100.0/24'], ip_owner_exempt: true, ip_allowlist_api: false }
  assert.equal(ipAllowed(null, '1.1.1.1', { isOwner: false }), true)
  assert.equal(ipAllowed({ ...p, ip_allowlist_enabled: false }, '1.1.1.1', { isOwner: false }), true)
  assert.equal(ipAllowed({ ...p, ip_allowlist: [] }, '1.1.1.1', { isOwner: false }), true, 'empty list never locks out')
  assert.equal(ipAllowed(p, '1.1.1.1', { isOwner: false }), false)
  assert.equal(ipAllowed(p, '198.51.100.2', { isOwner: false }), true)
  assert.equal(ipAllowed(p, '1.1.1.1', { isOwner: true }), true)
  assert.equal(ipAllowed({ ...p, ip_owner_exempt: false }, '1.1.1.1', { isOwner: true }), false)
  assert.equal(ipAllowed(p, '1.1.1.1', { isOwner: false, api: true }), true, 'API not covered unless chosen')
  assert.equal(ipAllowed({ ...p, ip_allowlist_api: true }, '1.1.1.1', { isOwner: true, api: true }), false, 'owner exemption is for people, not keys')
  assert.equal(ipAllowed(p, '', { isOwner: false }), false, 'unknown IP with the list on')
})

// ── Record scopes ────────────────────────────────────────────────────────────
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
const base = { enabled: true, isOwner: false, memberRole: 'agent' as const, memberId: A, explicit: null, defaults: { agent: 'own' as const, viewer: 'team' as const }, teams: [] }

test('scope level: off / owner / admin → all; explicit beats role default', () => {
  assert.equal(levelFor({ ...base, enabled: false }), 'all')
  assert.equal(levelFor({ ...base, isOwner: true }), 'all')
  assert.equal(levelFor({ ...base, memberRole: 'admin' }), 'all')
  assert.equal(levelFor(base), 'own')
  assert.equal(levelFor({ ...base, memberRole: 'viewer' }), 'team')
  assert.equal(levelFor({ ...base, explicit: 'all' }), 'all')
})

test('team scope includes team members and the lead', () => {
  const s = resolveScope({ ...base, explicit: 'team', teams: [{ lead_id: C, member_ids: [A, B] }, { lead_id: null, member_ids: ['x'] }] })
  assert.deepEqual(s, { mode: 'members', level: 'team', memberIds: [A, B, C].sort() })
  const lead = resolveScope({ ...base, memberId: C, explicit: 'team', teams: [{ lead_id: C, member_ids: [A] }] })
  assert.deepEqual(lead.mode === 'members' && lead.memberIds, [A, C].sort())
  assert.deepEqual(resolveScope(base), { mode: 'members', level: 'own', memberIds: [A] })
})

test('scope filters', () => {
  const s = { mode: 'members' as const, level: 'own' as const, memberIds: [A, B] }
  assert.equal(scopeOrFilter({ mode: 'all' }, SCOPE_COLUMNS.deal), null)
  assert.equal(scopeOrFilter(s, SCOPE_COLUMNS.deal), `owner_member_id.in.(${A},${B}),created_by.in.(${A},${B})`)
  assert.match(scopeOrFilter({ mode: 'members', level: 'own', memberIds: ['bad'] }, ['x'])!, /^x\.eq\.0{8}-/)
  assert.equal(rowInScope(s, { assignee_id: B }, SCOPE_COLUMNS.task), true)
  assert.equal(rowInScope(s, { assignee_id: C, created_by: null }, SCOPE_COLUMNS.task), false)
  assert.equal(rowInScope({ mode: 'all' }, null, SCOPE_COLUMNS.task), true)
  const calls: string[] = []
  const q = { or(f: string) { calls.push(f); return q } }
  assert.equal(applyScope(q, { mode: 'all' }, ['a']), q)
  applyScope(q, null, ['a'])
  assert.equal(calls.length, 0)
  applyScope(q, s, ['owner_id'])
  assert.deepEqual(calls, [`owner_id.in.(${A},${B})`])
})

// ── Audit ────────────────────────────────────────────────────────────────────
test('audit diff keeps only changed fields and redacts secrets', () => {
  const d = auditDiff({ title: 'A', value: 1, updated_at: 'x', api_key: 's1' }, { title: 'B', value: 1, updated_at: 'y', api_key: 's2' })
  assert.deepEqual(d.changed, ['title', 'api_key'])
  assert.deepEqual(d.before, { title: 'A', api_key: '[redacted]' })
  assert.deepEqual(auditDiff({ a: 1 }, { a: 1 }), { before: null, after: null, changed: [] })
  assert.deepEqual(auditDiff({ a: 1, b: 2 }, { b: 3 }).changed, ['b'], 'a partial "after" is a patch')
  assert.deepEqual(auditDiff({ a: 1 }, { a: 2, contact: { id: 'x' } }).changed, ['a'], 'joined objects in the answer are not changes')
  assert.equal(auditDiff(null, { a: 1 }).before, null)
  assert.deepEqual(redact({ password_hash: 'x', note: 'n'.repeat(3000) })!.password_hash, '[redacted]')
  assert.ok(String(redact({ note: 'n'.repeat(3000) })!.note).length < 2100)
})

test('CSV export escapes and blocks formula injection', () => {
  const csv = toCsv([{ a: '=SUM(A1)', b: 'x,"y"', c: { k: 1 } }], ['a', 'b', 'c'])
  assert.ok(csv.startsWith('﻿a,b,c\r\n'))
  assert.ok(csv.includes(`'=SUM(A1)`))
  assert.ok(csv.includes('"x,""y"""'))
  assert.ok(csv.includes('"{""k"":1}"'))
})

// ── Privacy ──────────────────────────────────────────────────────────────────
test('consent state from an append-only log', () => {
  const st = consentState([
    { status: 'granted', purpose: 'marketing', created_at: '2026-01-01T00:00:00Z' },
    { status: 'granted', purpose: 'service', created_at: '2026-01-02T00:00:00Z' },
    { status: 'withdrawn', purpose: 'all', created_at: '2026-02-01T00:00:00Z' },
    { status: 'granted', purpose: 'service', created_at: '2026-03-01T00:00:00Z' },
  ])
  assert.equal(st.marketing?.status, 'withdrawn')
  assert.equal(st.service?.status, 'granted')
  assert.equal(st.service?.at, '2026-03-01T00:00:00Z')
})

test('phone masking, erase confirmation, anonymised patch', () => {
  assert.equal(maskPhone('+90 532 123 45 67'), '+905•••••67')
  assert.equal(maskPhone('12'), '••••')
  assert.equal(eraseConfirmationOk('966501234567', '4567'), true)
  assert.equal(eraseConfirmationOk('966501234567', '4568'), false)
  assert.equal(eraseConfirmationOk('966501234567', 4567), false)
  assert.equal(eraseConfirmationOk('12', '12'), false)
  // Without a number: the name, or a fixed word when there is no name either.
  assert.equal(eraseConfirmationOk(null, ' mona ali', 'Mona Ali'), true)
  assert.equal(eraseConfirmationOk('anon-abcdefghijklmnopqrst', 'Mona', 'Mona Ali'), false)
  assert.equal(eraseConfirmationOk(null, 'DELETE'), true)
  assert.equal(eraseConfirmationOk(null, ''), false)
  const p = anonymisedContactPatch('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')
  assert.equal(p.name, null)
  assert.equal(p.opted_out, true)
  assert.match(String(p.phone), /^anon-[a-z]{20}$/)
})

// ── SSO / OIDC ───────────────────────────────────────────────────────────────
test('issuers per provider', () => {
  assert.equal(issuerFor('google', {}), GOOGLE_ISSUER)
  assert.equal(issuerFor('microsoft', { tenant: 'Contoso.com' }), 'https://login.microsoftonline.com/contoso.com/v2.0')
  assert.equal(issuerFor('microsoft', { tenant: 'common' }), null, 'multi-tenant endpoints refused')
  assert.equal(issuerFor('microsoft', { tenant: '72f988bf-86f1-41af-91ab-2d7cd011db47' }), 'https://login.microsoftonline.com/72f988bf-86f1-41af-91ab-2d7cd011db47/v2.0')
  assert.equal(issuerFor('oidc', { issuer: 'https://id.example.com/' }), 'https://id.example.com')
  assert.equal(issuerFor('oidc', { issuer: 'http://id.example.com' }), null)
  assert.equal(issuerFor('oidc', { issuer: 'https://u:p@id.example.com' }), null)
  assert.equal(tenantFromIssuer('https://login.microsoftonline.com/contoso.com/v2.0'), 'contoso.com')
})

test('email domains', () => {
  assert.deepEqual(normalizeDomains('Acme.com, @acme.sa acme.com'), ['acme.com', 'acme.sa'])
  assert.equal(normalizeDomains(['not a domain']), null)
  assert.deepEqual(normalizeDomains(undefined), [])
})

test('ID token claims', () => {
  const expect = { provider: 'google' as const, issuer: GOOGLE_ISSUER, clientId: 'cid', nonce: 'n1', domains: ['acme.com'] }
  const good = { iss: GOOGLE_ISSUER, aud: 'cid', nonce: 'n1', email: 'Sara@Acme.com', email_verified: true, hd: 'acme.com' }
  assert.deepEqual(checkIdClaims(good, expect), { ok: true, email: 'sara@acme.com' })
  assert.deepEqual(checkIdClaims({ ...good, nonce: 'x' }, expect), { ok: false, code: 'sso_nonce' })
  assert.deepEqual(checkIdClaims({ ...good, aud: ['other'] }, expect), { ok: false, code: 'sso_audience' })
  assert.deepEqual(checkIdClaims({ ...good, iss: 'https://evil' }, expect), { ok: false, code: 'sso_issuer' })
  assert.deepEqual(checkIdClaims({ ...good, email_verified: false }, expect), { ok: false, code: 'sso_unverified' })
  assert.deepEqual(checkIdClaims({ ...good, hd: undefined }, expect), { ok: false, code: 'sso_domain' }, 'personal Google accounts refused')
  assert.deepEqual(checkIdClaims({ ...good, email: 'x@other.com', hd: 'other.com' }, expect), { ok: false, code: 'sso_domain' })
  const ms = { provider: 'microsoft' as const, issuer: 'https://login.microsoftonline.com/t/v2.0', clientId: 'cid', nonce: 'n', domains: [] }
  assert.deepEqual(checkIdClaims({ iss: ms.issuer, aud: 'cid', nonce: 'n', preferred_username: 'Ali@Contoso.com' }, ms), { ok: true, email: 'ali@contoso.com' })
})

test('authorize URL and PKCE', () => {
  const p = newPkce()
  assert.equal(p.challenge, createHash('sha256').update(p.verifier).digest('base64url'))
  const u = new URL(authorizeUrl('https://accounts.google.com/o/oauth2/v2/auth', { clientId: 'cid', redirectUri: 'https://waabek.com/api/auth/sso/callback', state: 's', nonce: 'n', challenge: p.challenge, provider: 'google', loginHint: 'a@acme.com', domain: 'acme.com' }))
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(u.searchParams.get('scope'), 'openid email profile')
  assert.equal(u.searchParams.get('hd'), 'acme.com')
  assert.equal(u.searchParams.get('response_type'), 'code')
})

// ── Zip ──────────────────────────────────────────────────────────────────────
test('zip archive round-trips (deflate + stored entries)', () => {
  const big = JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ i, name: 'محمد', note: 'repeat repeat repeat' })))
  const zip = buildZip([{ name: 'a.json', data: big }, { name: 'b.txt', data: 'x' }])
  assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50)
  assert.equal(zip.readUInt16LE(zip.length - 12), 2)
  // First entry: local header → deflated body → original bytes.
  assert.equal(zip.readUInt32LE(0), 0x04034b50)
  const method = zip.readUInt16LE(8)
  const size = zip.readUInt32LE(18)
  const nameLen = zip.readUInt16LE(26)
  assert.equal(zip.subarray(30, 30 + nameLen).toString(), 'a.json')
  const body = zip.subarray(30 + nameLen, 30 + nameLen + size)
  assert.equal(method, 8)
  const out = inflateRawSync(body)
  assert.equal(out.toString('utf8'), big)
  assert.equal(zip.readUInt32LE(14), crc32(Buffer.from(big)))
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926)
})
