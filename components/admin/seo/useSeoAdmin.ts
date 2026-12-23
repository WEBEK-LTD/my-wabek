/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useAdminT, useApiError } from '../i18n'
import { DEFAULT_FORM, PUBLIC_PAGES, SCHEMA_TEMPLATES } from './data'
import { KEYWORD_MAP, trackedKeywordDefaults } from '@/lib/seo/keywords'
import { keywordKey } from '@/lib/seo/gsc-keywords'
import { pagespeedError, pagespeedUrl, readPagespeed, type SpeedError, type SpeedResult } from '@/lib/seo/pagespeed'
import { SETTING_FIELD_RE } from '@/lib/seo/settings-repair'
import { DEFAULT_SITE_URL, cleanOrigin, type PageOverride, type SeoLang } from '@/lib/seo/config'
import type { RedirectRule } from '@/lib/seo/redirects'
import messages from '@/locales/admin/seo/actions'

export type SeoForm = typeof DEFAULT_FORM & Record<string, any>
export type Redirect = RedirectRule
export interface TrackedKw { kw: string; target: string; tracked?: boolean; lang?: SeoLang; focus?: boolean }
/** Competitor row: every figure is typed in by an admin from a third-party tool (never measured here). */
export interface Competitor { domain: string; name: string; da: number; traffic: number; keywords: number; backlinks: number; source?: string; noted?: string }
export type Webmaster = Record<string, string>
/** Where audits fetch pages from: the configured site URL, or this deployment (preview / staging). */
export type AuditBase = 'site' | 'current'

/** Key of a stored audit result: the path, plus `?lang=xx` for the non-default languages. */
export const scoreKey = (path: string, lang: SeoLang | null) => (lang && lang !== 'ar' ? `${path}?lang=${lang}` : path)

const BATCH = 6

/** Only real field names are kept and sent (never "0", "1"… from a value spread as a string). */
const cleanFields = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => SETTING_FIELD_RE.test(k)))

/**
 * All state and server calls of the SEO manager. Tabs receive the returned object.
 */
