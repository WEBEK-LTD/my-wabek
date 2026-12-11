// Brand JSON (schema 1) for white-label builds of the WABEK app (#124).
// Produced by the WABEK server (lib/brand-apps/brand.ts → /api/brand-apps/build-config)
// and read at build time by app.config.js. Pure CommonJS — no dependencies.
'use strict'

const HEX = /^#[0-9A-Fa-f]{6}$/
const IOS_BUNDLE = /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z][A-Za-z0-9-]*){2,}$/
const ANDROID_PACKAGE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/
const RESERVED = ['com.webek.wabek']

/** Errors in a brand JSON (empty array = valid). */
function validateBrand(b) {
  const e = []
  const str = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max
  if (!b || typeof b !== 'object') return ['brand must be an object']
  if (b.schema !== 1) e.push('schema must be 1')
  if (typeof b.key !== 'string' || !/^[A-Z][A-Z0-9_]{2,29}$/.test(b.key)) e.push('key')
  if (!str(b.name, 30)) e.push('name')
  if (b.shortName !== undefined && !str(b.shortName, 30)) e.push('shortName')
  if (typeof b.slug !== 'string' || !/^[a-z][a-z0-9-]{2,39}$/.test(b.slug)) e.push('slug')
  if (typeof b.scheme !== 'string' || !/^[a-z][a-z0-9]{2,29}$/.test(b.scheme) || b.scheme === 'wabek') e.push('scheme')
  const ios = b.ios || {}
  if (typeof ios.bundleIdentifier !== 'string' || !IOS_BUNDLE.test(ios.bundleIdentifier) || RESERVED.includes(ios.bundleIdentifier.toLowerCase())) e.push('ios.bundleIdentifier')
  if (ios.appleTeamId !== null && ios.appleTeamId !== undefined && !/^[A-Z0-9]{10}$/.test(ios.appleTeamId)) e.push('ios.appleTeamId')
  const android = b.android || {}
  if (typeof android.package !== 'string' || !ANDROID_PACKAGE.test(android.package) || RESERVED.includes(android.package)) e.push('android.package')
  const c = b.colors || {}
  for (const k of ['primary', 'accent', 'background']) if (!HEX.test(c[k] || '')) e.push(`colors.${k}`)
  const a = b.assets || {}
  for (const k of ['icon', 'splash']) if (typeof a[k] !== 'string' || !/^[\w.-]+\.png$/.test(a[k])) e.push(`assets.${k}`)
  const api = b.api || {}
  if (typeof api.baseUrl !== 'string' || !/^https:\/\/[^/\s]+\/?$/.test(api.baseUrl)) e.push('api.baseUrl')
  if (api.resellerId !== undefined && api.resellerId !== null && !/^[0-9a-f-]{36}$/i.test(api.resellerId)) e.push('api.resellerId')
  return e
}

module.exports = { validateBrand, HEX }
