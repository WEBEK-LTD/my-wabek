/**
 * SEO Doctor persistence and orchestration (server only).
 *
 * Storage (system_settings, no migration needed):
 *   seo_doctor_job       the scan in progress (targets, cursor, compact page records)
 *   seo_doctor_last_scan the latest finished scan with every issue
 *   seo_doctor_scans     summaries for the trend chart (last 120)
 *   seo_doctor_history   applied fixes with before/after values, for undo (last 300)
 *
 * A scan runs in steps that each fit in one serverless invocation: the admin
 * page calls "step" until done; the daily cron continues the job each tick.
 */
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { loadSeoConfig, invalidateSeoCache } from '../server'
import { SEO_LANGS, type SeoLang } from '../config'
import { posts } from '@/lib/blog-posts'
import { aiComplete, parseAiJson, PRODUCT_BRIEF } from '../ai'
import { focusKeyword, KEYWORD_MAP } from '../keywords'
import { applyChanges, FIX_KEYS, metaProblems, planFix, templateMeta, type FixState } from './fixes'
import { crawlTargets, finishScan, planTargets, probeSite } from './scan'
import { currentFix, type DoctorSettings } from './checks'
import type { DoctorIssue, DoctorScan, DoctorTarget, FixHistoryEntry, FixPlan, FixSpec, PageRecord } from './types'

export const DOCTOR_KEYS = { job: 'seo_doctor_job', last: 'seo_doctor_last_scan', scans: 'seo_doctor_scans', history: 'seo_doctor_history' } as const
const MAX_SCANS = 120
const MAX_HISTORY = 300
/** A job not touched for this long is considered abandoned. */
const STALE_JOB_MS = 10 * 60 * 1000

type Obj = Record<string, unknown>

async function loadKeys(keys: readonly string[]): Promise<Record<string, unknown>> {
  const { data, error } = await supabaseAdmin().from('system_settings').select('key, value').in('key', [...keys])
  if (error) throw new Error(error.message)
  return Object.fromEntries((data || []).map((r: { key: string; value: unknown }) => [r.key, r.value]))
}

async function saveKey(key: string, value: unknown): Promise<void> {
  const { error } = await supabaseAdmin().from('system_settings').upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(`${key}: ${error.message}`)
}

/* ── jobs ── */

/** Page record with links stored as indexes into the job's link table (keeps the job small). */
type StoredRecord = Omit<PageRecord, 'links'> & { links: number[] }

export interface DoctorJob {
  id: string
  trigger: DoctorScan['trigger']
  origin: string
  siteUrl: string
  startedAt: string
  updatedAt: string
  targets: DoctorTarget[]
  cursor: number
  records: StoredRecord[]
  linkTable: string[]
  done?: boolean
}

export interface JobProgress { id: string; total: number; done: number; finishing: boolean; startedAt: string; trigger: string }
const progress = (j: DoctorJob): JobProgress => ({ id: j.id, total: j.targets.length, done: j.cursor, finishing: j.cursor >= j.targets.length, startedAt: j.startedAt, trigger: j.trigger })

const isJob = (v: unknown): v is DoctorJob => !!v && typeof v === 'object' && Array.isArray((v as DoctorJob).targets) && typeof (v as DoctorJob).id === 'string'

export async function currentJob(): Promise<DoctorJob | null> {
  const m = await loadKeys([DOCTOR_KEYS.job])
  const j = m[DOCTOR_KEYS.job]
  return isJob(j) && !j.done ? j : null
}

export async function startJob(trigger: DoctorScan['trigger'], origin: string, opts: { force?: boolean } = {}): Promise<{ job: DoctorJob; resumed: boolean }> {
  const existing = await currentJob()
  if (existing && !opts.force && Date.now() - Date.parse(existing.updatedAt) < STALE_JOB_MS) return { job: existing, resumed: true }
  const config = await loadSeoConfig()
  const now = new Date().toISOString()
  const job: DoctorJob = { id: randomUUID(), trigger, origin, siteUrl: config.siteUrl, startedAt: now, updatedAt: now, targets: planTargets(), cursor: 0, records: [], linkTable: [] }
  await saveKey(DOCTOR_KEYS.job, job)
  return { job, resumed: false }
}

function store(job: DoctorJob, recs: PageRecord[]) {
  const index = new Map(job.linkTable.map((l, i) => [l, i]))
  for (const r of recs) {
    const links = r.links.map(l => {
      let i = index.get(l)
      if (i === undefined) { i = job.linkTable.length; job.linkTable.push(l); index.set(l, i) }
      return i
    })
    job.records.push({ ...r, links })
  }
}
const unpack = (job: DoctorJob): PageRecord[] => job.records.map(r => ({ ...r, links: r.links.map(i => job.linkTable[i]).filter(Boolean) }))

