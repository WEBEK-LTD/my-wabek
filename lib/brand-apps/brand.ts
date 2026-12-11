// Branded app request (#124): input validation and the brand JSON the mobile
// build reads (mobile/brand/README.md documents the format; the mobile side
// validates it again in mobile/brand/schema.js). Pure.

export const STORE_OPTIONS = ['own', 'wabek'] as const
export type StoreOption = (typeof STORE_OPTIONS)[number]
export const LISTING_LANGS = ['en', 'ar'] as const
export type ListingLang = (typeof LISTING_LANGS)[number]

export interface Listing { title: string; subtitle: string; short: string; full: string; keywords: string }
export const LISTING_LIMITS: Record<keyof Listing, number> = { title: 30, subtitle: 30, short: 80, full: 4000, keywords: 100 }

export interface BrandAppInput {
  app_name: string; short_name: string | null; slug: string; scheme: string
  ios_bundle_id: string; android_package: string
  primary_color: string; accent_color: string; background_color: string
  api_base_url: string; support_email: string | null; privacy_url: string | null
  store_option: StoreOption; apple_team_id: string | null; apple_account_email: string | null
  google_developer_name: string | null; google_account_email: string | null
  listing: Partial<Record<ListingLang, Listing>>
}

export const HEX = /^#[0-9A-Fa-f]{6}$/
export const IOS_BUNDLE = /^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z][A-Za-z0-9-]*){2,}$/
export const ANDROID_PACKAGE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
/** Platform ids that stay WABEK's (a branded app never reuses them). */
export const RESERVED_IDS = ['com.webek.wabek']
const JAVA_KEYWORDS = new Set(['abstract', 'boolean', 'byte', 'case', 'catch', 'char', 'class', 'const', 'default', 'do', 'double', 'else', 'enum', 'final',
  'float', 'for', 'goto', 'if', 'import', 'int', 'interface', 'long', 'native', 'new', 'package', 'private', 'protected', 'public', 'return', 'short',
  'static', 'super', 'switch', 'this', 'throw', 'try', 'void', 'while', 'true', 'false', 'null'])

const t = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function slugify(name: string): string {
  const s = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return /^[a-z]/.test(s) ? s : `app-${s}`.slice(0, 40)
}

/** BRAND_<KEY>_* GitHub secret prefix, from the slug. */
export function brandKeyFor(slug: string): string {
  const k = slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30)
  return /^[A-Z]/.test(k) && k.length >= 3 ? k : `APP_${k}`.slice(0, 30)
}

