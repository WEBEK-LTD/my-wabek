// The Chrome panel says something understandable for every refusal, in all its languages.
// Run: node scripts/run-ts-tests.mjs tests/extension-portal/panel-errors.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { errorKey } from '../../integrations/chrome-extension/src/errors'
import { DICTS } from '../../integrations/chrome-extension/src/texts'

const read = (p: string) => readFileSync(path.join(process.cwd(), p), 'utf8')
/** Asked for by the dashboard page, not by the extension. */
const DASHBOARD_ONLY = ['client_workspace']

test('every code of the extension routes has its own text', () => {
  const files = [...readdirSync(path.join(process.cwd(), 'pages/api/extension')).filter(f => f.endsWith('.ts')).map(f => `pages/api/extension/${f}`), 'lib/extension/server.ts']
  const codes = new Set(files.flatMap(f => Array.from(read(f).matchAll(/code: '([a-z_]+)'/g)).map(m => m[1])))
  for (const c of ['not_found', 'invalid', 'conflict', 'unavailable', 'crm_disabled', 'plan_limit_open_deals']) codes.add(c) // lib/crm/deals.ts
  assert.ok(codes.has('contact_limit') && codes.has('invalid_phone') && codes.size > 10)
  for (const c of Array.from(codes)) if (!DASHBOARD_ONLY.includes(c) && c !== 'unpaired') assert.notEqual(errorKey(400, c), 'err_generic', c)
  assert.equal(errorKey(500, null), 'err_generic')
  assert.equal(errorKey(400, 'constructor'), 'err_generic')
  assert.equal(errorKey(401, 'x'), 'unpaired')
  assert.equal(errorKey(404, null), 'err_gone')
})

test('all texts of the panel exist in all four languages', () => {
  const own = ['title', 'phone_ph', 'overdue'] // the same everywhere or allowed to fall back
  for (const l of ['ar', 'fr', 'tr']) {
    const missing = Object.keys(DICTS.en).filter(k => !(k in DICTS[l]) && !own.includes(k))
    assert.deepEqual(missing, [], l)
  }
})
