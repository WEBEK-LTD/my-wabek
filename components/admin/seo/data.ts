// SEO reference data for the admin SEO manager.
import { SEO_ROUTES, type SeoRoute } from '@/lib/seo/routes'
import { SITE_DEFAULTS } from '@/lib/seo/site-defaults'
import { NEW_FOCUS_KW } from '@/lib/seo/keywords'

export type PublicPage = SeoRoute

/** Every public page (same list as sitemap.xml). */
export const PUBLIC_PAGES: PublicPage[] = SEO_ROUTES

/** Types the AI assistant can write. */
export const SCHEMA_TYPES = ['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage', 'Article', 'BreadcrumbList', 'Product', 'HowTo', 'LocalBusiness', 'WebPage']

export const SCHEMA_TEMPLATES: Record<string, string> = {
  Organization: `{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "WABEK",
  "legalName": "WEBEK LTD",
  "url": "https://waabek.com",
  "logo": "https://waabek.com/brand/logo-mark-512.png",
  "sameAs": [],
  "contactPoint": {
    "@type": "ContactPoint",
    "contactType": "customer support",
    "availableLanguage": ["English", "Arabic", "French", "Turkish"]
  }
}`,
  SoftwareApplication: `{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "name": "WABEK",
  "applicationCategory": "BusinessApplication",
  "offers": {
    "@type": "Offer",
    "price": "0",
    "priceCurrency": "USD"
  },
  "operatingSystem": "Web"
}`,
  WebSite: `{
  "@context": "https://schema.org",
  "@type": "WebSite",
  "name": "WABEK",
  "url": "https://waabek.com",
  "inLanguage": ["ar", "en", "fr", "tr"]
}`,
  FAQPage: `{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [{
    "@type": "Question",
    "name": "What is WABEK?",
    "acceptedAnswer": {
      "@type": "Answer",
      "text": "WABEK is a WhatsApp-first CRM: team inbox, campaigns, deals, orders, support tickets, bookings, AI and automation."
    }
  }]
}`,
}

export const DEFAULT_FORM = {
  // Fallbacks only: each language has its own default title/description (i18n, else lib/seo/page-meta).
  site_title: SITE_DEFAULTS.en.title,
  title_template: '%page% | WABEK',
  site_description: SITE_DEFAULTS.en.description,
  focus_kw: NEW_FOCUS_KW,
  canonical: 'https://waabek.com',
  // Empty = the built-in 1200×630 share image of each language (public/og).
  og_image: '',
  twitter_card: 'summary_large_image',
  gtm_id: '',
  clarity_id: '',
  consent_mode: 'none',
  org_name: 'WABEK',
  org_legal_name: 'WEBEK LTD',
  org_logo: '',
  org_same_as: '',
  org_email: 'support@waabek.com',
  org_phone: '',
  i18n: { ar: { title: '', description: '', template: '' }, en: { title: '', description: '', template: '' }, fr: { title: '', description: '', template: '' }, tr: { title: '', description: '', template: '' } } as Record<string, { title: string; description: string; template?: string }>,
  twitter_handle: '@waabek',
  ga_id: '',
  gsc_verify: '',
  fb_pixel: '',
  hotjar_id: '',
  // Empty = the default (lib/seo/config defaultRobotsTxt), shown in the editor as a placeholder.
  robots_txt: '',
  custom_head: '',
  redirect_www: true,
  force_https: true,
  index_site: true,
}
