import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { brandJson, brandKeyFor, slugify, validateBrandApp, readyToSubmit } from '../../lib/brand-apps/brand'
import { checkAsset, readImageInfo } from '../../lib/brand-apps/assets'
import { adminCanMove, customerCanEdit, milestoneIndex } from '../../lib/brand-apps/status'

const req = createRequire(__filename)
const root = path.join(__dirname, '..', '..')
const { validateBrand } = req(path.join(root, 'mobile/brand/schema.js'))
const { applyBrand } = req(path.join(root, 'mobile/brand/apply.js'))

const form = {
  app_name: 'Acme Chat', ios_bundle_id: 'com.acme.chat', android_package: 'com.acme.chat',
  primary_color: '#3a4fb5', accent_color: '#F6C177', background_color: '#101833', store_option: 'wabek',
  api_base_url: 'https://app.acme.com/', listing: { en: { title: 'Acme Chat', subtitle: '', short: 'Chat', full: '', keywords: '' } },
}

test('validateBrandApp: derives slug / scheme, normalises colours, rejects WABEK ids', () => {
  const r = validateBrandApp(form)
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.value.slug, 'acme-chat')
  assert.equal(r.value.scheme, 'acmechat')
  assert.equal(r.value.primary_color, '#3A4FB5')
  assert.equal(r.value.api_base_url, 'https://app.acme.com')
  assert.equal(r.value.apple_team_id, null)
  const bad = validateBrandApp({ ...form, ios_bundle_id: 'com.webek.wabek', android_package: 'com.acme.class', primary_color: 'red', api_base_url: 'http://x.com', listing: {} })
  assert.ok(!bad.ok)
  if (bad.ok) return
  assert.deepEqual(bad.fields.sort(), ['android_package', 'api_base_url', 'ios_bundle_id', 'listing', 'primary_color'])
  const own = validateBrandApp({ ...form, store_option: 'own' })
  assert.ok(!own.ok)
  if (!own.ok) assert.deepEqual(own.fields.sort(), ['apple_account_email', 'apple_team_id', 'google_account_email', 'google_developer_name'])
  assert.equal(slugify('مطعم 2024'), 'app-2024')
  assert.equal(brandKeyFor('acme-chat'), 'ACME_CHAT')
  assert.deepEqual(readyToSubmit({ icon_path: 'x', splash_path: null }), ['splash'])
})

test('brand JSON from the server passes the mobile schema and builds a branded config', () => {
  const r = validateBrandApp({ ...form, store_option: 'own', apple_team_id: 'ab12cd34ef', apple_account_email: 'a@acme.com', google_developer_name: 'Acme', google_account_email: 'g@acme.com' })
  assert.ok(r.ok)
  if (!r.ok) return
  const json = brandJson({ ...r.value, brand_key: 'ACME_CHAT', user_id: '6f1c1f9e-1d6b-4c43-9d6b-0e7f1a2b3c4d' })
  assert.deepEqual(validateBrand(json), [])
  assert.equal(json.ios.appleTeamId, 'AB12CD34EF')
  assert.equal(json.signing.ascKey, 'BRAND_ACME_CHAT_ASC_KEY_P8')
  assert.equal(json.features.iap, false)
  const base = { name: 'WABEK', slug: 'wabek', ios: { bundleIdentifier: 'com.webek.wabek', infoPlist: { NSFaceIDUsageDescription: 'WABEK uses Face ID.' } }, android: { package: 'com.webek.wabek', versionCode: 3 },
    plugins: [['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 160 }], ['expo-notifications', { color: '#12B5BE' }], './plugins/withAndroidSigning'], extra: { apiUrl: 'https://waabek.com' } }
  const cfg = applyBrand(base, json, './brands/ACME_CHAT')
  assert.equal(cfg.name, 'Acme Chat')
  assert.equal(cfg.ios.appleTeamId, 'AB12CD34EF')
  assert.equal(cfg.ios.infoPlist.NSFaceIDUsageDescription, 'Acme Chat uses Face ID.')
  assert.equal(cfg.android.versionCode, 3)
  assert.equal(cfg.plugins[0][1].image, './brands/ACME_CHAT/splash.png')
  assert.equal(cfg.plugins[0][1].imageWidth, 160)
  assert.equal(cfg.plugins[1][1].color, '#3A4FB5')
  assert.equal(cfg.extra.apiUrl, 'https://app.acme.com')
  assert.equal(cfg.extra.brand.resellerId, '6f1c1f9e-1d6b-4c43-9d6b-0e7f1a2b3c4d')
  assert.deepEqual(validateBrand({ ...json, ios: { bundleIdentifier: 'com.webek.wabek' } }), ['ios.bundleIdentifier'])
})

function png(w: number, h: number, colorType: number, trns = false): Uint8Array {
  const crc = () => Buffer.alloc(4)
  const chunk = (type: string, data: Buffer) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type), data, crc()]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = colorType
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), ...(trns ? [chunk('tRNS', Buffer.from([0, 0]))] : []), chunk('IDAT', deflateSync(Buffer.alloc(10))), chunk('IEND', Buffer.alloc(0))]))
}

test('assets: icon must be 1024² opaque PNG; splash square 512–2048', () => {
  assert.deepEqual(readImageInfo(png(1024, 1024, 2)), { mime: 'image/png', width: 1024, height: 1024, alpha: false })
  assert.deepEqual(checkAsset('icon', png(1024, 1024, 2)).errors, [])
  assert.deepEqual(checkAsset('icon', png(1024, 1024, 6)).errors, ['icon_alpha'])
  assert.deepEqual(checkAsset('icon', png(1024, 1024, 2, true)).errors, ['icon_alpha'])
  assert.deepEqual(checkAsset('icon', png(512, 512, 2)).errors, ['icon_size'])
  assert.deepEqual(checkAsset('splash', png(800, 800, 6)).errors, [])
  assert.deepEqual(checkAsset('splash', png(800, 600, 6)).errors, ['not_square'])
  assert.deepEqual(checkAsset('splash', png(256, 256, 6)).errors, ['splash_size'])
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x04, 0x00, 0x04, 0x00, 0x03, 0, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(checkAsset('icon', jpeg).errors, ['not_png'])
  assert.deepEqual(checkAsset('icon', new Uint8Array([1, 2, 3])).errors, ['not_image'])
})

test('statuses: tracker and allowed moves', () => {
  assert.equal(milestoneIndex('draft'), -1)
  assert.equal(milestoneIndex('changes_needed'), 0)
  assert.equal(milestoneIndex('in_review'), 2)
  assert.equal(milestoneIndex('live'), 3)
  assert.ok(adminCanMove('requested', 'building'))
  assert.ok(!adminCanMove('requested', 'live'))
  assert.ok(customerCanEdit('changes_needed'))
  assert.ok(!customerCanEdit('building'))
})
