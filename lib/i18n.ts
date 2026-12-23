import en from './i18n/en'

export const LANGUAGES = [
  { code: 'en', label: 'EN', flag: 'https://flagcdn.com/w40/us.png', name: 'English' },
  { code: 'ar', label: 'AR', flag: 'https://flagcdn.com/w40/eg.png', name: 'العربية', rtl: true },
  { code: 'fr', label: 'FR', flag: 'https://flagcdn.com/w40/fr.png', name: 'Français' },
  { code: 'tr', label: 'TR', flag: 'https://flagcdn.com/w40/tr.png', name: 'Türkçe' },
]

const LANG_CODES = LANGUAGES.map(l => l.code)

export function isLangCode(lang: string | null | undefined): lang is string {
  return !!lang && LANG_CODES.includes(lang)
}

/**
 * Dictionaries by language (lib/i18n/<code>.ts).
 *
 * English is bundled everywhere (the fallback of t()). On the server every
 * language is loaded synchronously. In the browser the other languages are
 * separate chunks, loaded on demand by loadLang():
 * - the language a page is server-rendered in is loaded before hydration
 *   (lib/i18n/preload.tsx, rendered by _app);
 * - the visitor's stored language is requested as soon as this module runs;
 * - a language switch loads the dictionary before announcing 'langchange'.
 * So `translations` only holds the languages loaded so far in the browser.
 */
export const translations: Record<string, Record<string, string>> = { en }

if (typeof window === 'undefined') {
  // Server only (dead code in the client bundle: Next replaces `typeof window`).
  /* eslint-disable @typescript-eslint/no-var-requires */
  translations.ar = require('./i18n/ar').default
  translations.fr = require('./i18n/fr').default
  translations.tr = require('./i18n/tr').default
  /* eslint-enable @typescript-eslint/no-var-requires */
}

type DictModule = { default: Record<string, string> }
const DICT_LOADERS: Record<string, () => Promise<DictModule>> = {
  ar: () => import('./i18n/ar'),
  fr: () => import('./i18n/fr'),
  tr: () => import('./i18n/tr'),
}
const pending: Record<string, Promise<void> | undefined> = {}
const loadListeners = new Set<(lang: string) => void>()

/** True when the dictionary of `lang` is available to t() (always true for unknown codes: they use English). */
export function isLangLoaded(lang: string): boolean {
  return !!translations[lang] || !DICT_LOADERS[lang]
}

/** Adds a dictionary to the registry (used by loadLang and the pre-hydration preload). */
export function registerLang(lang: string, dict: Record<string, string>): void {
  if (translations[lang]) return
  translations[lang] = dict
  loadListeners.forEach(fn => fn(lang))
}

/** Loads the dictionary of `lang` (no-op when it is already loaded). Never rejects. */
export function loadLang(lang: string): Promise<void> {
  if (isLangLoaded(lang)) return Promise.resolve()
  return (pending[lang] ||= DICT_LOADERS[lang]()
    .then(m => registerLang(lang, m.default))
    .catch(() => { pending[lang] = undefined }))
}

/** Runs `fn` once `lang` is loaded: right away when it already is, else after loadLang(). */
export function whenLangLoaded(lang: string, fn: () => void): void {
  if (isLangLoaded(lang)) fn()
  else loadLang(lang).then(() => { if (isLangLoaded(lang)) fn() })
}

/** Subscribes to dictionaries being loaded; returns the unsubscribe function. */
export function onLangLoaded(fn: (lang: string) => void): () => void {
  loadListeners.add(fn)
  return () => { loadListeners.delete(fn) }
}

export function t(lang: string, key: string): string {
  return translations[lang]?.[key] || translations['en']?.[key] || key
}

/** Arabic is the default UI language (RTL). */
export const DEFAULT_LANG = 'ar'

export function isRtlLang(lang: string): boolean {
  return lang === 'ar'
}

