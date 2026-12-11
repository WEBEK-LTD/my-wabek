// Corrupted seo_settings (JSON text spread into "0".."n" keys) is repaired on
// every read and can no longer be produced by a save.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanIncomingFields, isCorruptedSettings, repairSettingsObject, settingsArray, settingsObject } from '../../lib/seo/settings-repair'
import { cleanSeo } from '../../lib/seo/save'
import { normalizeSeoConfig } from '../../lib/seo/config'
import { normalizeRedirects } from '../../lib/seo/redirects'

/** What production held: real keys plus the characters of an older JSON version of the object. */
function corrupted(): Record<string, unknown> {
  const older = JSON.stringify({ site_title: 'Old title', og_image: 'https://x.test/a.png', twitter_handle: '@old' })
  const obj: Record<string, unknown> = { site_title: 'Current title', canonical: 'https://waabek.com' }
  Array.from(older).forEach((ch, i) => { obj[String(i)] = ch })
  return obj
}

test('character keys are dropped and the JSON they spell is merged under the real keys', () => {
  const r = repairSettingsObject(corrupted())
  assert.equal(r.repaired, true)
  assert.ok(r.problems.includes('char_keys'))
  assert.ok(r.charKeys > 20)
  assert.equal(Object.keys(r.value).some(k => /^\d+$/.test(k)), false)
  assert.equal(r.value.site_title, 'Current title', 'real keys win')
  assert.equal(r.value.twitter_handle, '@old', 'recovered field kept when missing')
  assert.equal(r.value.canonical, 'https://waabek.com')
})

test('a value stored as JSON text (once or twice encoded) is parsed', () => {
  const text = JSON.stringify({ site_title: 'T', index_site: true })
  assert.deepEqual(settingsObject(text), { site_title: 'T', index_site: true })
  assert.deepEqual(settingsObject(JSON.stringify(text)), { site_title: 'T', index_site: true })
  assert.equal(isCorruptedSettings(text), true)
})

test('clean objects pass through; null/garbage give {}', () => {
  assert.equal(isCorruptedSettings({ a: 1 }), false)
  assert.deepEqual(settingsObject(null), {})
  assert.deepEqual(settingsObject([1, 2]), {})
  assert.deepEqual(settingsObject('not json'), {})
})

test('cleanSeo (the admin save) never keeps character keys, even when the stored value is a string', () => {
  const stored = JSON.stringify({ site_title: 'Saved', robots_txt: 'User-agent: *' })
  const { value } = cleanSeo({ '0': '{', '1': '"', og_image: '/og/x.jpg' }, stored)
  assert.equal(Object.keys(value).some(k => /^\d+$/.test(k)), false)
  assert.equal(value.site_title, 'Saved')
  assert.equal(value.og_image, '/og/x.jpg')
  const again = cleanSeo({ site_name: 'WABEK' }, corrupted()).value
  assert.equal(Object.keys(again).some(k => /^\d+$/.test(k)), false)
})

test('incoming field names must start with a letter', () => {
  const r = cleanIncomingFields({ ok_field: 1, '12': 'x', _x: 2 })
  assert.deepEqual(r.value, { ok_field: 1 })
  assert.deepEqual(r.dropped.sort(), ['12', '_x'])
})

test('the public config reads a corrupted value correctly', () => {
  const c = normalizeSeoConfig({ seo: corrupted() }, 'https://waabek.com')
  assert.equal(c.siteUrl, 'https://waabek.com')
  assert.equal(c.twitterHandle, '@old')
  assert.equal(c.ogImage, 'https://x.test/a.png')
})

test('arrays stored as text are parsed (redirects)', () => {
  assert.deepEqual(settingsArray('[1,2]'), [1, 2])
  const rules = normalizeRedirects(JSON.stringify([{ from: '/old', to: '/new', status: 301 }]))
  assert.equal(rules.length, 1)
  assert.equal(rules[0].to, '/new')
})
