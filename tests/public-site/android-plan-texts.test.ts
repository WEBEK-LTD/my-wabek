// The Android app does not sell plans until Google Play billing is configured
// (googlePlayConfigured()). Until then no public text may promise it. When it is
// switched on, restore those texts and remove this test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const FILES = [
  'locales/public/pricing.ts',
  'locales/public/plans.ts',
  'lib/email-templates.ts',
  ...['en', 'ar'].flatMap(l => ['guides/billing', 'guides/mobile-app', 'getting-started/create-account', 'getting-started/plans-limits']
    .map(s => `content/docs/${l}/${s}.md`)),
]

test('no public text says a plan can be bought in the Android app', () => {
  for (const file of FILES) {
    const src = fs.readFileSync(file, 'utf8')
    for (const [i, line] of src.split('\n').entries()) {
      const at = `${file}:${i + 1}`
      assert.doesNotMatch(line, /Google Play Billing|(App Store|متجر).{0,12}(or|أو|ou|veya)( de)? Google Play.{0,40}(subscription|billing|billed|الاشتراك|الفوترة|abonn|abone)/i, at)
      assert.doesNotMatch(line, /(subscribe|bought|اشترك|الاشتراك|abonner|abone).{0,60}(iPhone|iOS).{0,8}(or|أو|ou|veya) (Android|أندرويد)/i, at)
      assert.doesNotMatch(line, /\{android\}/, at)
    }
  }
})