export async function loadDoctorSettings(): Promise<{ settings: DoctorSettings; gscConnected: boolean }> {
  const m = await loadKeys(['seo_settings', 'webmaster_settings', 'brand_settings', 'seo_pages', 'seo_redirects', 'seo_tracked_keywords', 'gsc_oauth'])
  const gsc = m.gsc_oauth as Obj | undefined
  return {
    settings: { seo: m.seo_settings, webmaster: m.webmaster_settings, brand: m.brand_settings, pages: m.seo_pages, redirects: m.seo_redirects, trackedKeywords: m.seo_tracked_keywords },
    gscConnected: !!(gsc && typeof gsc === 'object' && (gsc.refresh_token || gsc.access_token)),
  }
}

/**
 * Advances the job within `budgetMs`: crawls the next pages, or (once every
 * page is crawled) probes the site, runs the checks and stores the scan.
 */
export async function stepJob(budgetMs = 18000): Promise<{ progress: JobProgress | null; scan?: DoctorScan }> {
  const job = await currentJob()
  if (!job) return { progress: null }
  const deadline = Date.now() + budgetMs

  if (job.cursor < job.targets.length) {
    const batch = job.targets.slice(job.cursor, job.cursor + 60)
    const recs = await crawlTargets(job.origin, batch, deadline, 6)
    // Keep crawl order (workers finish out of order): records in target order, skipped ones next time.
    const byKey = new Map(recs.map(r => [`${r.path}|${r.lang}|${r.kind}`, r]))
    const ordered: PageRecord[] = []
    for (const t of batch) { const r = byKey.get(`${t.path}|${t.lang}|${t.kind}`); if (!r) break; ordered.push(r) }
    store(job, ordered)
    const from = job.cursor
    job.cursor += ordered.length
    job.updatedAt = new Date().toISOString()
    // Stopped, replaced or moved on by another run meanwhile: this batch is dropped.
    const now = await currentJob()
    if (!now || now.id !== job.id || now.cursor !== from) return { progress: now ? progress(now) : null }
    await saveKey(DOCTOR_KEYS.job, job)
    return { progress: progress(job) }
  }

  const pages = unpack(job)
  const probes = await probeSite(job.origin, job.siteUrl, pages, deadline)
  const [{ settings, gscConnected }, prevMap] = await Promise.all([loadDoctorSettings(), loadKeys([DOCTOR_KEYS.last, DOCTOR_KEYS.scans])])
  const now = await currentJob()
  if (!now || now.id !== job.id) return { progress: now ? progress(now) : null }
  const prev = prevMap[DOCTOR_KEYS.last] as DoctorScan | undefined
  const scan = finishScan({
    id: job.id, trigger: job.trigger, origin: job.origin, siteUrl: job.siteUrl, startedAt: job.startedAt,
    pages, probes, settings, gscConnected, previous: prev && Array.isArray(prev.issues) ? prev : null,
  })
  const scans = Array.isArray(prevMap[DOCTOR_KEYS.scans]) ? prevMap[DOCTOR_KEYS.scans] as Obj[] : []
  const summary = { id: scan.id, finishedAt: scan.finishedAt, trigger: scan.trigger, score: scan.score, counts: scan.counts, opened: scan.opened.length, closed: scan.closed.length }
  await saveKey(DOCTOR_KEYS.last, scan)
  await saveKey(DOCTOR_KEYS.scans, [...scans, summary].slice(-MAX_SCANS))
  await saveKey(DOCTOR_KEYS.job, { ...job, done: true, records: [], linkTable: [], updatedAt: new Date().toISOString() })
  return { progress: null, scan }
}

export async function loadDoctorState(): Promise<{ scan: DoctorScan | null; scans: Obj[]; history: FixHistoryEntry[]; job: JobProgress | null }> {
  const m = await loadKeys([DOCTOR_KEYS.last, DOCTOR_KEYS.scans, DOCTOR_KEYS.history, DOCTOR_KEYS.job])
  const job = m[DOCTOR_KEYS.job]
  return {
    scan: (m[DOCTOR_KEYS.last] as DoctorScan) || null,
    scans: Array.isArray(m[DOCTOR_KEYS.scans]) ? m[DOCTOR_KEYS.scans] as Obj[] : [],
    history: Array.isArray(m[DOCTOR_KEYS.history]) ? (m[DOCTOR_KEYS.history] as FixHistoryEntry[]).slice().reverse() : [],
    job: isJob(job) && !job.done ? progress(job) : null,
  }
}

/* ── fixes ── */

async function loadFixState(): Promise<FixState> {
  return await loadKeys(FIX_KEYS) as FixState
}

