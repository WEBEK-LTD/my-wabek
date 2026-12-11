#!/usr/bin/env node
// Checks the white-label build setup (#124) without Expo or a network:
//  1. the default WABEK config (no WABEK_BRAND) is exactly the committed
//     snapshot — a white-label change must never alter the WABEK app;
//  2. a sample brand (brand/example/brand.json) produces a valid branded config.
//   node scripts/brand-check.mjs            check
//   node scripts/brand-check.mjs --update   rewrite the snapshot (only for an intended change to the WABEK app)
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdtempSync, cpSync, mkdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const snapshotFile = join(root, 'brand', 'default-config.snapshot.json')
const appJson = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'))

function resolveDefault() {
  const saved = { b: process.env.WABEK_BRAND, n: process.env.BUILD_NUMBER, g: process.env.GOOGLE_SERVICES_JSON }
  delete process.env.WABEK_BRAND; delete process.env.BUILD_NUMBER; delete process.env.GOOGLE_SERVICES_JSON
  try {
    const fn = require(join(root, 'app.config.js'))
    const cfg = fn({ config: structuredClone(appJson.expo) })
    // A local google-services.json (developer machine) is not part of the comparison.
    if (cfg.android) delete cfg.android.googleServicesFile
    return cfg
  } finally {
    if (saved.b !== undefined) process.env.WABEK_BRAND = saved.b
    if (saved.n !== undefined) process.env.BUILD_NUMBER = saved.n
    if (saved.g !== undefined) process.env.GOOGLE_SERVICES_JSON = saved.g
  }
}

const current = resolveDefault()
if (process.argv.includes('--update')) {
  writeFileSync(snapshotFile, JSON.stringify(current, null, 2) + '\n')
  console.log('Snapshot updated:', snapshotFile)
  process.exit(0)
}

let failures = 0
const check = (name, fn) => { try { fn(); console.log('ok  ', name) } catch (e) { failures++; console.error('FAIL', name, '\n', e.message) } }

check('default WABEK config is unchanged', () => {
  const snapshot = JSON.parse(readFileSync(snapshotFile, 'utf8'))
  assert.deepEqual(current, snapshot, 'The default app config changed. If this is intended for the WABEK app, run: node scripts/brand-check.mjs --update')
})

check('example brand produces a branded config', () => {
  // Build in a temp copy so no brand folder is left in the repo.
  const tmp = mkdtempSync(join(tmpdir(), 'brand-'))
  try {
    for (const f of ['app.config.js', 'app.json']) cpSync(join(root, f), join(tmp, f))
    cpSync(join(root, 'brand'), join(tmp, 'brand'), { recursive: true })
    mkdirSync(join(tmp, 'brands', 'EXAMPLE'), { recursive: true })
    cpSync(join(root, 'brand', 'example', 'brand.json'), join(tmp, 'brands', 'EXAMPLE', 'brand.json'))
    cpSync(join(root, 'assets', 'icon.png'), join(tmp, 'brands', 'EXAMPLE', 'icon.png'))
    cpSync(join(root, 'assets', 'splash-icon.png'), join(tmp, 'brands', 'EXAMPLE', 'splash.png'))
    process.env.WABEK_BRAND = 'EXAMPLE'
    const cfg = require(join(tmp, 'app.config.js'))({ config: structuredClone(appJson.expo) })
    delete process.env.WABEK_BRAND
    assert.equal(cfg.name, 'Example Chat')
    assert.equal(cfg.slug, 'example-chat')
    assert.equal(cfg.ios.bundleIdentifier, 'com.example.chat')
    assert.equal(cfg.android.package, 'com.example.chat')
    assert.equal(cfg.extra.apiUrl, 'https://app.example.com')
    assert.equal(cfg.extra.brand.key, 'EXAMPLE')
    assert.ok(!JSON.stringify(cfg.ios.infoPlist).includes('WABEK'), 'iOS usage texts still say WABEK')
    const splash = cfg.plugins.find(p => Array.isArray(p) && p[0] === 'expo-splash-screen')
    assert.equal(splash[1].image, './brands/EXAMPLE/splash.png')
    assert.ok(cfg.plugins.includes('./plugins/withAndroidSigning'))
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

if (failures) process.exit(1)
