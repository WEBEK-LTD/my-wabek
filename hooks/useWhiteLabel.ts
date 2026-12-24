import { useState, useEffect, useMemo } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { useAuthStore } from '@/lib/store'

interface WhiteLabelSettings {
  brand_name?: string
  brand_logo?: string
  brand_color?: string
  brand_secondary_color?: string
  custom_domain?: string
  favicon_url?: string
  support_email?: string
  support_whatsapp?: string
  hide_powered_by?: boolean
  custom_css?: string
  custom_footer?: string
}

/** Official WABEK brand assets (the only logo). */
export const BRAND_ASSETS = {
  mark: '/brand/logo-mark.png',
  mark512: '/brand/logo-mark-512.png',
  favicon: '/brand/favicon-32.png',
  appleTouch: '/brand/apple-touch-icon.png',
  name: 'WABEK',
} as const

/**
 * The previous default logo lived on Cloudinary and is still stored in some
 * system settings rows. Treat it (and empty values) as "no override" so the
 * official /brand assets are used instead.
 */
export function isLegacyBrandAsset(url?: string | null): boolean {
  if (!url) return true
  return /res\.cloudinary\.com\/dkl7ntpgw\//.test(url)
}

/** Returns a tenant override URL, or null when the default brand should be used. */
export function brandOverride(url?: string | null): string | null {
  return isLegacyBrandAsset(url) ? null : (url as string)
}

const MAIN_DOMAINS = ['waabek.com', 'www.waabek.com', 'localhost', '127.0.0.1']

function hexToRgb(hex?: string | null): [number, number, number] | null {
  if (!hex || !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex)) return null
  let h = hex.slice(1)
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  const n = parseInt(h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function luminance([r, g, b]: [number, number, number]): number {
  const f = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

/**
 * CSS for a white-label domain's brand colours (theme variables in
 * styles/globals.css): the primary colour drives buttons, accents and focus
 * rings; the background colour is the page background in the light theme
 * (only when it is light enough for the dark text).
 */
export function brandThemeCss(primary?: string | null, background?: string | null): string | null {
  const p = hexToRgb(primary)
  const bg = hexToRgb(background)
  const out: string[] = []
  if (p) {
    out.push(`:root{--brand-teal:${p.join(' ')};--brand-500:${primary};}`)
    out.push(`.bg-brand-gradient,.bg-brand-gradient-x,.bg-brand-gradient-soft{background-image:linear-gradient(135deg,${primary},${primary})!important;}`)
  }
  if (bg && luminance(bg) > 0.75) out.push(`html:not(.dark):not([data-theme='dark']){--bg:${bg.join(' ')};}`)
  return out.length ? out.join('\n') : null
}

export function useWhiteLabel() {
  const user = useAuthStore(s => s.user)

  // Safe client-side domain detection
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])

  const onMain = useMemo(() => {
    if (!mounted || typeof window === 'undefined') return true
    const host = window.location.hostname
    return MAIN_DOMAINS.some(d => host === d || host.endsWith('netlify.app'))
  }, [mounted])

  // For users on custom domain: fetch their WL settings
  const { data: userWL } = useQuery(
    'white-label',
    () => axios.get('/api/white-label').then(r => r.data),
    { enabled: !!user && mounted && !onMain, staleTime: 60000, retry: false }
  )

  // Always fetch domain-level brand settings
  const { data: domainWL } = useQuery(
    'white-label-public',
    () => {
      const host = window.location.hostname
      // Cacheable (the API sets Cache-Control): no cache-busting parameter.
      return axios.get(`/api/white-label/public?domain=${encodeURIComponent(host)}`).then(r => r.data)
    },
    { enabled: mounted, staleTime: 300000, retry: false }
  )

  // On a custom domain the domain's branding applies to everyone signed in
  // there (the owner and their clients); the owner's own settings are only a
  // fallback while the domain's public settings are not served yet.
  const settings: WhiteLabelSettings = useMemo(() => {
    if (onMain) return domainWL?.settings || {}
    const own = user && userWL?.settings && Object.keys(userWL.settings).length ? userWL.settings : null
    return domainWL?.settings || own || {}
  }, [onMain, user, userWL, domainWL])

  const customLogo = brandOverride(settings.brand_logo)
  const customFavicon = brandOverride(settings.favicon_url)

  return {
    /** The name to show. Also set on the platform's own domain (Admin → Branding):
     *  to know whether this is a reseller's site, use `isWhiteLabel`. */
    brandName:           settings.brand_name || null,
    brandColor:          settings.brand_color || '#12B5BE',
    /** Always a usable logo URL: tenant override or the official mark. */
    brandLogo:           customLogo || BRAND_ASSETS.mark,
    /** Tenant logo override only (null = use the official WABEK mark). */
    customLogo,
    brandSecondaryColor: settings.brand_secondary_color || '#04282C',
    favIcon:             customFavicon,
    hidePoweredBy:       settings.hide_powered_by || false,
    customCss:           settings.custom_css || null,
    customFooter:        settings.custom_footer || null,
    supportEmail:        settings.support_email || null,
    supportWhatsApp:     settings.support_whatsapp || null,
    /** Signed in on a custom (white-label) domain, not the platform's own. */
    isCustomDomain:      !onMain,
    /** Brand colours as theme CSS — custom (white-label) domains only. */
    themeCss:            onMain ? null : brandThemeCss(settings.brand_color, settings.brand_secondary_color),
    /** A reseller's own site: the WABEK apps and partners are not mentioned. */
    isWhiteLabel:        !onMain && !!settings.brand_name,
    settings,
    wl: settings,
  }
}