export function useSeoAdmin() {
  const { t, tn } = useAdminT(messages)
  const apiError = useApiError()
  const [tab, setTabState] = useState('doctor')
  const [pageScores, setPageScores] = useState<Record<string, any>>({})
  const [analyzing, setAnalyzing] = useState<string | null>(null)
  const [analyzeAll, setAnalyzeAll] = useState(false)
  const [saving, setSaving] = useState(false)
  const [selectedSchema, setSelectedSchema] = useState('Organization')
  const [schemaCode, setSchemaCode] = useState(SCHEMA_TEMPLATES.Organization)
  const [form, setForm] = useState<SeoForm>(DEFAULT_FORM as SeoForm)
  const [webmaster, setWebmaster] = useState<Webmaster>({})
  const [pages, setPages] = useState<Record<string, PageOverride>>({})
  const [env, setEnv] = useState<{ site_url?: string; gsc_oauth?: boolean; pagespeed_key?: boolean }>({})
  const [formLoaded, setFormLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [auditLang, setAuditLang] = useState<SeoLang | null>(null)
  const [auditBase, setAuditBase] = useState<AuditBase>('site')
  // Lists whose stored data has been read. A list that could not be loaded is
  // never saved: what is on the screen would replace everything stored.
  const loaded = useRef(new Set<string>())
  /** What each auto-saved list looked like when it was last loaded or saved. */
  const known = useRef<Record<string, unknown>>({})
  const [listsFailed, setListsFailed] = useState(false)
  const [doctorAt, setDoctorAt] = useState<string | null>(null)

  const setTab = useCallback((id: string) => {
    setTabState(id)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.set('tab', id)
      window.history.replaceState(window.history.state, '', url.pathname + url.search)
    }
  }, [])

  /** Site the public pages live on (canonical domain from the form). */
  const siteUrl = cleanOrigin(form.canonical) || cleanOrigin(env.site_url) || DEFAULT_SITE_URL

  /* ── Persistence helpers ── */
  const loadSeoData = async (type: string, use: (stored: any) => void) => {
    const { data } = await axios.get('/api/admin/seo-data?type=' + type)
    if (data.data) { known.current[type] = data.data; use(data.data) }
    loaded.current.add(type)
  }
  const saveSeoData = async (type: string, data: any) => {
    // One notice per list, however many saves fail in a row.
    if (!loaded.current.has(type)) { toast.error(t('listNotLoaded'), { id: 'seo-' + type }); return false }
    try { await axios.post('/api/admin/seo-data', { type, data }); return true } catch (e) {
      toast.error(apiError(e, t('saveFailed')), { id: 'seo-' + type })
      return false
    }
  }
  /** Saves a list when it is changed here (not when it has just been loaded). */
  const useAutoSave = (type: string, value: unknown) => {
    useEffect(() => {
      const before = known.current[type]
      known.current[type] = value
      if (before !== undefined && before !== value) saveSeoData(type, value)
    }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  }

  /* ── Google Search Console ── */
  const [gscStatus, setGscStatus] = useState<any>(null)
  const [gscLoading, setGscLoading] = useState(false)
  const [gscData, setGscData] = useState<any[] | null>(null)
  /** Figures of the keywords we follow, by keyword (null = Google has none in this period). */
  const [gscKeywords, setGscKeywords] = useState<Record<string, { position: number; impressions: number } | null>>({})
  const [gscPages, setGscPages] = useState<any[]>([])
  const [gscSummary, setGscSummary] = useState<any>(null)
  const [gscSites, setGscSites] = useState<any[]>([])
  const [gscSite, setGscSite] = useState('')
  const [gscRange, setGscRange] = useState('28')
  const [gscConnecting, setGscConnecting] = useState(false)
  const [gscSitemaps, setGscSitemaps] = useState<any[] | null>(null)
  const [gscSubmitting, setGscSubmitting] = useState(false)
  const [inspections, setInspections] = useState<Record<string, any>>({})
  const [inspecting, setInspecting] = useState<string | null>(null)

  const loadGscStatus = async () => {
    try { const { data } = await axios.get('/api/admin/gsc-oauth'); setGscStatus(data) } catch { setGscStatus({ connected: false }) }
  }
  const connectGsc = async () => {
    setGscConnecting(true)
    try {
      const { data } = await axios.post('/api/admin/gsc-oauth', { action: 'connect' })
      if (data.url) window.location.href = data.url
      else toast.error(apiError.text(data.error) || t('connectionFailed'))
    } catch (e: any) { toast.error(apiError(e, t('failedStartOauth'))) }
    setGscConnecting(false)
  }
  const disconnectGsc = async () => {
    try {
      await axios.post('/api/admin/gsc-oauth', { action: 'disconnect' })
      setGscStatus((s: any) => ({ ...s, connected: false }))
      setGscData(null)
      setGscKeywords({})
      setGscSummary(null)
      setGscSitemaps(null)
      toast.success(t('disconnectedGoogleSearchConsole'))
    } catch (e) { toast.error(apiError(e, t('saveFailed'))) }
  }
  const gscParams = (site: string) => {
    const days = parseInt(gscRange)
    const endDate = new Date().toISOString().split('T')[0]
    const startDate = new Date(Date.now() - days * 86400000).toISOString().split('T')[0]
    return 'siteUrl=' + encodeURIComponent(site) + '&startDate=' + startDate + '&endDate=' + endDate
  }
  const loadGscData = async (site = gscSite) => {
    if (!site) return
    setGscLoading(true)
    try {
      const params = gscParams(site)
      const [summaryRes, queriesRes, pagesRes] = await Promise.all([
        axios.get('/api/admin/gsc-data?type=summary&' + params),
        axios.get('/api/admin/gsc-data?type=queries&limit=250&' + params),
        axios.get('/api/admin/gsc-data?type=pages&' + params),
      ])
      setGscKeywords({})
      setGscSummary(summaryRes.data)
      setGscData(queriesRes.data.rows || [])
      setGscPages(pagesRes.data.rows || [])
    } catch (e: any) { toast.error(apiError(e, t('failedLoadGscData'))) }
    setGscLoading(false)
  }
  /** Lists the verified properties and picks the one for the site (URL-prefix or domain property). */
  const loadGscSites = async () => {
    try {
      const { data } = await axios.get('/api/admin/gsc-data?type=sites')
      const sites: any[] = data.sites || []
      setGscSites(sites)
      const host = new URL(siteUrl).host.replace(/^www\./, '')
      const match = sites.find(s => s.siteUrl === siteUrl + '/') || sites.find(s => s.siteUrl === 'sc-domain:' + host)
        || sites.find(s => String(s.siteUrl).includes(host)) || sites[0]
      if (match && !gscSite) setGscSite(match.siteUrl)
      return match?.siteUrl as string | undefined
    } catch (e) { toast.error(apiError(e, t('failedLoadGscData'))); return undefined }
  }
  const loadGscSitemaps = async (site = gscSite) => {
    if (!site) return
    try {
      const { data } = await axios.get('/api/admin/gsc-data?type=sitemaps&siteUrl=' + encodeURIComponent(site))
      setGscSitemaps(data.sitemaps || [])
    } catch (e) { toast.error(apiError(e, t('failedLoadGscData'))) }
  }
  const submitSitemap = async () => {
    if (!gscSite) { toast.error(t('chooseGscProperty')); return }
    setGscSubmitting(true)
    try {
      await axios.post('/api/admin/gsc-data', { type: 'submit_sitemap', siteUrl: gscSite, feedpath: siteUrl + '/sitemap.xml' })
      toast.success(t('sitemapSubmitted'))
      loadGscSitemaps()
    } catch (e: any) {
      toast.error(e?.response?.data?.code === 'gsc_forbidden' ? t('gscReconnectForWrite') : apiError(e, t('failedLoadGscData')))
    }
    setGscSubmitting(false)
  }
  /** Google's own index status for one URL (URL Inspection API). */
  const inspectUrl = async (path: string, lang: SeoLang | null = auditLang) => {
    if (!gscSite) { toast.error(t('chooseGscProperty')); return }
    const key = scoreKey(path, lang)
    const url = siteUrl + (path === '/' ? '/' : path) + (lang && lang !== 'ar' ? `?lang=${lang}` : '')
    setInspecting(key)
    try {
      const { data } = await axios.get('/api/admin/gsc-data?type=inspect&siteUrl=' + encodeURIComponent(gscSite) + '&url=' + encodeURIComponent(url))
      setInspections(prev => ({ ...prev, [key]: data }))
    } catch (e) { toast.error(apiError(e, t('failedLoadGscData'))) }
    setInspecting(null)
  }

  // OAuth result in the URL (?gsc_success / ?gsc_error) and ?tab=
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const initialTab = params.get('tab')
    if (initialTab) setTabState(initialTab)
    if (params.get('gsc_success')) {
      toast.success(t('connectedGoogleSearchConsole'))
      setTabState('gsc')
    }
    const err = params.get('gsc_error')
    if (err) {
      const known: Record<string, string> = {
        access_denied: t('gscErrAccessDenied'), invalid_state: t('gscErrInvalidState'), unauthorized: t('gscErrUnauthorized'),
        missing_credentials: t('gscErrMissingCredentials'), token_exchange_failed: t('gscErrTokenExchange'), save_failed: t('saveFailed'),
      }
      toast.error(t('gscConnectionFailed', { error: known[err] || t('gscErrUnexpected') }))
    }
    if (params.get('gsc_success') || err) {
      params.delete('gsc_success'); params.delete('gsc_error')
      window.history.replaceState({}, '', window.location.pathname + (params.toString() ? '?' + params : ''))
    }
    loadGscStatus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Once connected: pick the property, then load its data and sitemaps.
  useEffect(() => {
    if (!gscStatus?.connected || !formLoaded) return
    loadGscSites().then(site => { if (site) { loadGscData(site); loadGscSitemaps(site) } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gscStatus?.connected, formLoaded])

  /* ── HTML parse (links/content) ── */
  const [parsedPages, setParsedPages] = useState<Record<string, any>>({})
  const [parsing, setParsing] = useState<string | null>(null)
  const [parseAll, setParseAll] = useState(false)
  const parsePage = async (path: string, persist = true) => {
    setParsing(path)
    let result: any
    try {
      const { data } = await axios.post('/api/admin/seo-parse', { path, base: auditBase })
      result = data
    } catch (e) { result = { error: apiError(e, t('couldNotFetchPage')) } }
    setParsing(null)
    setParsedPages(prev => {
      const updated = { ...prev, [path]: result }
      if (persist) saveSeoData('parsed_pages', updated)
      return updated
    })
    return result
  }
  const runParseAll = async () => {
    setParseAll(true)
    const all: Record<string, any> = {}
    for (const page of PUBLIC_PAGES.filter(p => p.kind !== 'legal')) all[page.path] = await parsePage(page.path, false)
    setParsedPages(prev => { const updated = { ...prev, ...all }; saveSeoData('parsed_pages', updated); return updated })
    setParseAll(false)
    toast.success(t('allPagesParsed'))
  }

  /* ── AI assistant ── */
  const [aiLoading, setAiLoading] = useState<string | null>(null)
  const [aiLang, setAiLang] = useState<SeoLang>('ar')
  const [metaPage, setMetaPage] = useState('/')
  const [metaInput, setMetaInput] = useState('')
  const [metaResult, setMetaResult] = useState<{ title: string; description: string; keywords: string } | null>(null)
  const [contentInput, setContentInput] = useState('')
  const [contentKw, setContentKw] = useState('')
  const [contentResult, setContentResult] = useState('')
  const [schemaDesc, setSchemaDesc] = useState('')
  const [schemaType, setSchemaType] = useState('Organization')
  const [schemaResult, setSchemaResult] = useState('')
  const [auditPage, setAuditPage] = useState('/')
  const [auditResult, setAuditResult] = useState<any>(null)
  const [kwBusiness, setKwBusiness] = useState('')
  const [kwResult, setKwResult] = useState<any[]>([])

  /* ── Rank tracking / competitors / redirects ── */
  const [rankHistory, setRankHistory] = useState<Record<string, Record<string, number>>>({})
  const [trackingKws, setTrackingKws] = useState<TrackedKw[]>(() => trackedKeywordDefaults())
  const [newKw, setNewKw] = useState('')
  // No seed rows: competitor figures are only what an admin enters by hand.
  const [competitors, setCompetitors] = useState<Competitor[]>([])
  const [newCompetitor, setNewCompetitor] = useState('')
  const [redirects, setRedirects] = useState<Redirect[]>([])
  const [savedRedirects, setSavedRedirects] = useState<Redirect[]>([])
  const [savingRedirects, setSavingRedirects] = useState(false)
  const [newRedirect, setNewRedirect] = useState({ from: '', to: '', status: 301 as Redirect['status'] })
  const redirectsDirty = JSON.stringify(redirects) !== JSON.stringify(savedRedirects)

  /* ── Crawl (every page in every language) ── */
  const [crawlResults, setCrawlResults] = useState<any[]>([])
  const [crawling, setCrawling] = useState(false)
  const [crawlProgress, setCrawlProgress] = useState(0)

  /** Audits targets in small batches (server-side fetch of the rendered HTML). */
  const auditBatch = async (targets: { path: string; lang: SeoLang | null }[], onBatch?: (done: number) => void) => {
    const results: any[] = []
    for (let i = 0; i < targets.length; i += BATCH) {
      const chunk = targets.slice(i, i + BATCH)
      try {
        const { data } = await axios.post('/api/admin/seo-audit', { targets: chunk, base: auditBase })
        results.push(...(data.results || []))
      } catch (e) {
        results.push(...chunk.map(c => ({ path: c.path, lang: c.lang, error: true, status: 'error', score: null, issues: [{ code: 'fetchFailed', severity: 'error' }] })))
        if (i === 0) toast.error(apiError(e, t('couldNotFetchPage')))
      }
      onBatch?.(Math.min(targets.length, i + BATCH))
    }
    return results
  }

  const runCrawl = async () => {
    setCrawling(true)
    setCrawlProgress(0)
    const langs: (SeoLang | null)[] = [null, 'en', 'fr', 'tr']
    const targets = PUBLIC_PAGES.flatMap(p => langs.map(lang => ({ path: p.path, lang })))
    const results = await auditBatch(targets, done => setCrawlProgress(Math.round(done / targets.length * 100)))
    const rows = results.map(r => ({
      path: r.path, lang: r.lang || null, label: PUBLIC_PAGES.find(p => p.path === r.path)?.label || r.path,
      status: r.status || 'error', score: r.score ?? 0, issues: (r.issues || []).length, size: r.sizeKB || 0, ms: r.ms || 0,
      hasCanonical: r.hasCanonical ?? false, hasStructuredData: r.hasStructuredData ?? false, indexed: !!r.indexed,
      hreflang: (r.hreflang || []).length, htmlLang: r.htmlLang || '', codes: (r.issues || []).map((i: any) => i.code),
    }))
    setCrawlResults(rows)
    // A crawl covers every page, so it replaces whatever was stored.
    loaded.current.add('crawl')
    saveSeoData('crawl', rows)
    setCrawling(false)
    toast.success(t('crawlComplete'))
  }

  /* ── PageSpeed (Google PageSpeed Insights, live site) ── */
  const [speedData, setSpeedData] = useState<Record<string, any>>({})
  const [speedLoading, setSpeedLoading] = useState<string | null>(null)
  const [speedStrategy, setSpeedStrategy] = useState<'mobile' | 'desktop'>('mobile')
  const checkSpeed = async (path: string) => {
    setSpeedLoading(path)
    let result: SpeedResult | SpeedError | null = null
    // With a key on the server Google allows far more measurements than a browser without one.
    if (env.pagespeed_key) {
      try { result = (await axios.post('/api/admin/seo-speed', { path, strategy: speedStrategy, base: auditBase })).data }
      catch (e) { result = { error: true, reason: 'other', message: apiError(e, '') } }
    }
    // A server run ends after 26 seconds; the browser can wait longer for a slow page.
    if (!result || ('error' in result && result.reason === 'slow')) {
      try {
        const target = (auditBase === 'current' ? window.location.origin : siteUrl) + path
        const res = await fetch(pagespeedUrl(target, speedStrategy))
        const body = await res.json().catch(() => null)
        result = (res.ok && readPagespeed(body, speedStrategy)) || pagespeedError(res.status, body)
      } catch { result = { error: true, reason: 'other', message: '' } }
    }
    const shown = result
    setSpeedData(prev => ({ ...prev, [path]: shown }))
    setSpeedLoading(null)
  }

  /** Settings from the server (also after a Doctor fix changed them). */
  const loadSettings = () => axios.get('/api/admin/seo').then(r => {
    const seo = r.data?.seo && typeof r.data.seo === 'object' && !Array.isArray(r.data.seo) ? r.data.seo : {}
    setForm({ ...(DEFAULT_FORM as SeoForm), ...cleanFields(seo) })
    setWebmaster(r.data?.webmaster || {})
    setPages(r.data?.pages || {})
    setRedirects(r.data?.redirects || [])
    setSavedRedirects(r.data?.redirects || [])
    setEnv(r.data?.env || {})
    setDoctorAt(r.data?.doctor_scan_at || null)
    setFormLoaded(true)
  })
  const reload = () => {
    loadSettings().catch(() => { /* the toast on first load covers errors */ })
    loadSeoData('keywords', d => { if (Array.isArray(d)) setTrackingKws(d) }).catch(() => { /* the list on the screen stays */ })
  }

  /** Everything the page works on; also the "Try again" of a failed load. */
  const loadAll = async () => {
    setLoadError(false)
    const lists: [string, (d: any) => void][] = [
      ['page_scores', d => { if (typeof d === 'object') setPageScores(d) }],
      ['crawl', d => {
        const arr = Array.isArray(d) ? d : Object.values(d)
        setCrawlResults(arr.filter((r: any) => r && typeof r === 'object'))
      }],
      ['keywords', d => { if (Array.isArray(d)) setTrackingKws(d) }],
      ['competitors', d => { if (Array.isArray(d)) setCompetitors(d) }],
      ['ranks', setRankHistory],
      ['parsed_pages', setParsedPages],
    ]
    const results = await Promise.allSettled([
      ...lists.filter(([type]) => !loaded.current.has(type)).map(([type, use]) => loadSeoData(type, use)),
      ...(formLoaded ? [] : [loadSettings().catch(e => { setLoadError(true); toast.error(apiError(e, t('loadFailed'))) })]),
    ])
    setListsFailed(results.some(r => r.status === 'rejected'))
  }

  /* ── Initial load ── */
  useEffect(() => { loadAll() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /* ── Auto-save of working data ── */
  useAutoSave('page_scores', pageScores)
  useAutoSave('keywords', trackingKws)
  useAutoSave('competitors', competitors)

  /* ── Analyzer ── */
  const analyzePage = async (path: string) => {
    const key = scoreKey(path, auditLang)
    setAnalyzing(key)
    try {
      const { data } = await axios.post('/api/admin/seo-analyze', { path, lang: auditLang, base: auditBase })
      setPageScores(prev => ({ ...prev, [key]: { ...data, checkedAt: new Date().toISOString() } }))
    } catch (e) {
      // Keep the failure visible instead of inventing scores.
      setPageScores(prev => ({ ...prev, [key]: { error: true, score: null, indexed: false, issues: [{ code: 'fetchFailed', severity: 'error' }], message: apiError(e, t('couldNotFetchPage')) } }))
    }
    setAnalyzing(null)
  }
  const runAnalyzeAll = async () => {
    setAnalyzeAll(true)
    const results = await auditBatch(PUBLIC_PAGES.map(p => ({ path: p.path, lang: auditLang })))
    const now = new Date().toISOString()
    setPageScores(prev => {
      const next = { ...prev }
      for (const r of results) next[scoreKey(r.path, auditLang)] = r.error ? { ...r, score: null } : { ...r, checkedAt: now }
      return next
    })
    setAnalyzeAll(false)
    toast.success(t('analyzedPages', { PUBLIC_PAGESCount: PUBLIC_PAGES.length }))
  }

  /* ── Saving settings ── */
  /** Saves the SEO settings object (merged server-side); pass `next` when the state update hasn't landed yet. */
  /** Nothing is saved before the stored settings are here: the form would replace them with its defaults. */
  const notReady = () => { if (!formLoaded) toast.error(t('loadFailed')); return !formLoaded }
  const save = async (next?: SeoForm) => {
    if (notReady()) return false
    setSaving(true)
    try {
      await axios.put('/api/admin/seo', { seo: cleanFields(next || form) })
      toast.success(t('seoSettingsSaved'))
      return true
    } catch (e) { toast.error(apiError(e, t('saveFailed'))); return false }
    finally { setSaving(false) }
  }
  const applyAndSave = (patch: Partial<SeoForm>) => { const next = { ...form, ...patch } as SeoForm; setForm(next); return save(next) }

  const saveWebmaster = async (next: Webmaster = webmaster) => {
    if (notReady()) return
    setSaving(true)
    try {
      await axios.put('/api/admin/seo', { webmaster: next })
      setWebmaster(next)
      toast.success(t('seoSettingsSaved'))
    } catch (e) { toast.error(apiError(e, t('saveFailed'))) }
    setSaving(false)
  }

  /** Saves every per-page override (title/description per language, OG image, noindex, canonical). */
  const savePages = async (next: Record<string, PageOverride> = pages) => {
    if (notReady()) return false
    setSaving(true)
    try {
      const { data } = await axios.put('/api/admin/seo', { pages: next })
      setPages(data.pages || next)
      toast.success(t('pageSeoSaved'))
      return true
    } catch (e) { toast.error(apiError(e, t('saveFailed'))); return false }
    finally { setSaving(false) }
  }

  const saveRedirects = async (next: Redirect[] = redirects) => {
    if (notReady()) return
    setSavingRedirects(true)
    try {
      const { data } = await axios.put('/api/admin/seo', { redirects: next })
      const stored: Redirect[] = data.redirects || next
      setRedirects(stored)
      setSavedRedirects(stored)
      if (stored.length < next.length) toast(t('someRedirectsInvalid', { n: next.length - stored.length }))
      toast.success(t('redirectsSaved'))
    } catch (e) { toast.error(apiError(e, t('saveFailed'))) }
    setSavingRedirects(false)
  }

  const saveSchema = async (type: string, code: string) => {
    if (notReady()) return
    try { JSON.parse(code) } catch { toast.error(t('invalidJsonPleaseFix')); return }
    const next = { ...form, ['schema_' + type.toLowerCase()]: code } as SeoForm
    setForm(next)
    if (await save(next)) toast.success(t('schemaSavedWillInjected', { type }))
  }
  const removeSchema = async (type: string) => {
    if (notReady()) return
    const next = { ...form, ['schema_' + type.toLowerCase()]: '' } as SeoForm
    setForm(next)
    await save(next)
  }

  /* ── AI helpers (prompts are built server-side, /api/admin/seo-ai) ── */
  const ai = async (action: string, body: Record<string, unknown>) => {
    const { data } = await axios.post('/api/admin/seo-ai', { action, lang: aiLang, ...body })
    return data.result
  }
  const aiError = (e: any, fallback: string) => (e?.response?.data?.code === 'ai_not_configured' ? t('aiNotConfigured') : apiError(e, fallback))

  const generateMeta = async () => {
    if (!metaInput.trim()) return void toast.error(t('pleaseProvidePageContent'))
    setAiLoading('meta')
    try {
      setMetaResult(await ai('meta', { content: metaInput, path: metaPage }))
      toast.success(t('metaTagsGenerated'))
    } catch (e) { toast.error(aiError(e, t('generationFailedTryAgain'))) }
    setAiLoading(null)
  }
  /** Writes the generated title/description into the page's override for the AI language and saves. */
  const applyMetaToPage = async () => {
    if (!metaResult) return
    if (notReady()) return
    setSaving(true)
    try {
      // Only this page's texts are sent: edits of other pages that are not saved yet stay as they are.
      const { data } = await axios.put('/api/admin/seo', { page: { path: metaPage, title: { [aiLang]: metaResult.title }, description: { [aiLang]: metaResult.description } } })
      const stored = data.pages?.[metaPage] || {}
      setPages(prev => ({ ...prev, [metaPage]: { ...(prev[metaPage] || {}),
        title: { ...(prev[metaPage]?.title || {}), [aiLang]: stored.title?.[aiLang] || metaResult.title },
        description: { ...(prev[metaPage]?.description || {}), [aiLang]: stored.description?.[aiLang] || metaResult.description } } }))
      toast.success(t('pageSeoSaved'))
    } catch (e) { toast.error(apiError(e, t('saveFailed'))) }
    setSaving(false)
  }

  const optimizeContent = async () => {
    if (!contentInput.trim() || !contentKw.trim()) return void toast.error(t('pleaseProvideContentTarget'))
    setAiLoading('content')
    try {
      setContentResult(await ai('content', { text: contentInput, keyword: contentKw }))
      toast.success(t('contentOptimized'))
    } catch (e) { toast.error(aiError(e, t('optimizationFailedTryAgain'))) }
    setAiLoading(null)
  }

  const generateSchema = async () => {
    if (!schemaDesc.trim()) return void toast.error(t('pleaseDescribePage'))
    setAiLoading('schema')
    try {
      setSchemaResult(await ai('schema', { description: schemaDesc, type: schemaType }))
      toast.success(t('schemaGenerated'))
    } catch (e) { toast.error(aiError(e, t('schemaGenerationFailedTry'))) }
    setAiLoading(null)
  }

  const runAiAudit = async () => {
    setAiLoading('audit')
    try {
      const { data: analysis } = await axios.post('/api/admin/seo-analyze', { path: auditPage, lang: aiLang, base: auditBase })
      if (!analysis.status || analysis.status >= 400) throw new Error('fetch')
      const result = await ai('audit', { path: auditPage, analysis })
      setAuditResult({ ...result, score: analysis.score, analysis })
      toast.success(t('aiAuditComplete'))
    } catch (e: any) { toast.error(e?.message === 'fetch' ? t('auditFailedMakeSure') : aiError(e, t('auditFailedMakeSure'))) }
    setAiLoading(null)
  }

  const researchKeywords = async () => {
    if (!kwBusiness.trim()) return void toast.error(t('pleaseDescribeBusiness'))
    setAiLoading('keywords')
    try {
      const result = await ai('keywords', { business: kwBusiness })
      setKwResult(result)
      toast.success(tn('keywordsGenerated', result.length, { n: result.length }))
    } catch (e) { toast.error(aiError(e, t('keywordResearchFailedTry'))) }
    setAiLoading(null)
  }

  const trackKeyword = (kw: string, target = '/', lang?: SeoLang) => setTrackingKws(prev => (prev.some(t => t.kw === kw && (t.lang || null) === (lang || null)) ? prev : [...prev, { kw, target, tracked: true, ...(lang ? { lang } : {}) }]))

  /* ── Derived (for the selected audit language) ── */
  const analyzedEntries = useMemo(() => PUBLIC_PAGES
    .map(p => [p.path, pageScores[scoreKey(p.path, auditLang)]] as [string, any])
    .filter(([, v]) => v && !v.error && typeof v.score === 'number'), [pageScores, auditLang])
  const analyzed = analyzedEntries.length
  const avgScore = analyzed > 0 ? Math.round(analyzedEntries.reduce((a, [, b]) => a + (Number(b.score) || 0), 0) / analyzed) : null
  const indexed = analyzedEntries.filter(([, p]) => p.indexed).length
  const issues = analyzedEntries.reduce((a, [, p]) => a + (Array.isArray(p.issues) ? p.issues.filter((i: any) => i.severity !== 'notice').length : 0), 0)

  // The query list holds the 250 most clicked searches; the keywords we follow are asked for by name.
  useEffect(() => {
    if (!gscData || !gscSite) return
    const all = [...trackingKws.map(k => k.kw), ...Object.values(KEYWORD_MAP).flatMap(byLang => Object.values(byLang).flat())]
    const missing = Array.from(new Set(all.map(keywordKey))).filter(k => k && !(k in gscKeywords))
    if (!missing.length) return
    let stopped = false
    const timer = setTimeout(async () => {
      try {
        const params = Object.fromEntries(new URLSearchParams(gscParams(gscSite)))
        const { data } = await axios.post('/api/admin/gsc-data', { type: 'keywords', ...params, keywords: missing })
        if (stopped) return
        const rows = new Map<string, { position: number; impressions: number }>((data.rows || []).map((r: any) => [keywordKey(String(r.query)), r]))
        setGscKeywords(prev => ({ ...prev, ...Object.fromEntries(missing.map(k => [k, rows.get(k) || null])) }))
      } catch (e) { toast.error(apiError(e, t('failedLoadGscData')), { id: 'gsc-keywords' }) }
    }, 400)
    return () => { stopped = true; clearTimeout(timer) }
  }, [gscData, trackingKws]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Google's figures for exactly this search (null = none in this period, or not loaded). */
  const gscKeyword = (kw: string): { position: number; impressions: number } | null =>
    gscKeywords[keywordKey(kw)] || gscData?.find((r: any) => keywordKey(String(r.query)) === keywordKey(kw)) || null
  /** Position of a tracked keyword (null when unknown): exact query, else the best query containing it. */
  const gscRank = (kw: string): number | null => {
    if (!gscData) return null
    const exact = gscKeyword(kw)
    if (exact) return Math.round(exact.position)
    const close = gscData.filter((r: any) => keywordKey(String(r.query)).includes(keywordKey(kw))).sort((a: any, b: any) => b.impressions - a.impressions)[0]
    return close ? Math.round(close.position) : null
  }
  const saveRankSnapshot = async () => {
    if (!gscData) { toast.error(t('loadSearchConsoleData')); return }
    const date = new Date().toISOString().split('T')[0]
    const snapshot: Record<string, number> = {}
    trackingKws.forEach(k => { const r = gscRank(k.kw); if (r) snapshot[k.kw] = r })
    if (!Object.keys(snapshot).length) { toast.error(t('noKnownPositionsTracked')); return }
    const updated = { ...rankHistory, [date]: snapshot }
    setRankHistory(updated)
    if (await saveSeoData('ranks', updated)) toast.success(t('snapshotSaved'))
  }

  return {
    tab, setTab, form, setForm, formLoaded, loadError, listsFailed, retryLoad: loadAll, doctorAt, setDoctorAt, saving, save, applyAndSave, siteUrl, env, reload,
    webmaster, setWebmaster, saveWebmaster, pages, setPages, savePages,
    auditLang, setAuditLang, auditBase, setAuditBase,
    pageScores, analyzing, analyzeAll, analyzePage, runAnalyzeAll, analyzed, avgScore, indexed, issues,
    selectedSchema, setSelectedSchema, schemaCode, setSchemaCode, saveSchema, removeSchema,
    gscStatus, gscLoading, gscData, gscPages, gscSummary, gscSites, gscSite, setGscSite, gscRange, setGscRange, gscConnecting,
    connectGsc, disconnectGsc, loadGscData, loadGscSites, gscRank, gscKeyword, gscSitemaps, loadGscSitemaps, submitSitemap, gscSubmitting,
    inspections, inspecting, inspectUrl,
    parsedPages, parsing, parseAll, parsePage, runParseAll,
    aiLoading, aiLang, setAiLang, metaPage, setMetaPage, metaInput, setMetaInput, metaResult, applyMetaToPage,
    contentInput, setContentInput, contentKw, setContentKw, contentResult, setContentResult,
    schemaDesc, setSchemaDesc, schemaType, setSchemaType, schemaResult, setSchemaResult, auditPage, setAuditPage, auditResult,
    kwBusiness, setKwBusiness, kwResult, generateMeta, optimizeContent, generateSchema, runAiAudit, researchKeywords,
    rankHistory, saveRankSnapshot, trackingKws, setTrackingKws, newKw, setNewKw, trackKeyword,
    competitors, setCompetitors, newCompetitor, setNewCompetitor,
    redirects, setRedirects, newRedirect, setNewRedirect, saveRedirects, savingRedirects, redirectsDirty,
    crawlResults, crawling, crawlProgress, runCrawl, speedData, speedLoading, checkSpeed, speedStrategy, setSpeedStrategy,
  }
}

export type SeoState = ReturnType<typeof useSeoAdmin>
