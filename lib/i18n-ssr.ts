import { createContext } from 'react'

/**
 * Language a server-rendered public page was rendered in (`?lang=xx`, else
 * the default). Provided by _app from the page's `__seo` props so that the
 * first client render (hydration) uses the same language as the server HTML.
 * null on pages that are not server-rendered per language.
 */
export const SsrLangContext = createContext<string | null>(null)
