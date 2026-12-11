import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeDomain, domainFromEmail, sanitizeCompany, importRowToCompany, parseCsv } from '../../lib/crm-companies/core'

test('normalizes domains from urls, hosts and e-mails', () => {
  assert.equal(normalizeDomain('https://www.Acme.com/about?x=1'), 'acme.com')
  assert.equal(normalizeDomain('acme.co.uk'), 'acme.co.uk')
  assert.equal(normalizeDomain('info@Sub.Acme.com'), 'sub.acme.com')
  assert.equal(normalizeDomain('http://acme.com:8080'), 'acme.com')
  assert.equal(normalizeDomain('localhost'), null)
  assert.equal(normalizeDomain('not a domain'), null)
  assert.equal(normalizeDomain('acme..com'), null)
  assert.equal(normalizeDomain(''), null)
  assert.equal(normalizeDomain('xn--mgbh0fb.xn--kgbechtv'), 'xn--mgbh0fb.xn--kgbechtv')
})

test('company domain from e-mail skips free providers', () => {
  assert.equal(domainFromEmail('sara@acme.com'), 'acme.com')
  assert.equal(domainFromEmail('sara@gmail.com'), null)
  assert.equal(domainFromEmail(null), null)
})

test('sanitizes a company', () => {
  const r = sanitizeCompany({ name: '  Acme  ', website: 'www.acme.com', size: '11-50', tags: 'b2b, vip, b2b', address: { city: 'Riyadh', junk: 'x' } })
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.values.name, 'Acme')
  assert.equal(r.values.domain, 'acme.com')
  assert.equal(r.values.website, 'https://www.acme.com')
  assert.deepEqual(r.values.tags, ['b2b', 'vip'])
  assert.deepEqual(r.values.address, { city: 'Riyadh' })
  assert.deepEqual(sanitizeCompany({ name: '' }), { ok: false, error: 'invalid_name' })
  assert.deepEqual(sanitizeCompany({ name: 'X', domain: 'gmail.com' }), { ok: false, error: 'invalid_domain' })
  assert.deepEqual(sanitizeCompany({ name: 'X', size: 'huge' }), { ok: false, error: 'invalid_size' })
  const p = sanitizeCompany({ industry: 'Retail' }, true)
  assert.ok(p.ok && p.values.name === undefined && p.values.industry === 'Retail')
})

test('parses CSV with quotes and maps headers in several languages', () => {
  const rows = parseCsv('﻿Company,Website,Ville\n"Acme, Inc",acme.com,Paris\r\n"Say ""hi""",,\n\n')
  assert.equal(rows.length, 2)
  assert.equal(rows[0].Company, 'Acme, Inc')
  assert.equal(rows[1].Company, 'Say "hi"')
  const semi = parseCsv('الشركة;الموقع\nشركة النور;alnoor.sa')
  assert.equal(semi[0]['الشركة'], 'شركة النور')
  assert.deepEqual(importRowToCompany(rows[0]), { name: 'Acme, Inc', website: 'acme.com', address: { city: 'Paris' } })
  assert.deepEqual(importRowToCompany(semi[0]), { name: 'شركة النور', website: 'alnoor.sa' })
})
