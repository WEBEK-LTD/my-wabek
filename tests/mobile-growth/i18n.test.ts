// The growth dictionary (mobile/src/i18n/growth.ts) follows the app's language
// rules: every key in English and Arabic, no Arabic in English, the same
// {placeholders} in both, and every key the screens use is defined.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.cwd(), 'mobile/src')
const src = fs.readFileSync(path.join(root, 'i18n/growth.ts'), 'utf8')
const block = (start: string) => {
  const from = src.indexOf(start)
  return src.slice(from, src.indexOf('\n}', from))
}
const entries = (b: string) => new Map([...b.matchAll(/^ {2}([a-z0-9_]+): '((?:[^'\\]|\\.)*)',$/gm)].map(m => [m[1], m[2]]))
const en = entries(block('const en = {'))
const ar = entries(block('const ar: Record<GrowthKey, string> = {'))
const AR = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')

test('English and Arabic have the same keys', () => {
  assert.ok(en.size > 100)
  assert.deepEqual([...en.keys()].sort(), [...ar.keys()].sort())
})

test('no Arabic in English; Arabic strings are translated', () => {
  for (const [k, v] of en) assert.ok(!AR.test(v), `Arabic in English: ${k}`)
  for (const [k, v] of ar) assert.ok(v.length > 0, `empty Arabic: ${k}`)
})

test('placeholders match between languages', () => {
  for (const [k, v] of en) assert.equal(vars(ar.get(k) || ''), vars(v), k)
})

test('every gt() key used by the screens exists (template families included)', () => {
  const files: string[] = []
  const walk = (d: string) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p) } }
  walk(path.join(root, 'app')); walk(path.join(root, 'components'))
  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8')
    for (const m of code.matchAll(/gt\('(gr_[a-z0-9_]+)'/g)) assert.ok(en.has(m[1]), `${path.relative(root, f)}: missing ${m[1]}`)
    for (const m of code.matchAll(/gt\(`(gr_[a-z0-9_]*)\$\{[^}]+\}([a-z_]*)`/g)) {
      assert.ok([...en.keys()].some(k => k.startsWith(m[1]) && k.endsWith(m[2])), `${path.relative(root, f)}: no keys for ${m[1]}…${m[2]}`)
    }
  }
})

test('status families cover every server value', () => {
  const need: Record<string, string[]> = {
    gr_qs_: ['draft', 'sent', 'viewed', 'accepted', 'declined', 'expired'],
    gr_es_: ['draft', 'scheduled', 'sending', 'paused_limit', 'sent', 'cancelled', 'failed'],
    gr_lk_: ['earn', 'redeem', 'adjust', 'referral', 'signup', 'expire'],
    gr_rs_: ['signed_up', 'converted', 'rewarded', 'rejected'],
    gr_kc_: ['ad', 'post', 'branch', 'salesperson', 'print', 'other'],
    gr_ps_: ['orders', 'invoices', 'quotes', 'tickets', 'appointments', 'warranties', 'files', 'loyalty', 'profile'],
    gr_mgst_: ['requested', 'scheduled', 'in_progress', 'review', 'done', 'cancelled'],
    gr_afc_: ['pending', 'approved', 'flagged', 'reversed'],
    gr_afp_: ['requested', 'approved', 'paid', 'rejected'],
    gr_ak_: ['birthday', 'renewal', 'winback'],
  }
  for (const [prefix, values] of Object.entries(need)) for (const v of values) assert.ok(en.has(prefix + v), prefix + v)
})