/** Text the page shows today (for the AI prompt and the template): from the last scan, else the post data. */
function pageContext(path: string, lang: SeoLang, scan: DoctorScan | null): { title?: string; description?: string; h1?: string } {
  const seen = scan?.pages?.find(p => p.path === path && p.lang === lang)
  if (seen) return { title: seen.title, description: seen.description, h1: seen.h1 }
  const post = path.startsWith('/blog/') ? posts.find(p => '/blog/' + p.slug === path) : null
  return post ? { title: post.title, h1: post.title } : {}
}

const LANG_NAME: Record<SeoLang, string> = { ar: 'Arabic', en: 'English', fr: 'French', tr: 'Turkish' }

/** AI-written title/description for a page_meta fix, checked; the template when AI is off or the answer breaks a rule. */
export async function generatePageMeta(spec: Extract<FixSpec, { type: 'page_meta' }>, scan: DoctorScan | null, siteName: string, useAi = true): Promise<{ title?: string; description?: string; source: 'ai' | 'template' }> {
  const ctx = pageContext(spec.path, spec.lang, scan)
  const tpl = templateMeta({ path: spec.path, lang: spec.lang, siteName, ...ctx })
  const pick = (v: { title?: string; description?: string }) => ({
    ...(spec.fields.includes('title') ? { title: v.title } : {}),
    ...(spec.fields.includes('description') ? { description: v.description } : {}),
  })
  if (!useAi) return { ...pick(tpl), source: 'template' }
  const kw = focusKeyword(spec.path, spec.lang)
  const others = (KEYWORD_MAP[spec.path]?.[spec.lang] || []).slice(1, 4)
  try {
    const raw = await aiComplete(
      `You write SEO titles and meta descriptions for ${siteName}, ${PRODUCT_BRIEF}. Describe only these real features; never invent numbers, ratings, prices or customer names; no keyword stuffing.`,
      `Page: ${spec.path}
Language: ${LANG_NAME[spec.lang]} (write only in this language; keep the brand name ${siteName} in Latin letters)
Current title: ${ctx.title || '(none)'}
Current description: ${ctx.description || '(none)'}
Main heading: ${ctx.h1 || '(unknown)'}
${kw ? `Focus keyword (use it naturally, once, early): ${kw}` : ''}
${others.length ? `Related searches (optional): ${others.join(', ')}` : ''}

Rules: title at most 60 characters in total, ending with " | ${siteName}"; description 140–160 characters, one or two plain sentences, with a reason to click.
Respond ONLY with JSON: {"title":"…","description":"…"}`,
      400,
    )
    const j = parseAiJson(raw) as { title?: unknown; description?: unknown }
    const ai = { title: typeof j.title === 'string' ? j.title.trim() : '', description: typeof j.description === 'string' ? j.description.trim() : '' }
    const want = pick(ai)
    if (!metaProblems(spec.lang, spec.path, want.title, want.description).length) return { ...want, source: 'ai' }
  } catch (e) {
    console.error('[seo doctor] AI meta failed, using the template:', (e as Error).message)
  }
  return { ...pick(tpl), source: 'template' }
}

export async function previewFix(spec: FixSpec, opts: { useAi?: boolean } = {}): Promise<FixPlan & { values?: { title?: string; description?: string }; source?: string }> {
  const [state, config, m] = await Promise.all([loadFixState(), loadSeoConfig(), loadKeys([DOCTOR_KEYS.last])])
  if (spec.type === 'page_meta') {
    const gen = await generatePageMeta(spec, (m[DOCTOR_KEYS.last] as DoctorScan) || null, config.siteName, opts.useAi !== false)
    const values = { title: gen.title, description: gen.description }
    return { ...planFix(state, spec, values, config.siteUrl), values, source: gen.source }
  }
  return planFix(state, spec, undefined, config.siteUrl)
}

async function writeValues(values: Partial<Record<string, unknown>>) {
  for (const [key, value] of Object.entries(values)) await saveKey(key, value ?? {})
  invalidateSeoCache()
}

export interface ApplyInput { spec: FixSpec; values?: { title?: string; description?: string }; issueId?: string | null; check?: string | null; actor: string | null; ip?: string; source?: 'manual' | 'bulk' }