/** Validate the form. Returns the cleaned value or the invalid field names. */
export function validateBrandApp(body: Record<string, unknown>): { ok: true; value: BrandAppInput } | { ok: false; fields: string[] } {
  const f: string[] = []
  const name = t(body.app_name, 30)
  if (name.length < 2) f.push('app_name')
  const short = t(body.short_name, 12)
  if (short && short.length < 2) f.push('short_name')
  const slug = t(body.slug, 40) || slugify(name)
  if (!/^[a-z][a-z0-9-]{2,39}$/.test(slug)) f.push('slug')
  const scheme = (t(body.scheme, 30) || slug.replace(/-/g, '')).toLowerCase()
  if (!/^[a-z][a-z0-9]{2,29}$/.test(scheme) || scheme === 'wabek') f.push('scheme')
  const ios = t(body.ios_bundle_id, 155)
  if (!IOS_BUNDLE.test(ios) || RESERVED_IDS.includes(ios.toLowerCase())) f.push('ios_bundle_id')
  const android = t(body.android_package, 155)
  if (!ANDROID_PACKAGE.test(android) || RESERVED_IDS.includes(android) || android.split('.').some(p => JAVA_KEYWORDS.has(p))) f.push('android_package')
  const colors = ['primary_color', 'accent_color', 'background_color'].map(k => {
    const v = t(body[k], 7)
    if (!HEX.test(v)) f.push(k)
    return v.toUpperCase()
  })
  const api = t(body.api_base_url, 200) || 'https://waabek.com'
  let apiOk = false
  try { const u = new URL(api); apiOk = u.protocol === 'https:' && !u.username && !u.password && (u.pathname === '/' || u.pathname === '') } catch { /* invalid */ }
  if (!apiOk) f.push('api_base_url')
  const support = t(body.support_email, 200).toLowerCase()
  if (support && !EMAIL.test(support)) f.push('support_email')
  const privacy = t(body.privacy_url, 300)
  if (privacy && !/^https:\/\/[^\s]+$/.test(privacy)) f.push('privacy_url')
  const store = (STORE_OPTIONS as readonly string[]).includes(String(body.store_option)) ? (body.store_option as StoreOption) : null
  if (!store) f.push('store_option')
  const team = t(body.apple_team_id, 10).toUpperCase()
  const appleEmail = t(body.apple_account_email, 200).toLowerCase()
  const gName = t(body.google_developer_name, 100)
  const gEmail = t(body.google_account_email, 200).toLowerCase()
  if (store === 'own') {
    if (!/^[A-Z0-9]{10}$/.test(team)) f.push('apple_team_id')
    if (!EMAIL.test(appleEmail)) f.push('apple_account_email')
    if (!gName) f.push('google_developer_name')
    if (!EMAIL.test(gEmail)) f.push('google_account_email')
  }
  const listing: Partial<Record<ListingLang, Listing>> = {}
  const rawListing = (body.listing && typeof body.listing === 'object' ? body.listing : {}) as Record<string, Record<string, unknown>>
  for (const lang of LISTING_LANGS) {
    const l = rawListing[lang]
    if (!l || typeof l !== 'object') continue
    const v = Object.fromEntries((Object.keys(LISTING_LIMITS) as (keyof Listing)[]).map(k => [k, t(l[k], LISTING_LIMITS[k])])) as unknown as Listing
    if (Object.values(v).some(Boolean)) listing[lang] = v
  }
  if (!listing.en?.title && !listing.ar?.title) f.push('listing')
  if (f.length) return { ok: false, fields: f }
  return {
    ok: true,
    value: {
      app_name: name, short_name: short || null, slug, scheme, ios_bundle_id: ios, android_package: android,
      primary_color: colors[0], accent_color: colors[1], background_color: colors[2], api_base_url: api.replace(/\/+$/, ''),
      support_email: support || null, privacy_url: privacy || null, store_option: store!,
      apple_team_id: store === 'own' ? team : null, apple_account_email: store === 'own' ? appleEmail : null,
      google_developer_name: store === 'own' ? gName : null, google_account_email: store === 'own' ? gEmail : null, listing,
    },
  }
}

/** Fields required before the reseller can submit (icon + splash uploaded, form valid). */
export function readyToSubmit(row: { icon_path?: string | null; splash_path?: string | null }): ('icon' | 'splash')[] {
  const missing: ('icon' | 'splash')[] = []
  if (!row.icon_path) missing.push('icon')
  if (!row.splash_path) missing.push('splash')
  return missing
}

/** The brand JSON for mobile/brands/<key>/brand.json (schema 1). */
export function brandJson(row: BrandAppInput & { brand_key: string; user_id: string }) {
  const k = row.brand_key
  return {
    schema: 1,
    key: k,
    name: row.app_name,
    shortName: row.short_name || row.app_name,
    slug: row.slug,
    scheme: row.scheme,
    ios: { bundleIdentifier: row.ios_bundle_id, appleTeamId: row.store_option === 'own' ? row.apple_team_id : null },
    android: { package: row.android_package },
    colors: { primary: row.primary_color, accent: row.accent_color, background: row.background_color },
    assets: { icon: 'icon.png', splash: 'splash.png' },
    api: { baseUrl: row.api_base_url, resellerId: row.user_id },
    // Names of the GitHub Actions secrets the build reads (values never leave GitHub).
    push: {
      googleServicesSecret: `BRAND_${k}_GOOGLE_SERVICES_JSON`,
      apnsKeySecret: row.store_option === 'own' ? `BRAND_${k}_APNS_KEY_P8` : 'APNS_KEY',
    },
    signing: row.store_option === 'own'
      ? { android: `BRAND_${k}_ANDROID_KEYSTORE_BASE64`, ascKey: `BRAND_${k}_ASC_KEY_P8`, playServiceAccount: `BRAND_${k}_PLAY_SERVICE_ACCOUNT_JSON` }
      : { android: `BRAND_${k}_ANDROID_KEYSTORE_BASE64`, ascKey: 'ASC_KEY_P8', playServiceAccount: 'PLAY_SERVICE_ACCOUNT_JSON' },
    store: { option: row.store_option, supportEmail: row.support_email, privacyUrl: row.privacy_url, listing: row.listing },
    features: { iap: false },
  }
}
export type BrandJson = ReturnType<typeof brandJson>
