// Every failure reason and log source has copy: web (en / ar / fr / tr) and the app (en / ar).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { FAILURE_REASONS } from '../../lib/message-logs/reasons'
import { LOG_SOURCES } from '../../lib/message-logs/sources'

const AR = /[؀-ۿ]/
const web = fs.readFileSync(path.resolve('locales/dashboard/message-logs/page.ts'), 'utf8')
const mobile = fs.readFileSync(path.resolve('mobile/src/i18n/logs.ts'), 'utf8')
const entries = (b: string) => new Map([...b.matchAll(/(?:^|[\s,{])([a-z][a-z0-9_]*): '((?:[^'\\]|\\.)*)'/g)].map(m => [m[1], m[2]]))
const webBlock = (lang: string) => { const s = web.indexOf(`  ${lang}: {`); return entries(web.slice(s, web.indexOf('\n  },', s))) }
const mobBlock = (start: string, end: string) => { const s = mobile.indexOf(start); return entries(mobile.slice(s, mobile.indexOf(end, s))) }

test('web: every reason and source in en, ar, fr, tr; same keys everywhere', () => {
  const en = webBlock('en')
  for (const lang of ['ar', 'fr', 'tr']) assert.deepEqual([...webBlock(lang).keys()].sort(), [...en.keys()].sort(), lang)
  for (const r of FAILURE_REASONS) assert.ok(en.has(`r_${r}`), `r_${r}`)
  for (const s of LOG_SOURCES) assert.ok(en.has(`src_${s}`), `src_${s}`)
  for (const [k, v] of webBlock('ar')) if (!/^[—%A-Za-z0-9 .:/-]*$/.test(v) || v === '') assert.ok(AR.test(v) || v === '—', `ar.${k}`)
})

test('mobile: same keys in en and ar, every reason and source, placeholders match', () => {
  const en = mobBlock('const en = {', '} as const')
  const ar = mobBlock('const ar: {', '\n}\n')
  assert.deepEqual([...ar.keys()].sort(), [...en.keys()].sort())
  for (const r of FAILURE_REASONS) assert.ok(en.has(`logs_r_${r}`), `logs_r_${r}`)
  for (const s of LOG_SOURCES) assert.ok(en.has(`logs_src_${s}`), `logs_src_${s}`)
  for (const [k, v] of en) {
    assert.ok(!AR.test(v), `en.${k}`)
    assert.deepEqual((ar.get(k)!.match(/\{\w+\}/g) || []).sort(), (v.match(/\{\w+\}/g) || []).sort(), k)
  }
})

test('mobile screen only asks for keys that exist', () => {
  const en = mobBlock('const en = {', '} as const')
  const code = fs.readFileSync(path.resolve('mobile/src/app/logs.tsx'), 'utf8')
  for (const m of code.matchAll(/\bl\('([a-z0-9_]+)'/g)) assert.ok(en.has(m[1]), m[1])
})
