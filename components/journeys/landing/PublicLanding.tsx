// Public landing page / link-in-bio (server-rendered for SEO and fast first paint).
import { useEffect } from 'react'
import type { GetServerSideProps } from 'next'
import Head from 'next/head'
import { translate } from '@/lib/i18n-local'
import messages from '@/locales/public/landing'
import { PageView, type ViewPage } from './PageView'

export interface PublicProps { page: (ViewPage & { slug: string; seo: { title: string; description: string; image_url: string; noindex: boolean } }) | null; url: string; lang: string }

const utmOf = () => {
  try {
    const q = new URLSearchParams(window.location.search)
    const out: Record<string, string> = {}
    for (const k of ['source', 'medium', 'campaign', 'content', 'term']) { const v = q.get(`utm_${k}`); if (v) out[k] = v.slice(0, 100) }
    return out
  } catch { return {} }
}

export function PublicLanding({ page, url, lang }: PublicProps) {
  const kindPath = page?.kind === 'bio' ? 'bio' : 'p'
  const api = page ? `/api/public/landing/${kindPath}/${page.slug}` : ''
  useEffect(() => {
    if (!page) return
    // The page's own language and direction (the visitor's app language must not flip it).
    document.documentElement.lang = page.language
    document.documentElement.dir = page.language === 'ar' ? 'rtl' : 'ltr'
    document.documentElement.removeAttribute('data-lang-pending')
    const body = JSON.stringify({ event: 'view', referrer: document.referrer || undefined, utm: utmOf() })
    if (navigator.sendBeacon) navigator.sendBeacon(`${api}/event`, new Blob([body], { type: 'application/json' }))
    else fetch(`${api}/event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
  }, [page, api])

  if (!page) {
    const t = (k: keyof typeof messages.en) => translate(messages, lang, k)
    return (
      <>
        <Head><title>{t('not_found')}</title><meta name="robots" content="noindex" /></Head>
        <main dir={lang === 'ar' ? 'rtl' : 'ltr'} className="flex min-h-screen flex-col items-center justify-center gap-2 bg-[#F5F8F8] p-6 text-center text-[#0F2326]">
          <h1 className="text-2xl font-bold">{t('not_found')}</h1>
          <p className="max-w-sm text-sm text-[#5A6D70]">{t('not_found_desc')}</p>
        </main>
      </>
    )
  }
  const title = page.seo.title || page.title
  return (
    <>
      <Head>
        <title>{title}</title>
        {page.seo.description && <meta name="description" content={page.seo.description} />}
        <meta name="robots" content={page.seo.noindex ? 'noindex,nofollow' : 'index,follow'} />
        <link rel="canonical" href={url} />
        <meta property="og:type" content="website" />
        <meta property="og:title" content={title} />
        <meta property="og:url" content={url} />
        {page.seo.description && <meta property="og:description" content={page.seo.description} />}
        {page.seo.image_url && <meta property="og:image" content={page.seo.image_url} />}
        <meta name="twitter:card" content={page.seo.image_url ? 'summary_large_image' : 'summary'} />
        <meta name="theme-color" content={page.theme.color} />
      </Head>
      <PageView page={page} mode="live"
        onClick={(blockId, target) => {
          const body = JSON.stringify({ event: 'click', block_id: blockId, target })
          if (navigator.sendBeacon) navigator.sendBeacon(`${api}/event`, new Blob([body], { type: 'application/json' }))
          else fetch(`${api}/event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {})
        }}
        onLead={async (blockId, values, website) => {
          try {
            const r = await fetch(`${api}/lead`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ block_id: blockId, values, website, referrer: document.referrer || undefined, utm: utmOf() }) })
            const d = await r.json().catch(() => ({}))
            if (r.ok) return { ok: true, message: d.message }
            if (r.status === 429) return { ok: false, error: translate(messages, page.language, 'too_many') }
            return { ok: false, fields: Array.isArray(d.fields) ? d.fields : undefined }
          } catch { return { ok: false } }
        }} />
    </>
  )
}

export function publicLandingProps(kind: 'landing' | 'bio'): GetServerSideProps<PublicProps> {
  return async ctx => {
    const { loadPublicPage } = await import('@/lib/journeys/landing')
    const { publicBaseUrl } = await import('@/lib/growth/urls')
    const slug = String(ctx.params?.slug || '').toLowerCase()
    const page = await loadPublicPage(kind, slug).catch(() => null)
    const url = `${publicBaseUrl()}/${kind === 'bio' ? 'bio' : 'p'}/${slug}`
    if (!page) {
      ctx.res.statusCode = 404
      return { props: { page: null, url, lang: 'en' } }
    }
    ctx.res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300')
    const { id: _id, ...rest } = page
    return { props: { page: rest as unknown as PublicProps['page'], url, lang: page.language, __seo: { lang: page.language } } as PublicProps }
  }
}
