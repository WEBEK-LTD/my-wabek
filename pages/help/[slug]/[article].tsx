// One public help article: /help/<slug>/<article-slug>
import type { GetServerSideProps } from 'next'
import Link from 'next/link'
import { ArrowLeftIcon, DocumentTextIcon } from '@heroicons/react/24/outline'
import { ErrorScreen } from '@/components/marketing/ErrorScreen'
import HelpLayout from '@/components/crm-support/kb/HelpLayout'
import KbArticleBody from '@/components/crm-support/kb/KbArticleBody'
import { useHelpT } from '@/components/crm-support/kb/useHelpT'
import type { HelpArticleFull, HelpArticleSummary, HelpCenter } from '@/lib/crm-support/kb-public'

type Props = { notFound: true; lang: string } | { notFound?: false; center: Pick<HelpCenter, 'slug' | 'title' | 'lang'>; article: Omit<HelpArticleFull, 'id'>; related: HelpArticleSummary[] }

export default function HelpArticlePage(props: Props) {
  const help = useHelpT(props.notFound ? props.lang : props.center.lang)
  const { t, fmtDate, lang, dir } = help
  if (props.notFound) return <ErrorScreen lang={lang} dir={dir} title={t('help_not_found_title')} body={t('help_not_found_desc')} />
  const { center, article, related } = props
  const aDir = article.language === 'ar' ? 'rtl' : 'ltr'
  return (
    <HelpLayout help={help} slug={center.slug} title={center.title || t('help_title_default')} pageTitle={article.title} description={article.excerpt} compact>
      <Link href={`/help/${center.slug}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-link hover:text-link-hover">
        <ArrowLeftIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />{t('help_back')}
      </Link>
      <article className="rounded-panel border border-line bg-surface p-5 shadow-card sm:p-8" dir={aDir} lang={article.language}>
        {article.category && <p className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-brand-ink">{article.category}</p>}
        <h1 className="text-2xl font-bold leading-snug text-ink sm:text-[28px]">{article.title}</h1>
        <p className="mb-6 mt-2 text-xs text-muted" dir={dir}>{t('help_updated', { date: fmtDate(article.updated_at) })}</p>
        <KbArticleBody markdown={article.body} />
      </article>
      {related.length > 0 && (
        <section className="mt-8" aria-labelledby="related">
          <h2 id="related" className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-wide text-muted">{t('help_other')}</h2>
          <ul className="rounded-panel border border-line bg-surface p-1.5 shadow-card">
            {related.map(r => (
              <li key={r.slug}>
                <Link href={`/help/${center.slug}/${encodeURIComponent(r.slug)}`} className="flex items-center gap-3 rounded-card px-3 py-2.5 text-sm text-ink transition hover:bg-surface-2 hover:text-link">
                  <DocumentTextIcon className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
                  <span dir={r.language === 'ar' ? 'rtl' : 'ltr'} className="min-w-0 flex-1 truncate">{r.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </HelpLayout>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ params, req, res }) => {
  const { loadHelpArticle } = await import('@/lib/crm-support/kb-public')
  const data = await loadHelpArticle(params?.slug, params?.article).catch(() => null)
  if (!data) {
    res.statusCode = 404
    const { pickLang } = await import('@/lib/impersonation/policy')
    return { props: { notFound: true, lang: pickLang(req.cookies.wabek_lang, req.headers['accept-language']) } }
  }
  // View counter (people only; link previews and crawlers are skipped).
  const { isBotClick } = await import('@/lib/link-safety')
  if (!isBotClick(req.method, req.headers['user-agent'])) {
    const { bumpArticles } = await import('@/lib/crm-support/kb')
    await bumpArticles([data.article.id], 'views')
  }
  res.setHeader('Cache-Control', 'private, no-store')
  const { id: _id, ...article } = data.article
  return { props: { center: { slug: data.center.slug, title: data.center.title, lang: data.center.lang }, article, related: data.related } }
}
