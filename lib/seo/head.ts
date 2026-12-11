/**
 * Pure <head> builder for public pages: title, description, canonical,
 * robots, hreflang alternates, Open Graph, Twitter card and JSON-LD.
 * Rendered by components/seo/PageSeo; kept free of React so it can be
 * unit-checked and reused (e.g. by the admin preview API).
 */
import {
  DEFAULT_OG_IMAGE, DEFAULT_SEO_LANG, OG_LOCALE, SEO_LANGS, absUrl, applyTitleTemplate, langUrl, titleTemplateFor,
  type PublicSeoConfig, type SeoLang,
} from './config'

export type JsonLd = Record<string, unknown>

export interface Breadcrumb { name: string; path: string }
export interface FaqItem { q: string; a: string }
export interface OfferInput { name: string; price: number; currency?: string; description?: string; yearly?: boolean }
export interface ArticleInput { published?: string; modified?: string; section?: string; image?: string }
export interface MobileAppInput { os: 'iOS' | 'Android'; url: string }

export interface PageHeadInput {
  config: PublicSeoConfig
  /** Path of the page without query (e.g. /blog/my-post). */
  path: string
  /** Language named in the URL (`?lang=`), null for the bare URL. */
  urlLang: SeoLang | null
  /** Language the page content is rendered in. */
  lang: SeoLang
  /** Page name; the title template is applied to it. */
  title?: string
  /** Full title, used as is (homepage). */
  absoluteTitle?: string
  description?: string
  image?: string
  imageAlt?: string
  type?: 'website' | 'article'
  noindex?: boolean
  /**
   * Set false for pages that exist in one language only, or list the
   * languages the page really exists in (e.g. a blog post whose other
   * translations are summaries).
   */
  alternates?: boolean | SeoLang[]
  breadcrumbs?: Breadcrumb[]
  faq?: FaqItem[]
  article?: ArticleInput
  offers?: OfferInput[]
  /** Homepage: Organization + WebSite + custom admin schemas. */
  home?: boolean
  /** Store links of the mobile app (MobileApplication schema, WABEK's own site only). */
  mobileApps?: MobileAppInput[]
  jsonLd?: JsonLd[]
}

export interface HeadModel {
  title: string
  description: string
  canonical: string
  robots: string
  alternates: { hrefLang: string; href: string }[]
  meta: { key: string; name?: string; property?: string; content: string }[]
  jsonLd: JsonLd[]
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

/** Share-size (1200×630) version of an image URL when the host can resize it (Unsplash covers of blog posts). */
export function shareImageUrl(u: string): string {
  if (!/^https:\/\/images\.unsplash\.com\//.test(u)) return u
  try {
    const x = new URL(u)
    x.searchParams.set('w', '1200'); x.searchParams.set('h', '630'); x.searchParams.set('fit', 'crop'); x.searchParams.set('q', '80')
    return x.toString()
  } catch { return u }
}

export function organizationLd(c: PublicSeoConfig): JsonLd {
  const o = c.organization
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': c.siteUrl + '/#organization',
    name: o.name,
    ...(o.legalName && o.legalName !== o.name ? { legalName: o.legalName } : {}),
    url: c.siteUrl,
    logo: absUrl(c.siteUrl, o.logo),
    ...(o.sameAs.length ? { sameAs: o.sameAs } : {}),
    ...(o.email || o.phone ? {
      contactPoint: {
        '@type': 'ContactPoint',
        contactType: 'customer support',
        ...(o.email ? { email: o.email } : {}),
        ...(o.phone ? { telephone: o.phone } : {}),
        availableLanguage: ['Arabic', 'English', 'French', 'Turkish'],
      },
    } : {}),
  }
}

/** The site has no URL-addressable search, so no SearchAction is declared. */
export function websiteLd(c: PublicSeoConfig, lang: SeoLang): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': c.siteUrl + '/#website',
    name: c.siteName,
    url: c.siteUrl,
    inLanguage: [...SEO_LANGS],
    publisher: { '@id': c.siteUrl + '/#organization' },
    ...(c.defaults[lang].description ? { description: c.defaults[lang].description } : {}),
  }
}

export function softwareLd(c: PublicSeoConfig, url: string, description: string, offers: OfferInput[] | undefined): JsonLd {
  const valid = (offers || []).filter(o => Number.isFinite(o.price) && o.price >= 0)
  const ld: JsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: c.siteName,
    url,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web, Android, iOS',
    ...(description ? { description } : {}),
    publisher: { '@id': c.siteUrl + '/#organization' },
  }
  if (valid.length) {
    ld.offers = valid.map(o => ({
      '@type': 'Offer',
      name: o.name,
      price: o.price.toFixed(2),
      priceCurrency: (o.currency || 'USD').toUpperCase(),
      url,
      availability: 'https://schema.org/InStock',
      ...(o.price > 0 ? {
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: o.price.toFixed(2),
          priceCurrency: (o.currency || 'USD').toUpperCase(),
          unitCode: o.yearly ? 'ANN' : 'MON',
          referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitCode: o.yearly ? 'ANN' : 'MON' },
        },
      } : {}),
      ...(o.description ? { description: clip(plain(o.description), 200) } : {}),
    }))
  }
  return ld
}

