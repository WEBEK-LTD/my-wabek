/**
 * sitemap.xml builder: every public page in every language (Arabic on the
 * bare URL, en/fr/tr with ?lang=), hreflang alternates with x-default, blog
 * post dates as lastmod, cover images, and the bilingual docs.
 */
import { allDocSlugs, docsHref } from '@/components/docs/lib/manifest'
import { DEFAULT_OG_IMAGE, DEFAULT_SEO_LANG, SEO_LANGS, absUrl, langUrl, type PublicSeoConfig, type SeoLang } from './config'
import { SEO_ROUTES } from './routes'
import { shareImageUrl } from './head'
import { docsLastmod, routeLastmod } from './lastmod'
export { docsLastmod, routeLastmod }

export interface SitemapEntry {
  loc: string
  lastmod?: string
  changefreq?: string
  priority?: string
  alternates: { hreflang: string; href: string }[]
  images?: string[]
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

/** Build date (set in next.config.js), used as lastmod for pages without their own date. */
export const SITE_LASTMOD = (process.env.SEO_BUILD_DATE || '').slice(0, 10) || undefined

export function sitemapEntries(config: PublicSeoConfig): SitemapEntry[] {
  if (!config.indexSite) return []
  const out: SitemapEntry[] = []
  for (const route of SEO_ROUTES) {
    const o = config.pages[route.path]
    if (o?.noindex || o?.exclude_sitemap || o?.canonical) continue
    // Blog posts: only the languages with a full article (summaries are not announced).
    const langs: readonly SeoLang[] = route.langs && route.langs.length ? route.langs : SEO_LANGS
    const alternates = langs.length < 2 ? [] : [
      ...langs.map(l => ({ hreflang: l, href: langUrl(config.siteUrl, route.path, l) })),
      { hreflang: 'x-default', href: langUrl(config.siteUrl, route.path, langs.includes(DEFAULT_SEO_LANG) ? null : langs[0]) },
    ]
    for (const lang of langs) {
      // The page's share image: override → blog cover → admin default → built-in image of the language.
      const image = o?.og_image || (route.image ? shareImageUrl(route.image) : '') || config.ogImage || DEFAULT_OG_IMAGE[lang]
      out.push({
        loc: langUrl(config.siteUrl, route.path, lang),
        lastmod: route.lastmod || routeLastmod(route.path) || SITE_LASTMOD,
        changefreq: route.changefreq,
        priority: route.priority,
        alternates,
        images: image ? [absUrl(config.siteUrl, image)] : undefined,
      })
    }
  }
  // Documentation: /docs/… (Arabic) and /en/docs/… (English).
  for (const slug of [null, ...allDocSlugs()]) {
    const ar = config.siteUrl + docsHref('ar', slug)
    const en = config.siteUrl + docsHref('en', slug)
    const alternates = [{ hreflang: 'ar', href: ar }, { hreflang: 'en', href: en }, { hreflang: 'x-default', href: ar }]
    for (const [lang, loc] of [['ar', ar], ['en', en]] as const) {
      out.push({ loc, lastmod: docsLastmod(lang, slug) || SITE_LASTMOD, changefreq: slug ? 'monthly' : 'weekly', priority: slug ? '0.6' : '0.8', alternates })
    }
  }
  return out
}

export function sitemapXml(entries: SitemapEntry[]): string {
  const body = entries.map(e => [
    '  <url>',
    `    <loc>${esc(e.loc)}</loc>`,
    e.lastmod ? `    <lastmod>${esc(e.lastmod)}</lastmod>` : '',
    e.changefreq ? `    <changefreq>${esc(e.changefreq)}</changefreq>` : '',
    e.priority ? `    <priority>${esc(e.priority)}</priority>` : '',
    ...e.alternates.map(a => `    <xhtml:link rel="alternate" hreflang="${esc(a.hreflang)}" href="${esc(a.href)}"/>`),
    ...(e.images || []).map(src => `    <image:image><image:loc>${esc(src)}</image:loc></image:image>`),
    '  </url>',
  ].filter(Boolean).join('\n')).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${body}
</urlset>
`
}
