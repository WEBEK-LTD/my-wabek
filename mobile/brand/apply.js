// Turns the default WABEK Expo config into a branded one (#124). Pure CommonJS.
// Only called when WABEK_BRAND is set — the default build never goes through here.
'use strict'
const path = require('path')

/**
 * @param {object} config  the resolved default config (app.json + app.config.js)
 * @param {object} brand   a valid brand JSON (brand/schema.js)
 * @param {string} dir     brand folder relative to mobile/ (e.g. "./brands/ACME")
 */
function applyBrand(config, brand, dir) {
  const rel = f => './' + path.posix.join(dir.replace(/^\.\//, ''), f)
  const icon = rel(brand.assets.icon)
  const splash = rel(brand.assets.splash)
  const name = brand.name
  const swapName = s => (typeof s === 'string' ? s.replace(/WABEK/g, name) : s)

  const infoPlist = {}
  for (const [k, v] of Object.entries((config.ios && config.ios.infoPlist) || {})) infoPlist[k] = swapName(v)

  const plugins = (config.plugins || []).map(p => {
    if (Array.isArray(p) && p[0] === 'expo-splash-screen') return ['expo-splash-screen', { ...p[1], image: splash, backgroundColor: brand.colors.background }]
    if (Array.isArray(p) && p[0] === 'expo-notifications') return ['expo-notifications', { ...p[1], color: brand.colors.primary }]
    return p
  })

  const android = { ...config.android, package: brand.android.package, icon }
  // Adaptive icon: the launch logo on the brand background (the WABEK layers are not reused).
  android.adaptiveIcon = { backgroundColor: brand.colors.background, foregroundImage: splash }

  return {
    ...config,
    name,
    slug: brand.slug,
    scheme: brand.scheme,
    icon,
    backgroundColor: brand.colors.background,
    ios: {
      ...config.ios,
      bundleIdentifier: brand.ios.bundleIdentifier,
      ...(brand.ios.appleTeamId ? { appleTeamId: brand.ios.appleTeamId } : {}),
      infoPlist,
    },
    android,
    web: { ...config.web, favicon: icon },
    plugins,
    extra: {
      ...config.extra,
      apiUrl: brand.api.baseUrl.replace(/\/+$/, ''),
      brand: {
        key: brand.key,
        name,
        shortName: brand.shortName || name,
        colors: brand.colors,
        resellerId: (brand.api && brand.api.resellerId) || null,
        supportEmail: (brand.store && brand.store.supportEmail) || null,
        privacyUrl: (brand.store && brand.store.privacyUrl) || null,
        features: { iap: !!(brand.features && brand.features.iap) },
      },
    },
  }
}

module.exports = { applyBrand }