/** One MobileApplication per store listing (free download; no ratings). */
export function mobileAppLd(c: PublicSeoConfig, apps: MobileAppInput[], description: string): JsonLd[] {
  return apps.map(a => ({
    '@context': 'https://schema.org',
    '@type': 'MobileApplication',
    name: c.siteName,
    operatingSystem: a.os,
    applicationCategory: 'BusinessApplication',
    url: a.url,
    installUrl: a.url,
    ...(description ? { description } : {}),
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    publisher: { '@id': c.siteUrl + '/#organization' },
  }))
}

/** Documentation page (docs site). */
export function techArticleLd(c: PublicSeoConfig, url: string, lang: string, title: string, description: string, modified?: string, section?: string): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    headline: clip(title, 110),
    ...(description ? { description } : {}),
    inLanguage: lang,
    ...(modified ? { dateModified: modified } : {}),
    ...(section ? { articleSection: section } : {}),
    author: { '@type': 'Organization', name: c.organization.name, url: c.siteUrl },
    publisher: {
      '@type': 'Organization',
      name: c.organization.name,
      logo: { '@type': 'ImageObject', url: absUrl(c.siteUrl, c.organization.logo) },
    },
  }
}

export function breadcrumbLd(c: PublicSeoConfig, items: Breadcrumb[], urlLang: SeoLang | null): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((b, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: b.name,
      item: langUrl(c.siteUrl, b.path, urlLang),
    })),
  }
}

export function faqLd(items: FaqItem[]): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.filter(f => f.q && f.a).map(f => ({
      '@type': 'Question',
      name: plain(f.q),
      acceptedAnswer: { '@type': 'Answer', text: plain(f.a) },
    })),
  }
}

export function articleLd(c: PublicSeoConfig, url: string, lang: SeoLang, title: string, description: string, a: ArticleInput): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    headline: clip(title, 110),
    description,
    inLanguage: lang,
    ...(a.image ? { image: [absUrl(c.siteUrl, a.image)] } : {}),
    ...(a.published ? { datePublished: a.published } : {}),
    ...(a.modified || a.published ? { dateModified: a.modified || a.published } : {}),
    ...(a.section ? { articleSection: a.section } : {}),
    author: { '@type': 'Organization', name: c.organization.name, url: c.siteUrl },
    publisher: {
      '@type': 'Organization',
      name: c.organization.name,
      logo: { '@type': 'ImageObject', url: absUrl(c.siteUrl, c.organization.logo) },
    },
  }
}

/** Offers for the SoftwareApplication schema from the plan cards shown on the page. */
export function offersFromPlans(plans: { name: string; price_monthly?: unknown; currency?: unknown; description?: unknown }[]): OfferInput[] {
  return plans.map(p => {
    const n = typeof p.price_monthly === 'number' ? p.price_monthly : parseFloat(String(p.price_monthly ?? ''))
    return {
      name: String(p.name || ''),
      price: Number.isFinite(n) ? n : NaN,
      currency: typeof p.currency === 'string' && /^[A-Za-z]{3}$/.test(p.currency) ? p.currency : 'USD',
      description: typeof p.description === 'string' ? p.description : undefined,
    }
  }).filter(o => o.name && Number.isFinite(o.price))
}

/** Custom admin schemas of these types replace the generated ones. */
function customSchemaTypes(c: PublicSeoConfig): Set<string> {
  const types = new Set<string>()
  for (const v of Object.values(c.schemas)) {
    try {
      const j = JSON.parse(v)
      for (const item of Array.isArray(j) ? j : [j]) if (item && typeof item['@type'] === 'string') types.add(item['@type'])
    } catch { /* ignored */ }
  }
  return types
}

