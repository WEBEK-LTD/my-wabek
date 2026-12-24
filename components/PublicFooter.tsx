import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { LANGUAGES, getStoredLang, t, isRtlLang, whenLangLoaded } from '@/lib/i18n'
import { changeLanguage } from '@/lib/change-language'
import { translate } from '@/lib/i18n-local'
import marketing from '@/locales/public/marketing'
import { Logo } from '@/components/ui/Logo'
import { cn } from '@/components/ui/utils'
import { StoreBadges } from '@/components/marketing/StoreBadges'

export interface PublicFooterProps {
  lang?: string
  onLangChange?: ((code: string) => void) | null
  /** light (default) on the canvas background, deep on a deep-teal section. */
  variant?: 'light' | 'deep'
  /** Only these languages in the switch (the docs exist in two). */
  languages?: readonly string[]
}

export default function PublicFooter({ lang: langProp = '', onLangChange = null, variant = 'light', languages }: PublicFooterProps) {
  const { brandName, customLogo, hidePoweredBy } = useWhiteLabel()
  const name = brandName || 'WABEK'
  // The page's language wins when it passes one (derived during render, so the
  // footer switches in the same render as the page).
  const [ownLang, setLang] = useState('ar')
  const lang = langProp || ownLang
  const year = new Date().getFullYear()

  useEffect(() => {
    const stored = getStoredLang()
    whenLangLoaded(stored, () => setLang(stored))
    const handler = (e: Event) => { const d = (e as CustomEvent<string>).detail; if (typeof d === 'string') setLang(d) }
    window.addEventListener('langchange', handler)
    return () => window.removeEventListener('langchange', handler)
  }, [])

  const changeLang = (code: string) => changeLanguage(code, () => { setLang(code); onLangChange?.(code) })

  const deep = variant === 'deep'
  const muted = deep ? 'text-[#B5D3D0] hover:text-white' : 'text-muted hover:text-ink'

  const m = (k: keyof typeof marketing.en) => translate(marketing, lang, k)
  const primary: [string, string][] = [
    [t(lang, 'pub_docs'), '/docs'],
    [t(lang, 'pub_status'), '/status'],
    [m('privacy'), '/legal/privacy'],
    [m('terms'), '/legal/terms'],
    [m('refund'), '/legal/refund'],
    [m('license'), '/legal/license'],
  ]
  const secondary: [string, string][] = [
    [t(lang, 'home'), '/'],
    [t(lang, 'pub_product'), '/features'],
    [t(lang, 'integrations'), '/integrations'],
    [t(lang, 'pricing'), '/pricing'],
    [t(lang, 'blog'), '/blog'],
    [t(lang, 'about'), '/about'],
    [t(lang, 'support'), '/support'],
    [m('footer_migrate'), '/migrate'],
    [m('footer_affiliates'), '/affiliates'],
    [m('footer_academy'), '/academy'],
  ]

  return (
    <footer dir={isRtlLang(lang) ? 'rtl' : 'ltr'} className={cn(deep ? 'bg-[#04282C] text-[#EAF7F5]' : 'bg-canvas text-muted')}>
      <div className={cn('mx-auto max-w-[1280px] border-t px-4 pb-11 pt-7 sm:px-8', deep ? 'border-white/10' : 'border-line')}>
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 text-sm">
          <div className="flex items-center gap-2.5">
            <Logo src={customLogo} name={brandName} size={24} wordmark={false} decorative={!customLogo} />
            <span className={deep ? 'text-[#B5D3D0]' : 'text-muted'}>
              <bdi>© {year} {name}</bdi>. {t(lang, 'footer_rights')}
            </span>
          </div>
          <nav aria-label={t(lang, 'footer_legal')} className="flex flex-wrap gap-x-6 gap-y-2">
            {primary.map(([label, href]) => (
              <Link key={href} href={href} className={cn('transition-colors', muted)}>{label}</Link>
            ))}
          </nav>
        </div>

        <div className={cn('mt-5 flex flex-wrap items-center justify-between gap-4 border-t pt-5 text-[13px]', deep ? 'border-white/10' : 'border-line-soft')}>
          <nav aria-label={t(lang, 'footer_product')} className="flex flex-wrap gap-x-5 gap-y-2">
            {secondary.map(([label, href]) => (
              <Link key={href} href={href} className={cn('transition-colors', muted)}>{label}</Link>
            ))}
          </nav>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t(lang, 'shell_language')}>
            {LANGUAGES.filter(l => !languages || languages.includes(l.code)).map(l => (
              <button
                key={l.code}
                type="button"
                onClick={() => changeLang(l.code)}
                aria-pressed={l.code === lang}
                lang={l.code}
                className={cn(
                  'h-8 rounded-full px-3 text-xs font-medium transition-colors',
                  l.code === lang
                    ? deep ? 'bg-[#EAF7F5] text-[#04282C]' : 'bg-[#04282C] text-[#EAF7F5] dark:bg-[#EAF7F5] dark:text-[#04282C]'
                    : deep ? 'text-[#B5D3D0] hover:bg-white/10 hover:text-white' : 'text-muted hover:bg-surface-3 hover:text-ink',
                )}
              >
                {l.name}
              </button>
            ))}
          </div>
        </div>

        {/* Store badges are hidden on white-label domains (StoreBadges returns null there). */}
        {(!brandName || !hidePoweredBy) && (
          <div className={cn('mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-4 border-t pt-5', deep ? 'border-white/10' : 'border-line-soft')}>
            <StoreBadges lang={lang} tone={deep ? 'deep' : 'light'} align="start" />
            {!hidePoweredBy && (
              <p className={cn('text-xs', deep ? 'text-[#B5D3D0]' : 'text-muted')}>
                {m('footer_built_by')}
              </p>
            )}
          </div>
        )}
      </div>
    </footer>
  )
}
