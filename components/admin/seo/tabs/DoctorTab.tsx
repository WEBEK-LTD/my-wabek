import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, ArrowTopRightOnSquareIcon, ArrowUturnLeftIcon, BeakerIcon, CodeBracketIcon, ClockIcon, Cog6ToothIcon,
  SparklesIcon, StopIcon, WrenchScrewdriverIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, ConfirmDialog, EmptyState, Field, Input, Modal, ProgressBar, SearchInput, Select, Skeleton, Sparkline, Textarea, cn } from '@/components/ui'
import { useAdminT, useApiError } from '../../i18n'
import { Notice, ScoreRing } from '../../shared'
import type { SeoState } from '../useSeoAdmin'
import { CharCount, SeoCard } from '../ui'
import type { DoctorIssue, DoctorScan, FixHistoryEntry, FixPlan, FixSpec } from '@/lib/seo/doctor/types'
import messages from '@/locales/admin/seo/doctor'

type Msg = keyof typeof messages.en
interface SafeFix { issue: DoctorIssue; preview: FixPlan['preview'] }
interface Progress { id: string; total: number; done: number; finishing: boolean }
interface ScanSummary { id: string; finishedAt: string; score: number; counts: DoctorScan['counts']; opened: number; closed: number; trigger: string }
type Preview = FixPlan & { values?: { title?: string; description?: string }; source?: string }

const SEV_TONE = { error: 'danger', warning: 'warning', notice: 'neutral' } as const
const PAGE = 40

/** Admin tab each "needs your input" issue opens. */
const MANUAL_TAB: Record<string, string> = { analytics: 'analytics', schema: 'schema' }

function useDoctor() {
  const apiError = useApiError()
  const { t } = useAdminT(messages)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [scan, setScan] = useState<DoctorScan | null>(null)
  const [scans, setScans] = useState<ScanSummary[]>([])
  const [history, setHistory] = useState<FixHistoryEntry[]>([])
  const [progress, setProgress] = useState<Progress | null>(null)
  /** Number of the loop that may go on: Stop, a new scan or leaving the tab gives out a new one. */
  const run = useRef(0)

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get('/api/admin/seo-doctor')
      setScan(data.scan || null)
      setScans(Array.isArray(data.scans) ? data.scans : [])
      setHistory(Array.isArray(data.history) ? data.history : [])
      setProgress(data.job || null)
      setLoadError(false)
      return data.job as Progress | null
    } catch { setLoadError(true); return null } finally { setLoading(false) }
  }, [])

  /** Calls "step" until the job is done (each call is one short server run). */
  const drive = useCallback(async () => {
    const mine = ++run.current
    try {
      for (let i = 0; i < 200; i++) {
        const { data } = await axios.post('/api/admin/seo-doctor', { action: 'step' })
        if (run.current !== mine) return
        if (data.scan) { toast.success(t('scanDone')); break }
        if (!data.progress) break
        setProgress(data.progress)
      }
    } catch (e) {
      if (run.current !== mine) return
      toast.error(apiError(e, t('scanFailed')))
    }
    setProgress(null)
    await load()
  }, [apiError, load, t])

  useEffect(() => {
    let left = false
    load().then(job => { if (job && !left) drive() })
    return () => { left = true; run.current++ }
  }, [load, drive])

  const start = async (base: 'site' | 'current') => {
    try {
      const { data } = await axios.post('/api/admin/seo-doctor', { action: 'start', base })
      setProgress(data.progress)
      drive()
    } catch (e) { toast.error(apiError(e, t('scanFailed'))) }
  }
  const cancel = async () => {
    run.current++
    try { await axios.post('/api/admin/seo-doctor', { action: 'cancel' }) } catch { /* the next load shows the state */ }
    setProgress(null)
    load()
  }
  return { loading, loadError, scan, scans, history, progress, load, start, cancel, apiError }
}