export function getStoredLang(): string {
  if (typeof window === 'undefined') return DEFAULT_LANG
  let v: string | null = null
  try {
    v = localStorage.getItem('wabek_lang') || localStorage.getItem('lang')
  } catch { /* storage blocked */ }
  if (!v) {
    // Same fallback as LANG_INIT_SCRIPT: the cookie mirror (storage blocked or cleared).
    try {
      const m = document.cookie.match(/(?:^|;\s*)wabek_lang=([a-z]{2})/)
      v = m ? m[1] : null
    } catch { /* no cookie access */ }
  }
  return isLangCode(v) ? v : DEFAULT_LANG
}

const CHOSEN_KEY = 'wabek_lang_chosen'
/** The visitor picked this language in a selector. The language alone does not tell: the default is stored on the first visit too. */
export function rememberLangChosen(): void {
  try { localStorage.setItem(CHOSEN_KEY, '1') } catch {}
}
export function isLangChosen(): boolean {
  let marked = false
  try { marked = !!localStorage.getItem(CHOSEN_KEY) } catch {}
  return marked || getStoredLang() !== DEFAULT_LANG
}

/** Cookie mirror of the stored language, read by _document on the server. */
export const LANG_COOKIE = 'wabek_lang'

export function setStoredLang(lang: string): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem('wabek_lang', lang)
    localStorage.setItem('lang', lang)
  } catch {}
  try {
    if (isLangCode(lang)) document.cookie = `${LANG_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`
  } catch {}
}

/**
 * Routes whose language is fixed by the URL: the English docs under /en/…
 * and the Arabic docs under /docs. Returns null for every other route.
 */
export function routeLang(path: string | undefined | null): 'en' | 'ar' | null {
  const p = (path || '').split(/[?#]/)[0]
  if (/^\/en(\/|$)/.test(p)) return 'en'
  if (/^\/docs(\/|$)/.test(p)) return 'ar'
  return null
}

/** Routes whose shell (dashboard/admin) manages <html lang/dir> itself. */
export const SHELL_ROUTE_RE = /^\/(dashboard|admin)(\/|$)/

/**
 * Attribute LANG_INIT_SCRIPT puts on <html> when the stored language is not
 * the language the page was server-rendered in (<html lang> from the server).
 * Public pages are rendered in the visitor's language cookie when there is
 * one (lib/seo/server.ts), so this only happens when the cookie is missing or
 * out of date. While it is set, LANG_PENDING_CSS hides the page content; _app
 * removes it right after the first client render in the stored language. The
 * page still hydrates in the server language, so there is no hydration
 * mismatch. A CSS animation reveals the content after 1.2s in any case (e.g.
 * if the JavaScript bundle fails to load).
 */
export const LANG_PENDING_ATTR = 'data-lang-pending'

export const LANG_PENDING_CSS =
  `html[${LANG_PENDING_ATTR}] #__next{visibility:hidden;animation:wabek-lang-reveal 0s linear 1.2s forwards}` +
  `@keyframes wabek-lang-reveal{to{visibility:visible}}`

/**
 * Inline script for _document: sets <html lang/dir> before first paint (and
 * LANG_PENDING_ATTR, see above). Skipped when the server fixed the language
 * from the route (data-lang-fixed). Reads localStorage, then the cookie.
 */
export const LANG_INIT_SCRIPT = `(function(){try{var r=document.documentElement;if(r.hasAttribute('data-lang-fixed'))return;var l=null;try{l=localStorage.getItem('wabek_lang')||localStorage.getItem('lang')}catch(e){}if(!l){var m=document.cookie.match(/(?:^|;\\s*)${LANG_COOKIE}=([a-z]{2})/);l=m&&m[1]}if(['en','ar','fr','tr'].indexOf(l)<0)l='${DEFAULT_LANG}';var s=r.lang||'${DEFAULT_LANG}';r.lang=l;r.dir=l==='ar'?'rtl':'ltr';if(l!==s&&!/^\\/(dashboard|admin)(\\/|$)/.test(location.pathname))r.setAttribute('${LANG_PENDING_ATTR}','')}catch(e){}})();`

export type Language = keyof typeof translations
export type TranslationKey = keyof typeof translations['en']

// Browser: start loading the visitor's stored language right away, in parallel
// with hydration, so that switching to it after mount does not wait for it.
if (typeof window !== 'undefined') void loadLang(getStoredLang())
