import type { ComponentType } from 'react'
import dynamic from 'next/dynamic'
import { registerLang } from '@/lib/i18n'

/**
 * Makes the dictionary of the language a page is server-rendered in
 * available before hydration (lib/i18n.ts keeps only English in the main
 * bundle).
 *
 * Each language is a next/dynamic module rendered by _app. When the server
 * renders it, Next lists its chunk in the HTML (<script> tags) and in
 * __NEXT_DATA__.dynamicIds, and the client waits for those modules
 * (preloadReady) before hydrating: the loader below has registered the
 * dictionary by the time the first client render runs, so the hydration
 * render matches the server HTML. It renders nothing.
 */
const Nothing = () => null

const PRELOADERS: Record<string, ComponentType> = {
  ar: dynamic(() => import('@/lib/i18n/ar').then(m => { registerLang('ar', m.default); return Nothing })),
  fr: dynamic(() => import('@/lib/i18n/fr').then(m => { registerLang('fr', m.default); return Nothing })),
  tr: dynamic(() => import('@/lib/i18n/tr').then(m => { registerLang('tr', m.default); return Nothing })),
}

export function I18nPreload({ lang }: { lang: string }) {
  const Preload = PRELOADERS[lang]
  return Preload ? <Preload /> : null
}
