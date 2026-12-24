// Public help center shell (tenant-branded by its page title only).
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useEffect, useState } from 'react'
import { LifebuoyIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { Button, cn } from '@/components/ui'
import { LANGUAGES } from '@/lib/i18n'
import type { HelpT } from './useHelpT'

export function HelpLayout({ help, slug, title, pageTitle, description, initialQuery = '', children, compact }: {
  help: HelpT
  slug: string
  title: string
  pageTitle?: string
  description?: string
  initialQuery?: string
  children: React.ReactNode
  /** Smaller header (article pages). */
  compact?: boolean
}) {
  const { t, dir, lang, setLang } = help
  const router = useRouter()
  const [q, setQ] = useState(initialQuery)
  // "All articles" or another search: the box shows what the page shows.
  useEffect(() => setQ(initialQuery), [initialQuery])
  const home = `/help/${slug}`
  return (
    <div dir={dir} lang={lang} className="min-h-screen bg-bg text-ink">
      <Head>
        <title>{pageTitle ? `${pageTitle} · ${title}` : title}</title>
        {description && <meta key="description" name="description" content={description.slice(0, 160)} />}
      </Head>
      <header className="bg-deep text-deep-ink">
        <div className={cn('mx-auto flex max-w-3xl flex-col gap-4 px-4 sm:px-6', compact ? 'py-5' : 'py-8 sm:py-12')}>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Link href={home} className="inline-flex min-w-0 items-center gap-2 text-[15px] font-semibold text-deep-ink hover:opacity-90">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-brand-gradient text-[#04282C]"><LifebuoyIcon className="h-5 w-5" aria-hidden="true" /></span>
              <bdi>{title}</bdi>
            </Link>
            <div role="group" aria-label={t('help_language')} className="flex items-center gap-0.5">
              {LANGUAGES.map(l => (
                <button key={l.code} type="button" lang={l.code} aria-pressed={l.code === lang} onClick={() => setLang(l.code)}
                  className={cn('h-8 rounded-full px-2.5 text-xs font-medium transition-colors', l.code === lang ? 'bg-white/15 text-white' : 'text-deep-muted hover:text-white')}>
                  {l.name}
                </button>
              ))}
            </div>
          </div>
          {!compact && <h1 className="text-2xl font-bold leading-tight text-deep-ink sm:text-3xl">{t('help_search_ph')}</h1>}
          <form role="search" className="flex gap-2" onSubmit={e => { e.preventDefault(); router.push(q.trim() ? `${home}?q=${encodeURIComponent(q.trim())}` : home) }}>
            <label className="relative flex-1">
              <span className="sr-only">{t('help_search_ph')}</span>
              <MagnifyingGlassIcon className="pointer-events-none absolute start-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={t('help_search_ph')} dir="auto" maxLength={200}
                className="h-12 w-full rounded-[14px] border-0 bg-surface ps-11 pe-3 text-[15px] text-ink shadow-card placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-brand-green" />
            </label>
            <Button type="submit" variant="on-deep" size="lg" className="hidden sm:inline-flex">{t('help_search')}</Button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">{children}</main>
      <footer className="mx-auto max-w-3xl px-4 pb-10 text-center text-xs text-muted sm:px-6">
        <a href="https://waabek.com" target="_blank" rel="noopener noreferrer" className="hover:text-link">{t('help_powered')}</a>
      </footer>
    </div>
  )
}

export default HelpLayout
