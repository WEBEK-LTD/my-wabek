/**
 * Public routes of the marketing site (sitemap, admin SEO tools, audits).
 * Kept apart from config.ts because it pulls in the blog posts.
 */
import { posts } from '@/lib/blog-posts'
import { isFullTranslation } from '@/lib/blog-translations'
import { SEO_LANGS, type SeoLang } from './config'

export interface SeoRoute {
  path: string
  /** English label (admin UI falls back to it). */
  label: string
  priority: string
  changefreq: 'daily' | 'weekly' | 'monthly' | 'yearly'
  /** ISO date of the last content change, when known (blog posts). */
  lastmod?: string
  image?: string
  kind: 'page' | 'post' | 'legal'
  /** Languages the page fully exists in (blog posts whose other translations are summaries); default all. */
  langs?: SeoLang[]
}

const isoDate = (raw: string): string | undefined => {
  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10)
}

const STATIC_ROUTES: SeoRoute[] = [
  { path: '/', label: 'Homepage', priority: '1.0', changefreq: 'weekly', kind: 'page' },
  { path: '/features', label: 'Features', priority: '0.9', changefreq: 'weekly', kind: 'page' },
  { path: '/pricing', label: 'Pricing', priority: '0.9', changefreq: 'weekly', kind: 'page' },
  { path: '/integrations', label: 'Integrations', priority: '0.9', changefreq: 'weekly', kind: 'page' },
  { path: '/migrate', label: 'Migration service', priority: '0.7', changefreq: 'monthly', kind: 'page' },
  { path: '/about', label: 'About Us', priority: '0.7', changefreq: 'monthly', kind: 'page' },
  { path: '/support', label: 'Support', priority: '0.7', changefreq: 'monthly', kind: 'page' },
  { path: '/affiliates', label: 'Affiliate program', priority: '0.6', changefreq: 'monthly', kind: 'page' },
  { path: '/academy', label: 'Academy', priority: '0.5', changefreq: 'monthly', kind: 'page' },
  { path: '/blog', label: 'Blog Index', priority: '0.8', changefreq: 'weekly', kind: 'page' },
  { path: '/status', label: 'Status', priority: '0.4', changefreq: 'daily', kind: 'page' },
  { path: '/legal', label: 'Legal', priority: '0.3', changefreq: 'yearly', kind: 'legal' },
  { path: '/legal/privacy', label: 'Privacy Policy', priority: '0.3', changefreq: 'yearly', kind: 'legal' },
  { path: '/legal/terms', label: 'Terms of Service', priority: '0.3', changefreq: 'yearly', kind: 'legal' },
  { path: '/legal/refund', label: 'Refund Policy', priority: '0.3', changefreq: 'yearly', kind: 'legal' },
  { path: '/legal/license', label: 'License', priority: '0.2', changefreq: 'yearly', kind: 'legal' },
  { path: '/legal/accessibility', label: 'Accessibility', priority: '0.2', changefreq: 'yearly', kind: 'legal' },
]

/** Blog posts are listed right after the blog index. */
const BLOG_AFTER = STATIC_ROUTES.findIndex(r => r.path === '/blog') + 1

/** Every indexable public page of the marketing site (docs excluded: they have their own URLs per language). */
export const SEO_ROUTES: SeoRoute[] = [
  ...STATIC_ROUTES.slice(0, BLOG_AFTER),
  ...posts.map(p => ({
    path: '/blog/' + p.slug, label: 'Blog: ' + p.title, priority: '0.8', changefreq: 'monthly' as const,
    lastmod: isoDate(p.date), image: p.image, kind: 'post' as const,
    langs: SEO_LANGS.filter(l => isFullTranslation(p.slug, l, p.content)),
  })),
  ...STATIC_ROUTES.slice(BLOG_AFTER),
]

export const isSeoRoutePath = (path: string) => SEO_ROUTES.some(r => r.path === path)

