// SEO reference data for the admin SEO manager.
import { SEO_ROUTES, type SeoRoute } from '@/lib/seo/routes'

export type PublicPage = SeoRoute

/** Every public page (same list as sitemap.xml). */
export const PUBLIC_PAGES: PublicPage[] = SEO_ROUTES

/** Keyword targets. Volume/difficulty are manual estimates, not live data. */
export const KEYWORD_DATA = [
  { kw: 'WhatsApp automation platform', vol: 4400, diff: 42, page: '/' },
  { kw: 'WhatsApp business automation', vol: 3600, diff: 38, page: '/' },
  { kw: 'automate WhatsApp messages', vol: 2900, diff: 35, page: '/' },
  { kw: 'WhatsApp chatbot builder', vol: 2400, diff: 45, page: '/features' },
  { kw: 'WhatsApp bulk messaging', vol: 3600, diff: 40, page: '/features' },
  { kw: 'WhatsApp AI auto reply', vol: 1900, diff: 33, page: '/features' },
  { kw: 'WhatsApp team inbox', vol: 720, diff: 28, page: '/features' },
  { kw: 'WhatsApp automation pricing', vol: 880, diff: 30, page: '/pricing' },
  { kw: 'WhatsApp business API cost', vol: 1300, diff: 36, page: '/pricing' },
  { kw: 'WhatsApp automation guide 2026', vol: 2200, diff: 25, page: '/blog' },
  { kw: 'how to automate WhatsApp', vol: 1800, diff: 28, page: '/blog' },
  { kw: 'Wix WhatsApp integration', vol: 1100, diff: 22, page: '/integrations' },
  { kw: 'WordPress WhatsApp plugin', vol: 2800, diff: 32, page: '/integrations' },
  { kw: 'WHMCS WhatsApp notifications', vol: 590, diff: 18, page: '/integrations' },
  { kw: 'WhatsApp reseller business', vol: 480, diff: 20, page: '/blog' },
]

export const LONGTAIL = [
  'how to send bulk whatsapp messages without ban',
  'whatsapp business chatbot free',
  'whatsapp automation for woocommerce',
  'whatsapp otp verification integration',
  'best whatsapp marketing tool 2026',
  'whatsapp cloud api tutorial',
  'white label whatsapp platform',
  'whmcs whatsapp notifications setup',
  'whatsapp abandoned cart recovery',
  'zapier whatsapp integration',
]

export const SCHEMA_TEMPLATES: Record<string, string> = {
  Organization: `{
  "@context": "https://schema.org",
  "@type": "Organization",
  "name": "WABEK",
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
      "text": "WABEK is an all-in-one WhatsApp Business platform..."
    }
  }]
}`,
}

export const DEFAULT_TRACKING = [
  { kw: 'WhatsApp automation platform', target: '/', tracked: true },
  { kw: 'WhatsApp chatbot builder', target: '/features', tracked: true },
  { kw: 'WhatsApp bulk messaging', target: '/features', tracked: true },
  { kw: 'WhatsApp automation pricing', target: '/pricing', tracked: true },
  { kw: 'WordPress WhatsApp plugin', target: '/integrations', tracked: true },
  { kw: 'WHMCS WhatsApp notifications', target: '/integrations', tracked: true },
]

/** Competitor seed list. Figures are rough manual estimates (labelled as such in the UI). */
export const DEFAULT_COMPETITORS = [
  { domain: 'wati.io', name: 'WATI', da: 42, traffic: 85000, keywords: 1200, backlinks: 3400 },
  { domain: 'respond.io', name: 'Respond.io', da: 55, traffic: 210000, keywords: 3800, backlinks: 8900 },
  { domain: 'manychat.com', name: 'ManyChat', da: 68, traffic: 980000, keywords: 12000, backlinks: 42000 },
  { domain: 'twilio.com', name: 'Twilio', da: 88, traffic: 5200000, keywords: 85000, backlinks: 320000 },
]

export const DEFAULT_FORM = {
  site_title: 'WABEK — WhatsApp Business Automation Platform',
  title_template: '%page% | WABEK',
  site_description: 'Send bulk campaigns, build AI chatbots, manage a shared team inbox, and automate WhatsApp messages. Integrates with Wix, WordPress, WHMCS and more.',
  focus_kw: 'WhatsApp automation, WhatsApp business platform, WhatsApp chatbot',
  canonical: 'https://waabek.com',
  og_image: '',
  twitter_card: 'summary_large_image',
  gtm_id: '',
  clarity_id: '',
  consent_mode: 'none',
  org_name: '',
  org_logo: '',
  org_same_as: '',
  org_email: '',
  org_phone: '',
  i18n: { ar: { title: '', description: '' }, en: { title: '', description: '' }, fr: { title: '', description: '' }, tr: { title: '', description: '' } } as Record<string, { title: string; description: string }>,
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