export async function applyFix(i: ApplyInput): Promise<{ entry?: FixHistoryEntry; plan: FixPlan }> {
  const [state, config] = await Promise.all([loadFixState(), loadSeoConfig()])
  if (i.spec.type === 'page_meta') {
    const problems = metaProblems(i.spec.lang, i.spec.path, i.spec.fields.includes('title') ? i.values?.title : undefined, i.spec.fields.includes('description') ? i.values?.description : undefined)
      .filter(p => !p.includes('focus keyword'))
    if (problems.length) return { plan: { spec: i.spec, changes: [], preview: [], error: problems.join(', ') } }
  }
  const plan = planFix(state, i.spec, i.values, config.siteUrl)
  if (plan.error || plan.noop) return { plan }
  const { values } = applyChanges(state, plan.changes, 'apply')
  await writeValues(values)
  const entry: FixHistoryEntry = {
    id: randomUUID(), at: new Date().toISOString(), actor: i.actor, issueId: i.issueId || null, check: i.check || null,
    spec: i.spec, changes: plan.changes, preview: plan.preview, source: i.source || 'manual',
  }
  const m = await loadKeys([DOCTOR_KEYS.history])
  const history = Array.isArray(m[DOCTOR_KEYS.history]) ? m[DOCTOR_KEYS.history] as FixHistoryEntry[] : []
  await saveKey(DOCTOR_KEYS.history, [...history, entry].slice(-MAX_HISTORY))
  await logAction({
    userId: i.actor || undefined, action: 'seo_doctor_fix', resource: 'system_settings',
    details: { fix: i.spec.type, issue: i.issueId || null, keys: Array.from(new Set(plan.changes.map(c => c.key))), history_id: entry.id, source: entry.source },
    ipAddress: i.ip,
  })
  return { entry, plan }
}

export interface SafeFix { issue: DoctorIssue; spec: FixSpec; preview: FixPlan['preview'] }

/** The safe fixes of the last scan that are still needed, with what each would change (nothing is written). */
export async function listSafeFixes(): Promise<{ fixes: SafeFix[]; skipped: number }> {
  const [m, state, { settings }, config] = await Promise.all([loadKeys([DOCTOR_KEYS.last]), loadFixState(), loadDoctorSettings(), loadSeoConfig()])
  const scan = m[DOCTOR_KEYS.last] as DoctorScan | undefined
  const fixes: SafeFix[] = []
  let skipped = 0
  // One fix per distinct spec (several issues can share it).
  const seen = new Set<string>()
  for (const issue of (scan?.issues || []).filter(i => i.fix && i.safe)) {
    const key = JSON.stringify(issue.fix)
    if (seen.has(key)) continue
    seen.add(key)
    const spec = currentFix(issue, settings)
    const plan = spec && planFix(state, spec, undefined, config.siteUrl)
    if (!plan || plan.error || plan.noop) skipped++
    else fixes.push({ issue, spec: spec!, preview: plan.preview })
  }
  return { fixes, skipped }
}

/** "Fix all safe issues" of the last scan (no AI, nothing written for the owner beyond defaults). */
export async function applySafeFixes(actor: string | null, ip?: string): Promise<{ applied: FixHistoryEntry[]; skipped: number }> {
  const { fixes, skipped } = await listSafeFixes()
  const applied: FixHistoryEntry[] = []
  for (const { issue, spec } of fixes) {
    const r = await applyFix({ spec, issueId: issue.id, check: issue.check, actor, ip, source: 'bulk' })
    if (r.entry) applied.push(r.entry)
  }
  return { applied, skipped: skipped + fixes.length - applied.length }
}

export async function undoFix(historyId: string, actor: string | null, ip?: string, force = false): Promise<{ ok: boolean; conflicts?: number; entry?: FixHistoryEntry }> {
  const m = await loadKeys([DOCTOR_KEYS.history, ...FIX_KEYS])
  const history = Array.isArray(m[DOCTOR_KEYS.history]) ? m[DOCTOR_KEYS.history] as FixHistoryEntry[] : []
  const entry = history.find(h => h.id === historyId)
  if (!entry || entry.undoneAt) return { ok: false }
  const state = m as FixState
  const r = applyChanges(state, entry.changes, 'undo')
  if (r.conflicts.length && !force) return { ok: false, conflicts: r.conflicts.length, entry }
  let values = r.values
  if (r.conflicts.length && force) {
    // Restore every "before" value, even where the value changed since the fix.
    values = {}
    let st: FixState = { ...state }
    for (const c of [...entry.changes].reverse()) {
      const v = applyChanges(st, [{ ...c, after: c.before }], 'apply').values
      st = { ...st, ...v }
      values = { ...values, ...v }
    }
  }
  await writeValues(values)
  entry.undoneAt = new Date().toISOString()
  entry.undoneBy = actor
  await saveKey(DOCTOR_KEYS.history, history)
  await logAction({ userId: actor || undefined, action: 'seo_doctor_undo', resource: 'system_settings', details: { history_id: entry.id, fix: entry.spec.type, forced: force && r.conflicts.length > 0 }, ipAddress: ip })
  return { ok: true, entry }
}

/** Languages a Doctor request may name. */
export const doctorLang = (v: unknown): SeoLang | null => (typeof v === 'string' && (SEO_LANGS as readonly string[]).includes(v) ? v as SeoLang : null)
