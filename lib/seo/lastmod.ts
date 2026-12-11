/**
 * Last content change of each public page and docs page (git dates written by
 * scripts/seo/lastmod.mjs). Kept apart so the docs pages can read it without
 * pulling the sitemap builder (and the blog posts) into their bundle.
 */
import LASTMOD from './lastmod.generated.json'

const ROUTE_LASTMOD = (LASTMOD as { routes?: Record<string, string> }).routes || {}
const DOCS_LASTMOD = (LASTMOD as { docs?: Record<string, string> }).docs || {}
export const routeLastmod = (path: string): string | undefined => ROUTE_LASTMOD[path]
export const docsLastmod = (lang: string, slug: string | null): string | undefined => DOCS_LASTMOD[`${lang}/${slug || ''}`]
