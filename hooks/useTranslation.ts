
import { useContext, useEffect, useReducer, useRef, useState } from 'react'
import { useAuthStore } from '@/lib/store'
import { SsrLangContext } from '@/lib/i18n-ssr'
import { translations, type Language, type TranslationKey, LANGUAGES, getStoredLang, DEFAULT_LANG, isLangLoaded, loadLang, onLangLoaded } from '@/lib/i18n'

const SUPPORTED = LANGUAGES.map(l => l.code)

// The signed-in user's profile language (persisted with the session) wins over
// the device language: start loading its dictionary as early as possible.
if (typeof window !== 'undefined') {
  const profileLang = useAuthStore.getState().user?.language
  if (profileLang && SUPPORTED.includes(profileLang)) void loadLang(profileLang)
}

// After the first client render (hydration) components mounted later — e.g.
// on client-side navigation — can read the stored language right away instead
// of rendering one frame in the default language (which also leaked into the
// route announcer / document title).
let hydrated = false

/**
 * Current UI language. Priority: the signed-in user's profile language, then
 * the language picked on this device (localStorage), then Arabic.
 *
 * Dictionaries other than English are loaded on demand (lib/i18n.ts): until
 * the wanted language has loaded, the hook keeps returning the language it
 * rendered in before (no frame in English), then re-renders in the new one.
 */
export function useTranslation() {
  const userLang = useAuthStore(s => s.user?.language)
  // Server-rendered public pages (e.g. /pricing?lang=fr) hydrate in the language they were rendered in.
  const ssrLang = useContext(SsrLangContext)
  const [deviceLang, setDeviceLang] = useState<string>(() => (hydrated ? getStoredLang() : (ssrLang || DEFAULT_LANG)))
  const [, rerender] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    hydrated = true
    setDeviceLang(getStoredLang())
    const onChange = (e: Event) => {
      const next = (e as CustomEvent<string>).detail
      if (typeof next === 'string') setDeviceLang(next)
    }
    window.addEventListener('langchange', onChange)
    return () => window.removeEventListener('langchange', onChange)
  }, [])

  const candidate = userLang && SUPPORTED.includes(userLang) ? userLang : deviceLang
  const wanted = SUPPORTED.includes(candidate) ? candidate : DEFAULT_LANG

  // The language rendered: `wanted` as soon as its dictionary is loaded.
  const shown = useRef<string | null>(null)
  if (isLangLoaded(wanted)) shown.current = wanted
  else if (shown.current === null) {
    const initial = ssrLang || DEFAULT_LANG
    shown.current = isLangLoaded(initial) ? initial : wanted
  }

  useEffect(() => {
    if (isLangLoaded(wanted)) {
      // Loaded between this render and the effect.
      if (shown.current !== wanted) rerender()
      return
    }
    const off = onLangLoaded(l => { if (l === wanted) rerender() })
    void loadLang(wanted)
    return off
  }, [wanted])

  const lang = shown.current as Language
  const isRTL = lang === 'ar'

  const t = (key: TranslationKey, fallback?: string): string => {
    return translations[lang]?.[key] || translations.en[key] || fallback || key
  }

  return { t, lang, isRTL, dir: (isRTL ? 'rtl' : 'ltr') as 'rtl' | 'ltr' }
}

export default useTranslation
