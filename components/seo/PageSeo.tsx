import React from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { useT } from '@/lib/i18n-local'
import { DEFAULT_SEO_LANG, isSeoLang, urlQueryLang, type SeoLang } from '@/lib/seo/config'
import { buildPageHead, jsonLdText, type ArticleInput, type Breadcrumb, type FaqItem, type JsonLd, type MobileAppInput, type OfferInput } from '@/lib/seo/head'
import messages from '@/locales/public/seo'
import { useSeo } from './SeoContext'

export interface PageSeoProps {
  /** Page name: the admin title template is applied ("Pricing | WABEK"). */
  title?: string
  /** Full title used as is (homepage). */
  absoluteTitle?: string
  description?: string
  image?: string
  imageAlt?: string
  type?: 'website' | 'article'
  noindex?: boolean
  /** Trail after "Home" for the BreadcrumbList (the last item is this page). */
  crumbs?: Breadcrumb[]
  faq?: FaqItem[]
  article?: ArticleInput
  offers?: OfferInput[]
  home?: boolean
  /** Store listings of the mobile app (MobileApplication JSON-LD). */
  mobileApps?: MobileAppInput[]
  jsonLd?: JsonLd[]
  /** hreflang alternates: false = none, or only these languages (default: all). */
  alternates?: boolean | SeoLang[]
}

/**
 * <head> of a public page: title (admin template / per-page override),
 * description, canonical, robots, hreflang (ar on the bare URL, en/fr/tr via
 * ?lang=, x-default), Open Graph, Twitter card and JSON-LD. Uses the SEO
 * settings the page was server-rendered with (see withSeo).
 */
export function PageSeo({ crumbs, ...props }: PageSeoProps) {
  const router = useRouter()
  const { config, page } = useSeo()
  const { t, lang: uiLang } = useT(messages)
  const path = (router.asPath || '/').split(/[?#]/)[0] || '/'
  const urlLang = urlQueryLang(router.asPath) ?? page?.urlLang ?? null
  const lang = isSeoLang(uiLang) ? uiLang : DEFAULT_SEO_LANG

  const head = buildPageHead({
    ...props,
    config,
    path,
    urlLang,
    lang,
    breadcrumbs: crumbs && crumbs.length ? [{ name: t('crumb_home'), path: '/' }, ...crumbs] : undefined,
  })

  return (
    <Head>
      <title key="title">{head.title}</title>
      {head.description && <meta key="description" name="description" content={head.description} />}
      <meta key="robots" name="robots" content={head.robots} />
      <link key="canonical" rel="canonical" href={head.canonical} />
      {head.alternates.map(a => <link key={'alt-' + a.hrefLang} rel="alternate" hrefLang={a.hrefLang} href={a.href} />)}
      {head.meta.map(m => (m.property
        ? <meta key={m.key} property={m.property} content={m.content} />
        : <meta key={m.key} name={m.name} content={m.content} />))}
      {head.jsonLd.map((ld, i) => (
        <script key={'ld-' + i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdText(ld) }} />
      ))}
    </Head>
  )
}

export default PageSeo
