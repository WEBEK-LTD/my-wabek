// Server side of the public landing pages (pages/p/[slug].tsx, pages/bio/[slug].tsx).
// Imported only from getServerSideProps, so Next keeps it out of the browser bundle.
import type { GetServerSidePropsContext, GetServerSidePropsResult } from 'next'
import { loadPublicPage, publicPath } from './landing'
import { publicBaseUrl } from '@/lib/growth/urls'
import type { PublicProps } from '@/components/journeys/landing/PublicLanding'

export async function landingServerProps(kind: 'landing' | 'bio', ctx: GetServerSidePropsContext): Promise<GetServerSidePropsResult<PublicProps>> {
  const slug = String(ctx.params?.slug || '').toLowerCase()
  const page = await loadPublicPage(slug).catch(e => { console.error('[landing] public page failed:', (e as Error)?.message); return null })
  const url = `${publicBaseUrl()}/${kind === 'bio' ? 'bio' : 'p'}/${slug}`
  if (!page) {
    ctx.res.statusCode = 404
    return { props: { page: null, url, lang: 'en' } }
  }
  // Published as the other type since the link was shared: the old address leads to the new one.
  if (page.kind !== kind) {
    const query = ctx.resolvedUrl.split('?')[1]
    return { redirect: { destination: `${publicPath(page.kind, page.slug)}${query ? `?${query}` : ''}`, permanent: false } }
  }
  ctx.res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300')
  const { id: _id, ...rest } = page
  // __seo.lang: pages/_document.tsx renders <html lang/dir> in the page's language.
  return { props: { page: rest as unknown as PublicProps['page'], url, lang: page.language, __seo: { lang: page.language } } as PublicProps }
}
