// The platform's own domain has a brand name too (Admin → Branding), so a brand
// name does not mean "this is a reseller's site". Blocks that are hidden on
// reseller sites must ask `isWhiteLabel`; with `brandName` they vanished from
// waabek.com about a second after the page opened.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const FILES = ['pages/index.tsx', ...fs.readdirSync('components/marketing').filter(f => f.endsWith('.tsx')).map(f => `components/marketing/${f}`)]

test('public blocks are not hidden because a brand name is set', () => {
  for (const file of FILES) {
    const src = fs.readFileSync(file, 'utf8')
    assert.doesNotMatch(src, /if \(brandName\) return null|!brandName &&|brandName \? (undefined|'upgrade_note_wl')|!\(brandName &&/, file)
  }
  for (const file of ['components/marketing/StoreBadges.tsx', 'components/marketing/YallappPartner.tsx']) {
    assert.match(fs.readFileSync(file, 'utf8'), /if \(isWhiteLabel\) return null/, file)
  }
})
