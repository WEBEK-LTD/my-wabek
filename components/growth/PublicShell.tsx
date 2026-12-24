// Frame of the customer-facing growth pages (quote, review, referral): the
// account's brand (logo, name, colour), in the page's own language and
// direction — not the visitor's dashboard language.
import { symbolOrder } from '@/lib/symbol-order'
import Head from 'next/head'
import { useEffect, useState } from 'react'
import { BuildingStorefrontIcon } from '@heroicons/react/24/outline'
import { translate, localeFor } from '@/lib/i18n-local'
import { currencyDecimals } from '@/lib/commerce/money'
import messages from '@/locales/public/growth'
import { inkOn } from '@/lib/portal/core'

export interface PublicBrand { company: string; logo_url: string; color: string; address?: string; phone?: string; email?: string; website?: string; footer?: string; hide_powered_by?: boolean }
export type PublicLang = 'en' | 'ar' | 'fr' | 'tr'

export function usePublicT(lang: PublicLang) {
  const locale = localeFor(lang)
  return {
    t: (k: keyof typeof messages.en, v?: Record<string, string | number>) => translate(messages, lang, k, v),
    money: (n: number, currency: string) => {
      const d = currencyDecimals(currency)
      try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(Number(n) || 0)) } catch { return `${(Number(n) || 0).toFixed(d)} ${currency}` }
    },
    date: (v: string | null | undefined) => {
      if (!v) return '—'
      const d = new Date(v.length === 10 ? `${v}T12:00:00Z` : v)
      try { return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: v.length === 10 ? 'UTC' : undefined }).format(d) } catch { return d.toISOString().slice(0, 10) }
    },
    num: (n: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n),
  }
}

export function PublicShell({ brand, lang, title, children }: { brand: PublicBrand | null; lang: PublicLang; title: string; children: React.ReactNode }) {
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  const { t } = usePublicT(lang)
  const [logoOk, setLogoOk] = useState(true)
  const color = /^#[0-9a-f]{6}$/i.test(brand?.color || '') ? brand!.color : '#0B8A92'
  // The document follows the page language (screen readers, punctuation, numerals).
  useEffect(() => {
    const el = document.documentElement
    const prev = { lang: el.lang, dir: el.dir }
    el.lang = lang; el.dir = dir
    return () => { el.lang = prev.lang; el.dir = prev.dir }
  }, [lang, dir])
  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="robots" content="noindex, nofollow" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <div dir={dir} lang={lang} className="min-h-screen bg-canvas text-ink" style={{ ['--brand' as string]: color }}>
        <div className="h-1.5" style={{ background: color }} />
        <header className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-5 sm:px-6">
          {brand?.logo_url && logoOk ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={brand.logo_url} alt={brand.company} className="h-10 max-w-[160px] object-contain" onError={() => setLogoOk(false)} />
          ) : (
            <span className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: color, color: inkOn(color) }}><BuildingStorefrontIcon className="h-5 w-5" aria-hidden="true" /></span>
          )}
          {brand?.company && <span className="truncate text-lg font-bold text-ink">{brand.company}</span>}
        </header>
        <main className="mx-auto w-full max-w-3xl px-4 pb-12 sm:px-6">{children}</main>
        <footer className="mx-auto w-full max-w-3xl px-4 pb-8 text-center text-xs text-muted sm:px-6">
          {brand?.footer && <p className="mb-1">{brand.footer}</p>}
          {!brand?.hide_powered_by && <p>{t('powered')}</p>}
        </footer>
      </div>
    </>
  )
}
