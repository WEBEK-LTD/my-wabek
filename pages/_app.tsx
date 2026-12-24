import { useEffect, useState, createContext } from 'react'
import Router from 'next/router'
import { DEFAULT_LANG, LANG_PENDING_ATTR, SHELL_ROUTE_RE, getStoredLang, setStoredLang, isRtlLang, routeLang, whenLangLoaded } from '@/lib/i18n'
import { I18nPreload } from '@/lib/i18n/preload'
import { SsrLangContext } from '@/lib/i18n-ssr'
import { urlQueryLang } from '@/lib/seo/config'
import { AppToaster } from '@/components/ui/Toast'
import { SeoProvider, type SeoPageData } from '@/components/seo/SeoContext'
import { GlobalSeo } from '@/components/seo/GlobalSeo'

export const LangContext = createContext<{lang:string;setLang:(l:string)=>void}>({lang:DEFAULT_LANG,setLang:()=>{}})

/** Routes whose shell manages <html lang/dir> itself (profile language). */
const SHELL_ROUTES = SHELL_ROUTE_RE

// A language named in the URL (`/pricing?lang=fr`, the hreflang alternates)
// becomes the visitor's choice before anything reads the stored language.
let urlLangApplied = false
function applyUrlLang() {
  if (urlLangApplied || typeof window === 'undefined') return
  urlLangApplied = true
  const l = urlQueryLang(window.location.search)
  if (l) setStoredLang(l)
}

/** Keeps `?lang=` in the address bar in step with a language switch (when the URL names one). */
function syncUrlLang(lang: string) {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('lang') || url.searchParams.get('lang') === lang) return
  if (lang === DEFAULT_LANG) url.searchParams.delete('lang')
  else url.searchParams.set('lang', lang)
  Router.replace(url.pathname + url.search + url.hash, undefined, { shallow: true, scroll: false }).catch(() => {})
}

import type { AppProps } from 'next/app'
import { QueryClient, QueryClientProvider } from 'react-query'
import '@/styles/globals.css'
import { reportMutationError } from '@/lib/mutation-error'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
    // Only for mutations without their own onError: no action may fail in silence.
    mutations: { onError: (e: unknown) => { void reportMutationError(e) } },
  },
})

export default function App({ Component, pageProps }: AppProps) {
  // Public pages rendered per language pass it in `__seo` (see lib/seo/server.ts).
  const seo = (pageProps as { __seo?: SeoPageData }).__seo
  applyUrlLang()
  // Start with the server-rendered language (no hydration mismatch); the
  // stored language is applied right after mount.
  const [globalLang, setGlobalLang] = useState<string>(seo?.lang || DEFAULT_LANG)

  // Switches once the dictionary is loaded (right away when it already is).
  const setLang = (l: string) => {
    whenLangLoaded(l, () => {
      setGlobalLang(l)
      if (typeof window !== 'undefined') {
        setStoredLang(l)
        window.dispatchEvent(new CustomEvent('langchange', { detail: l }))
      }
    })
  }

  // Public pages: keep <html lang/dir> in sync with the chosen language.
  // Routes whose URL fixes the language (/en/… docs, /docs) keep it.
  useEffect(() => {
    if (SHELL_ROUTES.test(Router.pathname)) return
    const l = routeLang(Router.asPath) || globalLang
    document.documentElement.lang = l
    document.documentElement.dir = isRtlLang(l) ? 'rtl' : 'ltr'
  }, [globalLang])

  // The server HTML is Arabic; LANG_INIT_SCRIPT hid it for other languages.
  // Show the page once this render is in the stored language (the switch
  // happens in the mount effect below, in the same batch as useTranslation's).
  useEffect(() => {
    const root = document.documentElement
    if (!root.hasAttribute(LANG_PENDING_ATTR)) return
    if (globalLang === getStoredLang()) root.removeAttribute(LANG_PENDING_ATTR)
  }, [globalLang])
  useEffect(() => {
    // Never keep the page hidden (e.g. a profile language that differs from the device one).
    const id = setTimeout(() => document.documentElement.removeAttribute(LANG_PENDING_ATTR), 1000)
    return () => clearTimeout(id)
  }, [])

  useEffect(() => {
    // Sync lang from localStorage on mount
    const stored = getStoredLang()
    setStoredLang(stored) // mirrors the choice into the cookie read by _document
    // Switch once its dictionary is loaded (right away when it already is).
    whenLangLoaded(stored, () => { if (stored !== globalLang) setGlobalLang(stored) })

    // Listen for changes
    const onLangChange = (e: any) => {
      if (typeof e.detail !== 'string') return
      setGlobalLang(e.detail)
      setStoredLang(e.detail)
      if (!SHELL_ROUTES.test(Router.pathname)) syncUrlLang(e.detail)
    }
    window.addEventListener('langchange', onLangChange)

    // On route change: fire langchange so new page gets current lang
    const onRoute = () => {
      const lang = getStoredLang()
      window.dispatchEvent(new CustomEvent('langchange', { detail: lang }))
      if (!SHELL_ROUTES.test(Router.pathname)) {
        const l = routeLang(Router.asPath) || lang
        document.documentElement.lang = l
        document.documentElement.dir = isRtlLang(l) ? 'rtl' : 'ltr'
      }
    }
    Router.events.on('routeChangeComplete', onRoute)

    return () => {
      window.removeEventListener('langchange', onLangChange)
      Router.events.off('routeChangeComplete', onRoute)
    }
  }, [])

  return (
    <LangContext.Provider value={{ lang: globalLang, setLang }}>
      <SsrLangContext.Provider value={seo?.lang || null}>
        {/* Dictionary of the server-rendered language, loaded before hydration. */}
        <I18nPreload lang={seo?.lang || DEFAULT_LANG} />
        <SeoProvider page={seo}>
          <QueryClientProvider client={queryClient}>
            <GlobalSeo />
            <Component {...pageProps} />
            <AppToaster dir={isRtlLang(globalLang) ? 'rtl' : 'ltr'} />
          </QueryClientProvider>
        </SeoProvider>
      </SsrLangContext.Provider>
    </LangContext.Provider>
  )
}
