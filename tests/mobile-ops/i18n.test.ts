// The ops dictionary (mobile/src/i18n/ops.ts): same keys in English and Arabic, no Arabic in
// English, same {placeholders} in both, and every key a screen asks for exists.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.cwd(), 'mobile/src')
const src = fs.readFileSync(path.join(root, 'i18n/ops.ts'), 'utf8')
const block = (start: string, end: string) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)))
const entries = (b: string) => new Map([...b.matchAll(/^ {2}([A-Za-z0-9_]+): '((?:[^'\\]|\\.)*)',$/gm)].map(m => [m[1], m[2]]))
const en = entries(block('const en = {', '} as const'))
const ar = entries(block('const ar: {', '\n}\n'))
const AR = /[؀-ۿ]/

test('same keys in both languages', () => {
  assert.ok(en.size > 500)
  assert.deepEqual([...ar.keys()].sort(), [...en.keys()].sort())
})

test('no Arabic in English, Arabic in Arabic', () => {
  for (const [k, v] of en) assert.ok(!AR.test(v), `en.${k}`)
  for (const [k, v] of ar) if (!/^[A-Z0-9 ]+$|WABEK|Meta|Twilio|Vonage|ElevenLabs|Deepgram|GDPR|KVKK|NPS/.test(v)) assert.ok(AR.test(v), `ar.${k}`)
})

test('placeholders match', () => {
  for (const [k, v] of en) assert.deepEqual((ar.get(k)!.match(/\{\w+\}/g) || []).sort(), (v.match(/\{\w+\}/g) || []).sort(), k)
})

test('literal keys used by screens exist', () => {
  const files: string[] = []
  const walk = (d: string) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p) } }
  walk(root)
  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8')
    if (!code.includes('useOpsT')) continue
    for (const m of code.matchAll(/\bo\('([a-z0-9_]+)'/g)) assert.ok(en.has(m[1]), `${path.relative(root, f)} uses missing key ${m[1]}`)
  }
})
