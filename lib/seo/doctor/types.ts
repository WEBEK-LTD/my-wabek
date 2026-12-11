/**
 * SEO Doctor types (shared by the server scan, the fixers, the admin UI and
 * the tests). Everything here is plain JSON.
 */
import type { SeoLang } from '../config'

export type DoctorSeverity = 'error' | 'warning' | 'notice'
export type PageKind = 'page' | 'post' | 'legal' | 'docs' | 'probe'

/** One URL to crawl. `lang` null = the bare (Arabic, x-default) URL of a site page. */
export interface DoctorTarget {
  path: string
  lang: SeoLang | null
  kind: PageKind
  /** Docs pages carry their language in the path (/docs/… ar, /en/docs/… en). */
  docsLang?: 'ar' | 'en'
  /** Probes: what is expected (not-found page, trailing-slash redirect, private noindex header). */
  probe?: 'not_found' | 'trailing_slash' | 'private'
}

/** What the crawler keeps from a fetched page (compact: it travels between API calls). */
export interface PageRecord extends DoctorTarget {
  url: string
  status: number
  finalUrl: string
  /** Every hop of the redirect chain (absolute URLs), empty when none. */
  chain: string[]
  ms: number
  htmlKB: number
  error?: string
  title: string
  description: string
  h1: string[]
  canonical: string
  robotsMeta: string
  xRobotsTag: string
  htmlLang: string
  htmlDir: string
  hreflang: { lang: string; href: string }[]
  og: Record<string, string>
  twitter: Record<string, string>
  jsonLd: { types: string[]; problems: string[] }
  jsonLdParseErrors: number
  images: number
  imgNoAlt: number
  imgNoSize: number
  /** Internal links on the page (path + query, unique, capped). */
  links: string[]
  /** First-load scripts referenced by the page (same-origin /_next/static/…). */
  scripts: string[]
  wordCount: number
  hasViewport: boolean
}

/** Machine-readable fix proposal attached to an issue. */
export type FixSpec =
  | { type: 'repair_settings'; key: string }
  | { type: 'set_seo_field'; field: string; value: unknown }
  | { type: 'set_i18n_default'; lang: SeoLang; title?: string; description?: string }
  | { type: 'reset_robots' }
  | { type: 'page_meta'; path: string; lang: SeoLang; fields: ('title' | 'description')[] }
  | { type: 'add_redirect'; from: string; to: string }
  | { type: 'page_flag'; path: string; flag: 'noindex' | 'exclude_sitemap' | 'canonical'; value: boolean | string | null }
  | { type: 'tracked_keywords' }

export interface DoctorIssue {
  /** Stable id: same problem on the same URL → same id across scans (trend: opened / closed). */
  id: string
  check: string
  severity: DoctorSeverity
  /** Page path ('' for site-wide issues). */
  page: string
  lang: string | null
  params?: Record<string, string | number>
  /** Auto-fix, when one exists. */
  fix?: FixSpec
  /** Fix included in "Fix all safe issues" (no AI, no content written for the owner, reversible). */
  safe?: boolean
  /** Cannot be fixed at runtime: needs a code change. */
  code?: boolean
  /** Settings the admin must fill in themselves (verification tokens, profiles…). */
  manual?: string
}

export interface ScanCounts { error: number; warning: number; notice: number; pages: number; fixable: number }

export interface DoctorScan {
  id: string
  startedAt: string
  finishedAt: string
  trigger: 'manual' | 'cron'
  origin: string
  score: number
  counts: ScanCounts
  issues: DoctorIssue[]
  /** Issue ids new since the previous scan / gone since the previous scan. */
  opened: string[]
  closed: string[]
  partial?: boolean
  /** What each page showed (title, description, H1), for the fix previews and the page list. */
  pages?: PageSummary[]
}

export interface PageSummary { path: string; lang: string; kind: PageKind; status: number; title: string; description: string; h1: string }

/** One change of a fix at a JSON path inside a system_settings value ([] = the whole value). */
export interface FixChange { key: string; path: string[]; before: unknown; after: unknown }

export interface FixPlan {
  spec: FixSpec
  changes: FixChange[]
  /** Human-readable before/after lines for the preview (field label → values). */
  preview: { label: string; before: string; after: string }[]
  /** Nothing to change (already fixed). */
  noop?: boolean
  error?: string
}

export interface FixHistoryEntry {
  id: string
  at: string
  actor: string | null
  issueId: string | null
  check: string | null
  spec: FixSpec
  changes: FixChange[]
  preview: FixPlan['preview']
  source: 'manual' | 'bulk'
  undoneAt?: string | null
  undoneBy?: string | null
}
