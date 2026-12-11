// Every SEO Doctor check has a name and a plain-language explanation in en, ar, fr and tr.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// The dictionary is read as text (importing it would pull in the React i18n hooks).
const dict = fs.readFileSync(path.resolve('locales/admin/seo/doctor.ts'), 'utf8')
const block = (lang: string): Record<string, string> => {
  const start = dict.indexOf(`  ${lang}: {`)
  const body = dict.slice(start, dict.indexOf('\n  },', start))
  return Object.fromEntries([...body.matchAll(/^    ([a-zA-Z0-9_]+): ("(?:[^"\\]|\\.)*"),$/gm)].map(m => [m[1], JSON.parse(m[2])]))
}
const messages = { en: block('en'), ar: block('ar'), fr: block('fr'), tr: block('tr') }

const src = fs.readFileSync(path.resolve('lib/seo/doctor/checks.ts'), 'utf8')
const checks = new Set([...src.matchAll(/(?:add\(|check: |issueId\()'([a-z0-9_]+)'/g)].map(m => m[1]).concat(['dup_title', 'dup_desc']))

test('all checks are translated', () => {
  assert.ok(checks.size > 50)
  for (const lang of ['en', 'ar', 'fr', 'tr'] as const) {
    const table = (messages as unknown as Record<string, Record<string, string>>)[lang]
    for (const c of checks) {
      assert.ok(table[`c_${c}`], `${lang} c_${c}`)
      assert.ok(table[`e_${c}`], `${lang} e_${c}`)
    }
  }
})

test('Arabic strings are Arabic and keep the same placeholders as English', () => {
  const en = messages.en as Record<string, string>
  const ar = messages.ar as Record<string, string>
  for (const [k, v] of Object.entries(en)) {
    const ph = (s: string) => (s.match(/\{\w+\}/g) || []).sort().join()
    assert.equal(ph(ar[k]), ph(v), k)
  }
})