export function DoctorTab({ s }: { s: SeoState }) {
  const { t, fmtNumber, fmtDateTime } = useAdminT(messages)
  const d = useDoctor()
  const [base, setBase] = useState<'site' | 'current'>('site')
  const [sev, setSev] = useState<'all' | 'error' | 'warning' | 'notice'>('all')
  const [kind, setKind] = useState<'all' | 'fix' | 'code' | 'manual'>('all')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [preview, setPreview] = useState<{ issue: DoctorIssue | null; plan: Preview | null; loading: boolean; ai: boolean } | null>(null)
  const [edit, setEdit] = useState<{ title?: string; description?: string }>({})
  const [applying, setApplying] = useState(false)
  const [bulkOpen, setBulkOpen] = useState(false)
  /** What "Fix all safe" would change now (null while it is read). */
  const [safeFixes, setSafeFixes] = useState<SafeFix[] | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [undoing, setUndoing] = useState<string | null>(null)
  const [conflict, setConflict] = useState<FixHistoryEntry | null>(null)

  const scanAt = d.scan?.finishedAt
  const { setDoctorAt } = s
  useEffect(() => { if (scanAt) setDoctorAt(scanAt) }, [scanAt, setDoctorAt])

  const text = (key: string, params?: Record<string, string | number>) => t(key as Msg, params)
  const issues = d.scan?.issues || []
  const safeCount = useMemo(() => new Set(issues.filter(i => i.safe && i.fix).map(i => JSON.stringify(i.fix))).size, [issues])
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return issues.filter(i => (sev === 'all' || i.severity === sev)
      && (kind === 'all' || (kind === 'fix' ? !!i.fix : kind === 'code' ? !!i.code && !i.fix : !!i.manual))
      && (!needle || i.page.toLowerCase().includes(needle) || i.check.includes(needle) || text('c_' + i.check).toLowerCase().includes(needle)))
  }, [issues, sev, kind, q]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setLimit(PAGE), [sev, kind, q])

  const openPreview = async (issue: DoctorIssue | null, fix: FixSpec, ai = true) => {
    setPreview({ issue, plan: null, loading: true, ai })
    try {
      const { data } = await axios.post('/api/admin/seo-doctor', { action: 'preview', fix, ai })
      setPreview({ issue, plan: data, loading: false, ai })
      setEdit(data.values || {})
    } catch (e) {
      toast.error(d.apiError(e, t('fixFailed')))
      setPreview(null)
    }
  }
  const apply = async () => {
    if (!preview?.plan) return
    setApplying(true)
    try {
      const { data } = await axios.post('/api/admin/seo-doctor', {
        action: 'apply', fix: preview.plan.spec, values: preview.plan.spec.type === 'page_meta' ? edit : undefined,
        issueId: preview.issue?.id, check: preview.issue?.check,
      })
      toast.success(data.noop ? t('nothingToChange') : t('applied'))
      setPreview(null)
      await d.load()
      s.reload?.()
    } catch (e) { toast.error(d.apiError(e, t('fixFailed'))) }
    setApplying(false)
  }
  const openBulk = async () => {
    setSafeFixes(null)
    setBulkOpen(true)
    try { setSafeFixes((await axios.post('/api/admin/seo-doctor', { action: 'preview_safe' })).data.fixes || []) }
    catch (e) { toast.error(d.apiError(e, t('fixFailed'))); setBulkOpen(false) }
  }
  const applySafe = async () => {
    setBulkBusy(true)
    try {
      const { data } = await axios.post('/api/admin/seo-doctor', { action: 'apply_safe' })
      toast.success(t('safeApplied', { n: (data.applied || []).length }))
      setBulkOpen(false)
      await d.load()
      s.reload?.()
    } catch (e) { toast.error(d.apiError(e, t('fixFailed'))) }
    setBulkBusy(false)
  }
  const undo = async (h: FixHistoryEntry, force = false) => {
    setUndoing(h.id)
    try {
      await axios.post('/api/admin/seo-doctor', { action: 'undo', id: h.id, force })
      toast.success(t('undoDone'))
      setConflict(null)
      await d.load()
      s.reload?.()
    } catch (e) {
      const err = e as { response?: { data?: { code?: string } } }
      if (err.response?.data?.code === 'undo_conflict') setConflict(h)
      else toast.error(d.apiError(e, t('fixFailed')))
    }
    setUndoing(null)
  }

  const host = s.siteUrl.replace(/^https?:\/\//, '')
  const scoreSeries = d.scans.map(x => x.score).slice(-30)
  const pageHref = (i: DoctorIssue) => (i.page && i.page.startsWith('/') && !/\.(txt|xml)$/.test(i.page)
    ? s.siteUrl + i.page + (i.lang && i.lang !== 'ar' && !i.page.includes('/docs') ? `?lang=${i.lang}` : '') : null)

  if (d.loading) return <div className="space-y-4"><Skeleton className="h-40 rounded-card" /><Skeleton className="h-96 rounded-card" /></div>
  if (d.loadError) return <EmptyState variant="card" icon={WrenchScrewdriverIcon} title={t('loadFailed')} action={<Button size="sm" onClick={() => d.load()}>{t('retry')}</Button>} />

  const c = d.scan?.counts
  return (
    <div className="space-y-5">
      {/* Summary + run */}
      <SeoCard icon={WrenchScrewdriverIcon} title={t('doctor')} subtitle={t('doctorHint')}>
        {/* Controls under the header so they wrap on phones. */}
        <div className="flex flex-wrap items-center gap-2">
          <Select size="sm" className="min-w-0 flex-1 sm:max-w-xs" aria-label={t('scanTarget')} value={base} onChange={e => setBase(e.target.value as 'site' | 'current')} disabled={!!d.progress}
            options={[{ value: 'site', label: t('targetSite', { host }) }, { value: 'current', label: t('targetCurrent') }]} />
          {d.progress
            ? <Button size="sm" variant="secondary" icon={StopIcon} onClick={d.cancel}>{t('cancelScan')}</Button>
            : <Button size="sm" icon={d.scan ? ArrowPathIcon : BeakerIcon} onClick={() => d.start(base)}>{d.scan ? t('rescan') : t('runScan')}</Button>}
        </div>
        {d.progress && (
          <div className="space-y-1.5" aria-live="polite">
            <ProgressBar value={d.progress.finishing ? d.progress.total : d.progress.done} max={Math.max(1, d.progress.total)} size="sm" aria-label={t('scanning')} />
            <p className="text-xs text-muted">{d.progress.finishing ? t('finishing') : t('scanProgress', { done: fmtNumber(d.progress.done), total: fmtNumber(d.progress.total) })}</p>
          </div>
        )}
        {!d.scan && !d.progress && (
          <EmptyState size="sm" icon={BeakerIcon} title={t('noScanTitle')} description={t('noScanBody')}
            action={<Button size="sm" icon={BeakerIcon} onClick={() => d.start(base)}>{t('runScan')}</Button>} />
        )}
        {d.scan && c && (
          <>
            <div className="grid gap-3 sm:grid-cols-[auto_1fr] sm:items-center">
              <div className="flex items-center gap-4">
                <ScoreRing value={d.scan.score} size={72} label={t('score')} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">{t('score')}</p>
                  <p className="text-xs text-muted">{t('scoreHint')}</p>
                </div>
              </div>
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {([['errors', c.error, 'text-danger'], ['warnings', c.warning, 'text-warning'], ['notices', c.notice, 'text-muted'], ['pagesChecked', c.pages, 'text-ink']] as const).map(([k, v, tone]) => (
                  <li key={k} className="rounded-xl bg-surface-2 px-3 py-2.5">
                    <p className={cn('tabular text-xl font-bold', tone)}>{fmtNumber(v)}</p>
                    <p className="text-2xs text-muted">{t(k)}</p>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
              <span className="inline-flex items-center gap-1"><ClockIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('lastScan', { when: fmtDateTime(d.scan.finishedAt) })} · {d.scan.trigger === 'cron' ? t('byCron') : t('byHand')}</span>
              <span dir="ltr">{t('origin', { host: d.scan.origin.replace(/^https?:\/\//, '') })}</span>
              <span>{t('fixableN', { n: fmtNumber(c.fixable) })}</span>
              <span className="text-success">{t('closed', { n: fmtNumber(d.scan.closed.length) })}</span>
              <span className="text-danger">{t('opened', { n: fmtNumber(d.scan.opened.length) })}</span>
            </div>
            {d.scan.partial && <Notice tone="warning">{t('partial')}</Notice>}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted">{t('dailyNote')}</p>
              <Button size="sm" variant="secondary" icon={SparklesIcon} disabled={!safeCount || !!d.progress} onClick={openBulk}>{t('fixAllSafe', { n: safeCount })}</Button>
            </div>
          </>
        )}
      </SeoCard>

      <div className="grid gap-5 xl:grid-cols-3">
        {/* Issues */}
        <SeoCard className="min-w-0 xl:col-span-2" title={t('issuesShown', { n: fmtNumber(filtered.length) })} padding="none" headerClassName="px-5 pt-5 sm:px-6">
          <div className="grid gap-2 px-5 sm:grid-cols-[1fr_auto_auto] sm:px-6">
            <SearchInput size="sm" value={q} onChange={setQ} placeholder={t('searchPage')} aria-label={t('searchPage')} />
            <Select size="sm" aria-label={t('filterSeverity')} value={sev} onChange={e => setSev(e.target.value as typeof sev)}
              options={[{ value: 'all', label: t('all') }, { value: 'error', label: t('errors') }, { value: 'warning', label: t('warnings') }, { value: 'notice', label: t('notices') }]} />
            <Select size="sm" aria-label={t('filterKind')} value={kind} onChange={e => setKind(e.target.value as typeof kind)}
              options={[{ value: 'all', label: t('all') }, { value: 'fix', label: t('kindFixable') }, { value: 'manual', label: t('kindManual') }, { value: 'code', label: t('kindCode') }]} />
          </div>
          {filtered.length === 0 ? (
            <p className="px-5 pb-5 pt-2 text-sm text-muted sm:px-6">{d.scan ? t('noIssues') : t('noScanBody')}</p>
          ) : (
            <ul className="divide-y divide-line-soft border-t border-line-soft">
              {filtered.slice(0, limit).map(i => {
                const href = pageHref(i)
                return (
                  <li key={i.id} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-start sm:gap-3 sm:px-6">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge size="sm" tone={SEV_TONE[i.severity]}>{t(i.severity === 'error' ? 'sevError' : i.severity === 'warning' ? 'sevWarning' : 'sevNotice')}</Badge>
                        <p className="text-sm font-medium text-ink">{text('c_' + i.check)}</p>
                        {i.safe && i.fix && <Badge size="sm" tone="success">{t('safe')}</Badge>}
                      </div>
                      <p className="break-words text-xs text-body">{text('e_' + i.check, i.params)}</p>
                      <p className="flex flex-wrap items-center gap-1.5 text-2xs text-muted">
                        {i.page
                          ? <span dir="ltr" className="break-all font-mono">{i.page}</span>
                          : <span>{t('sitewide')}</span>}
                        {i.lang && <Badge size="sm" tone="neutral"><span dir="ltr">{i.lang}</span></Badge>}
                        {href && <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center text-link hover:text-link-hover" aria-label={t('openPage')}><ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden="true" /></a>}
                      </p>
                    </div>
                    <div className="shrink-0">
                      {i.fix
                        ? <Button size="xs" icon={WrenchScrewdriverIcon} onClick={() => openPreview(i, i.fix!)}>{t('fix')}</Button>
                        : i.manual
                          ? <Button size="xs" variant="secondary" icon={Cog6ToothIcon} onClick={() => s.setTab(MANUAL_TAB[i.manual!] || 'meta')}>{t('setUp')}</Button>
                          : <Badge size="sm" tone="violet"><span className="inline-flex items-center gap-1"><CodeBracketIcon className="h-3 w-3" aria-hidden="true" />{t('needsCode')}</span></Badge>}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {filtered.length > limit && (
            <div className="px-5 pb-5 pt-3 sm:px-6"><Button size="sm" variant="ghost" onClick={() => setLimit(l => l + PAGE)}>{t('showMore')}</Button></div>
          )}
        </SeoCard>

        <div className="min-w-0 space-y-5">
          {/* Trend */}
          <SeoCard title={t('trend')} subtitle={t('trendHint')}>
            {scoreSeries.length < 2
              ? <p className="text-sm text-muted">{t('notEnoughScans')}</p>
              : (
                <div className="space-y-2">
                  <Sparkline data={scoreSeries} height={64} ariaLabel={t('trend')} />
                  <ul className="space-y-1 text-2xs text-muted">
                    {d.scans.slice(-5).reverse().map(x => (
                      <li key={x.id} className="flex items-center justify-between gap-2">
                        <span>{fmtDateTime(x.finishedAt)}</span>
                        <span className="flex items-center gap-2">
                          <span className="text-success">{t('closed', { n: x.closed })}</span>
                          <span className="text-danger">{t('opened', { n: x.opened })}</span>
                          <span className="tabular font-semibold text-ink">{x.score}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
          </SeoCard>

          {/* History */}
          <SeoCard icon={ClockIcon} title={t('history')} subtitle={t('historyHint')}>
            {d.history.length === 0 ? <p className="text-sm text-muted">{t('noHistory')}</p> : (
              <ul className="max-h-[520px] space-y-2 overflow-y-auto pe-1">
                {d.history.slice(0, 50).map(h => (
                  <li key={h.id} className={cn('rounded-xl bg-surface-2 p-3', h.undoneAt && 'opacity-60')}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{h.check ? text('c_' + h.check) : h.spec.type}</p>
                        <p className="text-2xs text-muted">{fmtDateTime(h.at)}{h.source === 'bulk' ? ` · ${t('bulk')}` : ''}</p>
                      </div>
                      {h.undoneAt
                        ? <Badge size="sm" tone="neutral">{t('undone')}</Badge>
                        : <Button size="xs" variant="ghost" icon={ArrowUturnLeftIcon} loading={undoing === h.id} onClick={() => undo(h)}>{t('undo')}</Button>}
                    </div>
                    <ul className="mt-1.5 space-y-0.5">
                      {h.preview.slice(0, 3).map((p, k) => (
                        <li key={k} className="break-words text-2xs text-body"><span className="font-mono text-muted" dir="ltr">{p.label}</span>: <span dir="auto">{p.after}</span></li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )}
          </SeoCard>
        </div>
      </div>

      {/* Fix preview */}
      <Modal open={!!preview} onClose={() => !applying && setPreview(null)} size="lg" title={t('previewTitle')} description={t('previewHint')}
        footer={<>
          <Button variant="ghost" onClick={() => setPreview(null)} disabled={applying}>{t('close')}</Button>
          <Button loading={applying} disabled={!preview?.plan || !!preview.plan.error || preview.loading} onClick={apply}>{t('apply')}</Button>
        </>}>
        {preview?.loading && <div className="space-y-2"><Skeleton className="h-6" /><Skeleton className="h-20" /></div>}
        {preview?.plan && (
          <div className="space-y-4">
            {preview.issue && (
              <div className="rounded-xl bg-surface-2 p-3">
                <p className="text-sm font-medium text-ink">{text('c_' + preview.issue.check)}</p>
                <p className="mt-0.5 break-words text-xs text-body">{text('e_' + preview.issue.check, preview.issue.params)}</p>
              </div>
            )}
            {preview.plan.error && <Notice tone="danger">{preview.plan.error}</Notice>}
            {preview.plan.noop && <Notice tone="success">{t('nothingToChange')}</Notice>}
            {preview.plan.spec.type === 'page_meta' && preview.plan.values ? (
              <div className="space-y-3">
                <Notice tone="info">{preview.plan.source === 'ai' ? t('generatedAi') : t('generatedTemplate')}</Notice>
                {'title' in (preview.plan.values || {}) && preview.plan.values.title !== undefined && (
                  <Field label={t('newTitle')} labelAction={<CharCount n={(edit.title || '').length} max={60} />}>
                    <Input dir="auto" lang={preview.plan.spec.lang} value={edit.title || ''} onChange={e => setEdit(v => ({ ...v, title: e.target.value }))} />
                  </Field>
                )}
                {preview.plan.values.description !== undefined && (
                  <Field label={t('newDescription')} labelAction={<CharCount n={(edit.description || '').length} max={160} />}>
                    <Textarea rows={3} dir="auto" lang={preview.plan.spec.lang} value={edit.description || ''} onChange={e => setEdit(v => ({ ...v, description: e.target.value }))} />
                  </Field>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="xs" variant="secondary" icon={SparklesIcon} onClick={() => openPreview(preview.issue, preview.plan!.spec, true)}>{t('regenerateAi')}</Button>
                  <Button size="xs" variant="ghost" onClick={() => openPreview(preview.issue, preview.plan!.spec, false)}>{t('useTemplate')}</Button>
                </div>
              </div>
            ) : null}
            {preview.plan.preview.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-[420px] text-start text-xs">
                  <thead className="bg-surface-2 text-muted">
                    <tr><th className="px-3 py-2 text-start font-medium">{t('field')}</th><th className="px-3 py-2 text-start font-medium">{t('before')}</th><th className="px-3 py-2 text-start font-medium">{t('after')}</th></tr>
                  </thead>
                  <tbody className="divide-y divide-line-soft">
                    {preview.plan.preview.map((p, k) => (
                      <tr key={k} className="align-top">
                        <td className="px-3 py-2 font-mono text-2xs text-muted" dir="ltr">{p.label}</td>
                        <td className="max-w-[260px] whitespace-pre-wrap break-words px-3 py-2 text-danger" dir="auto">{p.before}</td>
                        <td className="max-w-[260px] whitespace-pre-wrap break-words px-3 py-2 text-success" dir="auto">{preview.plan!.spec.type === 'page_meta' ? (p.label.startsWith('title') ? edit.title : edit.description) || p.after : p.after}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal open={bulkOpen} onClose={() => !bulkBusy && setBulkOpen(false)} size="lg" title={t('fixAllSafeTitle')} description={t('fixAllSafeBody')}
        footer={<>
          <Button variant="ghost" onClick={() => setBulkOpen(false)} disabled={bulkBusy}>{t('close')}</Button>
          <Button loading={bulkBusy} disabled={!safeFixes?.length} onClick={applySafe}>{safeFixes?.length ? t('fixAllSafe', { n: safeFixes.length }) : t('apply')}</Button>
        </>}>
        {!safeFixes ? <div className="space-y-2"><Skeleton className="h-6" /><Skeleton className="h-20" /></div>
          : !safeFixes.length ? <Notice tone="success">{t('nothingToChange')}</Notice> : (
            <ul className="space-y-2">
              {safeFixes.map(f => (
                <li key={f.issue.id} className="rounded-xl border border-line-soft p-3">
                  <p className="text-sm font-medium text-ink">{text('c_' + f.issue.check)}</p>
                  {f.preview.map((p, k) => (
                    <p key={k} className="mt-1 break-words text-xs text-body">
                      <bdi className="font-mono text-2xs text-muted">{p.label}</bdi>{': '}
                      <bdi className="text-danger">{p.before.slice(0, 200)}</bdi>{' '}<span className="inline-block rtl:-scale-x-100">→</span>{' '}<bdi className="text-success">{p.after.slice(0, 200)}</bdi>
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}
      </Modal>
      <ConfirmDialog open={!!conflict} onClose={() => setConflict(null)} onConfirm={() => { if (conflict) undo(conflict, true) }} loading={!!undoing} destructive
        title={t('undoConflictTitle')} description={t('undoConflictBody')} confirmLabel={t('undoAnyway')} />
    </div>
  )
}
