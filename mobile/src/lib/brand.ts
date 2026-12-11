// White-label build info (#124): set by app.config.js from brands/<KEY>/brand.json
// when the app is built with WABEK_BRAND. The default WABEK build has no `extra.brand`
// and every value below falls back to WABEK's own.
import Constants from 'expo-constants'

export interface BrandInfo {
  key: string; name: string; shortName: string
  colors: { primary: string; accent: string; background: string }
  resellerId: string | null; supportEmail: string | null; privacyUrl: string | null
  features: { iap: boolean }
}

const raw = (Constants.expoConfig?.extra as { brand?: BrandInfo } | undefined)?.brand

/** The reseller's brand in a white-label build, null in the WABEK app. */
export const BRAND: BrandInfo | null = raw && typeof raw.name === 'string' && raw.colors ? raw : null
export const IS_WHITE_LABEL = !!BRAND
/** The app's display name ("WABEK" in the default build). */
export const APP_NAME = BRAND?.name || 'WABEK'

/** Replace the product name in user-facing text (no-op in the WABEK app). */
export function branded(s: string): string {
  return BRAND ? s.replace(/WABEK/g, BRAND.name) : s
}
