import Head from 'next/head'
import { DEFAULT_OG_IMAGE, normalizeSeoConfig } from '@/lib/seo/config'
import { breadcrumbLd, jsonLdText, techArticleLd } from '@/lib/seo/head'
import { useSeo } from '@/components/seo/SeoContext'
import { SITE_URL, docsHref, type DocsLang } from './lib/manifest'
import { docsStrings } from './lib/strings'

export interface DocsSeoProps {
  lang: DocsLang
  slug: string | null
  title: string
  description: string
  /** Breadcrumb trail after "Docs" (for JSON-LD). */
  trail?: { name: string; slug: string | null }[]
  /** Last content change (from getStaticProps). */
  modified?: string | null
}

/** Docs are statically generated: the organisation details come from the code defaults. */
const CONFIG = normalizeSeoConfig({}, SITE_URL)

export default function DocsSeo({ lang, slug, title, description, trail = [], modified }: DocsSeoProps) {
  const s = docsStrings(lang)
  // The files are built once: the "Index site" switch reaches them through the header
  // middleware.ts adds, and through this tag once the settings have loaded.
  const { config } = useSeo()
  const url = SITE_URL + docsHref(lang, slug)
  // API reference pages share their name with a guide ("Email marketing"): mark them so titles stay unique.
  const name = slug && slug.startsWith('api/') && !/\bAPI\b/.test(title) ? `${title} (API)` : title
  const fullTitle = slug ? `${name} · ${s.docsTitle}` : s.docsTitle
  const crumbs = [{ name: s.docs, slug: null as string | null }, ...trail]
  const image = SITE_URL + DEFAULT_OG_IMAGE[lang]
  const ld = [
    breadcrumbLd(CONFIG, crumbs.map(c => ({ name: c.name, path: docsHref(lang, c.slug) })), null),
    ...(slug ? [techArticleLd(CONFIG, url, lang, title, description, modified || undefined, trail[0]?.name)] : []),
  ]
  return (
    <Head>
      <title>{fullTitle}</title>
      <meta key="description" name="description" content={description} />
      <meta key="robots" name="robots" content={config.indexSite ? 'index, follow, max-image-preview:large, max-snippet:-1' : 'noindex, follow'} />
      <link key="canonical" rel="canonical" href={url} />
      <link key="alt-ar" rel="alternate" hrefLang="ar" href={SITE_URL + docsHref('ar', slug)} />
      <link key="alt-en" rel="alternate" hrefLang="en" href={SITE_URL + docsHref('en', slug)} />
      <link key="alt-default" rel="alternate" hrefLang="x-default" href={SITE_URL + docsHref('ar', slug)} />
      <meta key="og:type" property="og:type" content={slug ? 'article' : 'website'} />
      <meta key="og:site_name" property="og:site_name" content="WABEK" />
      <meta key="og:title" property="og:title" content={fullTitle} />
      <meta key="og:description" property="og:description" content={description} />
      <meta key="og:url" property="og:url" content={url} />
      <meta key="og:locale" property="og:locale" content={lang === 'ar' ? 'ar_AR' : 'en_US'} />
      <meta key="og:locale:alternate" property="og:locale:alternate" content={lang === 'ar' ? 'en_US' : 'ar_AR'} />
      <meta key="og:image" property="og:image" content={image} />
      <meta key="og:image:type" property="og:image:type" content="image/jpeg" />
      <meta key="og:image:width" property="og:image:width" content="1200" />
      <meta key="og:image:height" property="og:image:height" content="630" />
      <meta key="og:image:alt" property="og:image:alt" content={fullTitle} />
      {slug && modified && <meta key="article:modified_time" property="article:modified_time" content={modified} />}
      <meta key="twitter:card" name="twitter:card" content="summary_large_image" />
      <meta key="twitter:title" name="twitter:title" content={fullTitle} />
      <meta key="twitter:description" name="twitter:description" content={description} />
      <meta key="twitter:image" name="twitter:image" content={image} />
      {ld.map((v, i) => <script key={'docs-ld-' + i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(v) }} />)}
    </Head>
  )
}
