import React, { createContext, useContext, useEffect, useState } from 'react'
import { normalizeSeoConfig, type PublicSeoConfig, type SeoLang } from '@/lib/seo/config'

/** What `withSeo` (lib/seo/server.ts) passes to a page as `pageProps.__seo`. */
export interface SeoPageData {
  config: PublicSeoConfig
  lang: SeoLang
  urlLang: SeoLang | null
  plans?: Record<string, unknown>[] | null
}

interface SeoContextValue {
  /** Settings: from the server render, else fetched once from /api/seo/public, else defaults. */
  config: PublicSeoConfig
  /** True when `config` holds the saved settings (not only the defaults). */
  loaded: boolean
  page: SeoPageData | null
}

const DEFAULTS = normalizeSeoConfig({}, process.env.NEXT_PUBLIC_APP_URL)
const SeoContext = createContext<SeoContextValue>({ config: DEFAULTS, loaded: false, page: null })

let fetched: Promise<PublicSeoConfig | null> | null = null
function fetchPublicConfig(): Promise<PublicSeoConfig | null> {
  if (!fetched) {
    fetched = fetch('/api/seo/public')
      .then(r => (r.ok ? r.json() : null))
      .then(d => (d && d.config ? (d.config as PublicSeoConfig) : null))
      .catch(() => null)
  }
  return fetched
}

export function SeoProvider({ page, children }: { page: SeoPageData | null | undefined; children: React.ReactNode }) {
  const [client, setClient] = useState<PublicSeoConfig | null>(null)
  useEffect(() => {
    if (page?.config || client) return
    let alive = true
    fetchPublicConfig().then(c => { if (alive && c) setClient(c) })
    return () => { alive = false }
  }, [page?.config, client])

  const config = page?.config || client || DEFAULTS
  return (
    <SeoContext.Provider value={{ config, loaded: !!(page?.config || client), page: page || null }}>
      {children}
    </SeoContext.Provider>
  )
}

export const useSeo = () => useContext(SeoContext)