export function buildPageHead(i: PageHeadInput): HeadModel {
  const c = i.config
  const override = c.pages[i.path] || {}
  const lang = i.lang
  const fallback = c.defaults[lang]

  // Admin override → code default for this page (lib/seo/page-meta.ts) → what the page passes → site default.
  const defaults = i.noindex ? null : c.pageDefaults?.[i.path]?.[lang] || null
  const title = override.title?.[lang]
    || defaults?.title
    || i.absoluteTitle
    || (i.title ? applyTitleTemplate(titleTemplateFor(c, lang), i.title, c.siteName) : '')
    || fallback.title
    || c.siteName
  const description = clip(override.description?.[lang] || defaults?.description || i.description || fallback.description || '', 300)

  const selfUrl = langUrl(c.siteUrl, i.path, i.urlLang)
  const canonical = override.canonical || selfUrl
  const noindex = !c.indexSite || !!override.noindex || !!i.noindex
  const robots = noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1'

  const altLangs: SeoLang[] = Array.isArray(i.alternates) ? SEO_LANGS.filter(l => (i.alternates as SeoLang[]).includes(l)) : i.alternates === false ? [] : [...SEO_LANGS]
  // x-default: the bare URL when it is one of the versions, else the first listed language.
  const xDefault = altLangs.includes(DEFAULT_SEO_LANG) ? null : altLangs[0]
  const alternates = altLangs.length < 2 || noindex ? [] : [
    ...altLangs.map(l => ({ hrefLang: l, href: langUrl(c.siteUrl, i.path, l) })),
    { hrefLang: 'x-default', href: langUrl(c.siteUrl, i.path, xDefault) },
  ]

  // Share image: page override → page image (blog cover) → admin default → built-in 1200×630 image.
  const builtIn = !(override.og_image || i.image || c.ogImage)
  const image = absUrl(c.siteUrl, override.og_image || (i.image ? shareImageUrl(i.image) : '') || c.ogImage || DEFAULT_OG_IMAGE[lang])
  const meta: HeadModel['meta'] = [
    { key: 'og:type', property: 'og:type', content: i.type || 'website' },
    { key: 'og:site_name', property: 'og:site_name', content: c.siteName },
    { key: 'og:title', property: 'og:title', content: title },
    ...(description ? [{ key: 'og:description', property: 'og:description', content: description }] : []),
    { key: 'og:url', property: 'og:url', content: canonical },
    { key: 'og:locale', property: 'og:locale', content: OG_LOCALE[lang] },
    ...altLangs.filter(l => l !== lang && altLangs.length > 1).map(l => ({ key: 'og:locale:alternate:' + l, property: 'og:locale:alternate', content: OG_LOCALE[l] })),
    ...(image ? [
      { key: 'og:image', property: 'og:image', content: image },
      ...(builtIn ? [
        { key: 'og:image:type', property: 'og:image:type', content: 'image/jpeg' },
        { key: 'og:image:width', property: 'og:image:width', content: '1200' },
        { key: 'og:image:height', property: 'og:image:height', content: '630' },
      ] : []),
      { key: 'og:image:alt', property: 'og:image:alt', content: i.imageAlt || title },
    ] : []),
    { key: 'twitter:card', name: 'twitter:card', content: c.twitterCard },
    { key: 'twitter:title', name: 'twitter:title', content: title },
    ...(description ? [{ key: 'twitter:description', name: 'twitter:description', content: description }] : []),
    ...(image ? [{ key: 'twitter:image', name: 'twitter:image', content: image }] : []),
    ...(c.twitterHandle ? [{ key: 'twitter:site', name: 'twitter:site', content: c.twitterHandle }] : []),
  ]
  if (i.type === 'article' && i.article?.published) meta.push({ key: 'article:published_time', property: 'article:published_time', content: i.article.published })
  if (i.type === 'article' && (i.article?.modified || i.article?.published)) meta.push({ key: 'article:modified_time', property: 'article:modified_time', content: (i.article.modified || i.article.published)! })

  const jsonLd: JsonLd[] = []
  const custom = customSchemaTypes(c)
  if (i.home) {
    if (!custom.has('Organization')) jsonLd.push(organizationLd(c))
    if (!custom.has('WebSite')) jsonLd.push(websiteLd(c, lang))
  }
  if (i.offers && !(i.home && custom.has('SoftwareApplication'))) jsonLd.push(softwareLd(c, selfUrl, description, i.offers))
  if (i.type === 'article' && i.article) jsonLd.push(articleLd(c, canonical, lang, override.title?.[lang] || i.title || title, description, { ...i.article, image: i.article.image || override.og_image }))
  if (i.breadcrumbs && i.breadcrumbs.length > 1) jsonLd.push(breadcrumbLd(c, i.breadcrumbs, i.urlLang))
  if (i.faq && i.faq.length && !(i.home && custom.has('FAQPage'))) jsonLd.push(faqLd(i.faq))
  if (i.mobileApps && i.mobileApps.length && !custom.has('MobileApplication')) jsonLd.push(...mobileAppLd(c, i.mobileApps, description))
  if (i.jsonLd) jsonLd.push(...i.jsonLd)
  if (i.home) {
    for (const v of Object.values(c.schemas)) {
      try { const j = JSON.parse(v); if (j && typeof j === 'object') jsonLd.push(j) } catch { /* skip */ }
    }
  }

  return { title, description, canonical, robots, alternates, meta, jsonLd }
}

/** JSON for an inline ld+json script (no `</script>` breakout). */
export const jsonLdText = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

export { DEFAULT_SEO_LANG }
