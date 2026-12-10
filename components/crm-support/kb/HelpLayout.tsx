// Public help center shell (tenant-branded by its page title only).
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useState } from 'react'
import { LifebuoyIcon, MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { Button, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/kb'

export function HelpLayout({ slug, title, pageTitle, description, initialQuery = '', children, compact }: {
  slug: string
  title: string
  pageTitle?: string
  description?: string
  initialQuery?: string
  children: React.ReactNode
  /** Smaller header (article pages). */
  compact?: boolean
}) {
  const { t, dir } = useT(messages)
  const router = useRouter()
  const [q, setQ] = useState(initialQuery)
  const home = `/help/${slug}`
  return (
    <div dir={dir} className="min-h-screen bg-bg text-ink">
      <Head>
        <title>{pageTitle ? `${pageTitle} · ${title}` : title}</title>
        {description && <meta name="description" content={description.slice(0, 160)} />}
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <header className="bg-deep text-deep-ink">
        <div className={cn('mx-auto flex max-w-3xl flex-col gap-4 px-4 sm:px-6', compact ? 'py-5' : 'py-8 sm:py-12')}>
          <Link href={home} className="inline-flex items-center gap-2 self-start text-[15px] font-semibold text-deep-ink hover:opacity-90">
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-brand-gradient text-[#04282C]"><LifebuoyIcon className="h-5 w-5" aria-hidden="true" /></span>
            {title}
          </Link>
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
