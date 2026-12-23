// Public help center of an account: /help/<slug>[?q=…]
import type { GetServerSideProps } from 'next'
import Link from 'next/link'
import { ChevronRightIcon, DocumentTextIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { EmptyState } from '@/components/ui'
import { ErrorScreen } from '@/components/marketing/ErrorScreen'
import HelpLayout from '@/components/crm-support/kb/HelpLayout'
import { useHelpT } from '@/components/crm-support/kb/useHelpT'
import type { HelpArticleSummary, HelpCenter } from '@/lib/crm-support/kb-public'

type Props = { notFound: true; lang: string } | { notFound?: false; center: HelpCenter; q: string; results: HelpArticleSummary[] | null }

function ArticleRow({ slug, a }: { slug: string; a: HelpArticleSummary }) {
  return (
    <li>
      <Link href={`/help/${slug}/${encodeURIComponent(a.slug)}`}
        className="group flex items-start gap-3 rounded-card px-3 py-3 transition hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal sm:px-4">
        <DocumentTextIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
        <span className="min-w-0 flex-1" dir={a.language === 'ar' ? 'rtl' : 'ltr'}>
          <span className="block font-medium text-ink group-hover:text-link">{a.title}</span>
          {a.excerpt && <span className="mt-0.5 line-clamp-2 block text-sm leading-relaxed text-muted">{a.excerpt}</span>}
        </span>
        <ChevronRightIcon className="mt-1 h-4 w-4 shrink-0 text-muted rtl:rotate-180" aria-hidden="true" />
      </Link>
    </li>
  )
}

export default function HelpCenterPage(props: Props) {
  const help = useHelpT(props.notFound ? props.lang : props.center.lang)
  const { t, fmtNumber, lang, dir } = help
  if (props.notFound) return <ErrorScreen lang={lang} dir={dir} title={t('help_not_found_title')} body={t('help_not_found_desc')} />
  const { center, q, results } = props
  const title = center.title || t('help_title_default')
  const groups: { name: string | null; items: HelpArticleSummary[] }[] = [
    ...center.categories.map(name => ({ name, items: center.articles.filter(a => a.category === name) })),
    { name: null, items: center.articles.filter(a => !a.category) },
  ].filter(g => g.items.length)

  return (
    <HelpLayout help={help} slug={center.slug} title={title} initialQuery={q}>
      {results ? (
        <section aria-labelledby="results">
          <h2 id="results" className="mb-3 text-lg font-semibold text-ink">{t('help_results_for', { q })}</h2>
          {results.length === 0 ? (
            <EmptyState variant="card" icon={MagnifyingGlassIcon} title={t('help_no_results')} description={t('help_no_results_desc')} />
          ) : (
            <ul className="rounded-panel border border-line bg-surface p-1.5 shadow-card sm:p-2">{results.map(a => <ArticleRow key={a.slug} slug={center.slug} a={a} />)}</ul>
          )}
          <Link href={`/help/${center.slug}`} className="mt-4 inline-block text-sm text-link hover:text-link-hover">{t('help_all_articles')}</Link>
        </section>
      ) : center.articles.length === 0 ? (
        <EmptyState variant="card" icon={DocumentTextIcon} title={t('help_empty')} description={t('help_empty_desc')} />
      ) : (
        <div className="flex flex-col gap-6">
          <p className="text-sm text-muted tabular">{t('help_count', { n: fmtNumber(center.articles.length) })}</p>
          {groups.map(g => (
            <section key={g.name || '_'} aria-label={g.name || t('help_all_articles')}>
              {g.name && <h2 className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-wide text-muted">{g.name}</h2>}
              <ul className="rounded-panel border border-line bg-surface p-1.5 shadow-card sm:p-2">{g.items.map(a => <ArticleRow key={a.slug} slug={center.slug} a={a} />)}</ul>
            </section>
          ))}
        </div>
      )}
    </HelpLayout>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ params, query, req, res }) => {
  const { loadHelpCenter } = await import('@/lib/crm-support/kb-public')
  const q = typeof query.q === 'string' ? query.q.slice(0, 200) : ''
  const data = await loadHelpCenter(params?.slug, q).catch(() => null)
  if (!data) {
    res.statusCode = 404
    const { pickLang } = await import('@/lib/impersonation/policy')
    return { props: { notFound: true, lang: pickLang(req.cookies.wabek_lang, req.headers['accept-language']) } }
  }
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300')
  return { props: { center: data.center, q, results: data.results } }
}
