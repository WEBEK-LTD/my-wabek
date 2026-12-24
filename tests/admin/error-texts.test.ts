import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { adminErrorKey } from '../../lib/admin-error-text'

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(d => d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith('.ts') ? [join(dir, d.name)] : [])

test('every plain English error of the admin APIs has a translation', () => {
  const missing: string[] = []
  for (const f of [...files('pages/api/admin'), 'lib/email-broadcasts.ts']) {
    for (const m of readFileSync(f, 'utf8').matchAll(/error: '((?:[^'\\]|\\.)*)'(?! \+)/g)) {
      const text = m[1].replace(/\\'/g, "'")
      if (!adminErrorKey(text)) missing.push(`${f}: ${text}`)
    }
  }
  assert.deepEqual(missing, [])
})

test('amounts and numbers are carried into the sentence', () => {
  assert.deepEqual(adminErrorKey('Amount exceeds the pending balance ($12.50)'), { key: 'payoutTooHigh', vars: { amount: '$12.50' } })
  assert.deepEqual(adminErrorKey('API error: 429'), { key: 'aiApiError', vars: { status: '429' } })
  assert.equal(adminErrorKey('Something nobody translated yet: x/y'), null)
})
