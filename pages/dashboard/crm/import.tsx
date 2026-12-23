import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import {
  ArrowPathIcon, ArrowUpTrayIcon, CheckCircleIcon, DocumentArrowUpIcon, ExclamationTriangleIcon, LockClosedIcon, SparklesIcon, TableCellsIcon,
  UserGroupIcon, ArrowTopRightOnSquareIcon, ClockIcon, ArrowUturnLeftIcon, BeakerIcon, ArrowsRightLeftIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, Input, PageHeader, ProgressBar, Select, Skeleton, StatCard, Table, TBody, TD, TH, THead, TR, cn,
} from '@/components/ui'
import { usePermissions } from '@/components/layout/usePermissions'
import { errMessage, type PublicConnection } from '@/components/crm-integrations/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/import'
import { CORE_TARGETS, MAX_IMPORT_ROWS, columnKeys, fieldLabels, guessMapping, planImport, type Candidate, type ImportPlan, type ImportTarget, type Strategy, type Verdict } from '@/lib/integrations/import'
import { readXlsx } from '@/lib/integrations/xlsx'
import { importParts } from '@/lib/import-parts'
import type { FileEncoding } from '@/lib/csv-file'
import { EncodingChoice } from '@/components/contacts/EncodingChoice'
import { LeftOutList, type LeftOutGroup } from '@/components/contacts/LeftOutList'
import { useImportInfo } from '@/components/contacts/useImportInfo'
import { textFileRows } from '@/components/whitelabel-migrate/file-rows'
import { useCountryCodes } from '@/components/contacts/useCountryCodes'
import importerMessages from '@/locales/dashboard/whitelabel-migrate/importers'
import { ImportMoreSources, type LoadedRows } from '@/components/whitelabel-migrate/ImportMoreSources'
import { WhatsAppChatImport } from '@/components/whitelabel-migrate/WhatsAppChatImport'
import { DryRunPanel, type DryRunResult } from '@/components/whitelabel-migrate/DryRunPanel'
import type { ParsedChat } from '@/lib/integrations/importers/whatsapp-chat'

type Key = keyof typeof messages.en
type IKey = keyof typeof importerMessages.en
type Source = 'file' | 'hubspot' | 'zoho_crm'
type Step = 'source' | 'map' | 'preview' | 'done' | 'chat'
type Loaded = LoadedRows
type Sample = Pick<Candidate, 'row' | 'phone' | 'name' | 'email' | 'error'> & { existing_name?: string | null }
interface Preview { counts: Record<Verdict, number>; samples: Record<Verdict, Sample[]> }
/** What the server has saved so far; `parts` is where a stopped import goes on. */
interface Run { parts: number; rows: number; jobId: string | null; created: number; updated: number; limited: number; leftOut: Array<{ row: number; reason: string }> }
interface Job { id: string; source: string; file_name: string | null; status: string; total_rows: number; created_count: number; updated_count: number; skipped_count: number; invalid_count: number; notes_count?: number; created_at: string; can_rollback?: boolean }

interface RollbackCounts { deleted: number; restored: number; notes: number; kept: number; done: boolean; bin_days: number | null }

const MAX_BYTES = 5 * 1024 * 1024
const VERDICTS = ['new', 'update', 'email_match', 'duplicate_in_file', 'invalid', 'hidden'] as const
const VERDICT_TONE = { new: 'success', update: 'brand', email_match: 'warning', duplicate_in_file: 'neutral', invalid: 'danger', hidden: 'neutral' } as const

export default function ImportContactsPage() {
  const { t, lang, fmtNumber, fmtRelative, locale } = useT(messages)
  const { t: ti } = useT(importerMessages)
  const countryCodes = useCountryCodes(locale, t('cc_none'))
  const router = useRouter()
  const perms = usePermissions()
  const canEdit = perms.can('contacts', 'edit')
  const { data: info, isLoading, error: loadError, refetch } = useQuery('crm-import-info', () => axios.get('/api/integrations/import/jobs').then(r => r.data as { allowed: boolean; zoho: PublicConnection[]; zoho_oauth_ready: boolean; jobs: Job[]; rollback_days?: number }), { retry: 1 })

  const [step, setStep] = useState<Step>('source')
  const [source, setSource] = useState<Source>('file')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [mapping, setMapping] = useState<Record<string, ImportTarget>>({})
  const { countryCode, fields } = useImportInfo()
  const [pickedCc, setDefaultCc] = useState<string | null>(null)
  const defaultCc = pickedCc ?? countryCode
  const [tag, setTag] = useState('')
  const [strategy, setStrategy] = useState<Strategy>('merge')
  const [plan, setPlan] = useState<ImportPlan | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [run, setRun] = useState<Run | null>(null)
  const [result, setResult] = useState<{ created: number; updated: number; skipped: number; invalid: number; limited: number; groups: LeftOutGroup[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [hubToken, setHubToken] = useState('')
  const [dragging, setDragging] = useState(false)
  const [chat, setChat] = useState<{ chat: ParsedChat; name: string } | null>(null)
  const [dry, setDry] = useState<DryRunResult | null>(null)
  const [rollbackJob, setRollbackJob] = useState<Job | null>(null)
  const projectId = typeof router.query.project === 'string' && /^[0-9a-f-]{36}$/i.test(router.query.project) ? router.query.project : null
  // Errors from the extra sources: their own codes first (rollback, chat), then the import page's.
  const showError = (msg: string | null, e?: unknown) => {
    if (msg !== null || !e) { setError(msg); return }
    const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
    const k = code ? (`err_${code}` as IKey) : null
    setError(k && k in importerMessages.en ? ti(k) : errMessage(e, t as never))
  }
  const sourceLabel = (src: string) => (`s_${src}` in messages.en ? t(`s_${src}` as Key) : `s_${src}` in importerMessages.en ? ti(`s_${src}` as IKey) : src)
  // What a rollback would do, shown before it is confirmed.
  const rollbackPlan = useQuery(['crm-import-rollback', rollbackJob?.id], () => axios.post('/api/integrations/import/rollback', { job_id: rollbackJob!.id, preview: true }).then(r => r.data as RollbackCounts),
    { enabled: !!rollbackJob, retry: false, cacheTime: 0, onError: e => { showError(null, e); setRollbackJob(null) } })
  const rollback = async () => {
    if (!rollbackJob) return
    setBusy(true); setError(null)
    try {
      let r: { data: RollbackCounts }
      do r = await axios.post('/api/integrations/import/rollback', { job_id: rollbackJob.id }); while (!r.data.done)
      toast.success(ti('rollback_done', { deleted: fmtNumber(r.data.deleted), restored: fmtNumber(r.data.restored), notes: fmtNumber(r.data.notes), kept: fmtNumber(r.data.kept) }))
      refetch()
    } catch (e) { showError(null, e) }
    finally { setBusy(false); setRollbackJob(null) }
  }

  useEffect(() => {
    if (router.query.connected && router.query.source === 'zoho') { setSource('zoho_crm'); refetch() }
    if (router.query.oauth_error) toast.error(t('err_oauth'))
    if (router.query.connected || router.query.oauth_error) router.replace({ pathname: router.pathname }, undefined, { shallow: true })
  }, [router.query.connected, router.query.oauth_error]) // eslint-disable-line react-hooks/exhaustive-deps

  const reset = () => { setStep('source'); setLoaded(null); setPlan(null); setPreview(null); setRun(null); setResult(null); setError(null); setMapping({}); setProgress(0); setChat(null); setDry(null); setDefaultCc(null) }

  const acceptRows = (l: Loaded) => {
    if (!l.rows.length) { setError(t('err_empty')); return }
    setError(null)
    setLoaded(l)
    setMapping(guessMapping(l.headers))
    setStep('map')
  }

  const readFile = async (file: File) => {
    setError(null)
    if (file.size > MAX_BYTES) { setError(t('err_too_big')); return }
    if (/\.xlsx$/i.test(file.name)) {
      setBusy(true)
      try {
        const sheet = await readXlsx(new Uint8Array(await file.arrayBuffer()))
        if (sheet) acceptRows({ source: 'xlsx', name: file.name, ...sheet })
        else setError(t('err_invalid_file'))
      } catch { setError(t('err_read')) }
      finally { setBusy(false) }
      return
    }
    if (!/\.(csv|txt)$/i.test(file.name) && file.type !== 'text/csv') { setError(t('err_type')); return }
    try {
      const rows = textFileRows('csv', file.name, new Uint8Array(await file.arrayBuffer()), lang)
      if (rows) acceptRows(rows); else setError(t('err_empty'))
    } catch { setError(t('err_read')) }
  }
  /** The names looked wrong: the same file with its letters read another way. */
  const readAs = (encoding: FileEncoding) => {
    if (!loaded?.file) return
    const rows = textFileRows(loaded.source as 'csv' | 'google_contacts' | 'vcard', loaded.name, loaded.file.bytes, lang, encoding)
    if (rows) acceptRows(rows)
  }

  const fetchSource = async (src: 'hubspot' | 'zoho_crm', connectionId?: string) => {
    setBusy(true); setError(null); setProgress(0)
    try {
      const rows: Record<string, string>[] = []
      let headers: string[] = []
      let cursor: string | null = null
      do {
        const r: { data: { headers: string[]; rows: Record<string, string>[]; next: string | null } } = await axios.post('/api/integrations/import/source', { source: src, token: src === 'hubspot' ? hubToken.trim() : undefined, connection_id: connectionId, cursor })
        headers = r.data.headers
        rows.push(...r.data.rows)
        cursor = r.data.next
        setProgress(rows.length)
      } while (cursor && rows.length < MAX_IMPORT_ROWS)
      acceptRows({ source: src, name: src === 'hubspot' ? 'HubSpot' : 'Zoho CRM', headers, rows: rows.slice(0, MAX_IMPORT_ROWS), truncated: !!cursor })
    } catch (e) { setError(errMessage(e, t as never)) }
    finally { setBusy(false) }
  }

  const connectZoho = async () => {
    setBusy(true)
    try {
      const r = await axios.post('/api/integrations/oauth/start', { provider: 'zoho_crm', import_only: true, return_to: '/dashboard/crm/import?source=zoho' })
      window.location.href = r.data.url
    } catch (e) { setError(errMessage(e, t as never)); setBusy(false) }
  }

  /** Files show the line number of a spreadsheet, whose first line holds the column names. */
  const inFile = <T extends { row: number }>(x: T): T => (['csv', 'xlsx', 'google_contacts'].includes(loaded?.source || '') ? { ...x, row: x.row + 1 } : x)

  // The rows go to the server in parts: the host limits the size and the time of one request.
  const runPreview = async () => {
    if (!loaded) return
    setBusy(true); setError(null)
    try {
      const p = planImport(loaded.rows, mapping, defaultCc)
      const next: Preview = {
        counts: { new: 0, update: 0, email_match: 0, hidden: 0, duplicate_in_file: p.repeated.length, invalid: p.invalid.length },
        samples: { new: [], update: [], email_match: [], hidden: [], duplicate_in_file: p.repeated.slice(0, 5).map(inFile), invalid: p.invalid.slice(0, 5).map(inFile) },
      }
      for (const part of importParts(p.ready, 2000)) {
        const { data } = await axios.post<Preview>('/api/integrations/import/preview', { rows: part.map(r => r.data), mapping: p.mapping, default_cc: defaultCc })
        for (const v of VERDICTS) {
          next.counts[v] += data.counts[v] || 0
          next.samples[v].push(...(data.samples[v] || []).map(x => inFile({ ...x, row: part[x.row - 1].row })))
        }
      }
      setPlan(p); setPreview(next); setDry(null); setRun(null); setStep('preview')
    } catch (e) { setError(errMessage(e, t as never)) }
    finally { setBusy(false) }
  }

  /** The new fields whose key does not say what they hold keep the header of their column as their name. */
  const newLabels = () => fieldLabels(loaded!.headers.flatMap(h => (mapping[h]?.startsWith('var:') ? [{ header: h, key: mapping[h].slice(4) }] : [])), fields)
  const partBody = (p: ImportPlan, part: ImportPlan['ready']) => ({
    rows: part.map(r => r.data), mapping: p.mapping, strategy, source: loaded!.source, file_name: loaded!.name, default_cc: defaultCc, tag,
  })

  const dryRun = async () => {
    if (!plan) return
    setBusy(true); setError(null)
    try {
      const sum: DryRunResult & { room: number | null } = { created: 0, updated: 0, skipped: plan.repeated.length, invalid: plan.invalid.length, limited: 0, changes: [], room: null }
      for (const part of importParts(plan.ready, 2000)) {
        const { data } = await axios.post<typeof sum>('/api/integrations/import/commit', { ...partBody(plan, part), dry_run: true })
        sum.created += data.created + data.limited // new contacts; the plan's limit is applied to their total below
        sum.updated += data.updated
        sum.skipped += data.skipped
        sum.room = data.room
        sum.changes = [...sum.changes!, ...(data.changes || []).map(c => inFile({ ...c, row: part[c.row - 1].row }))].slice(0, 20)
      }
      if (sum.room !== null) { sum.limited = Math.max(0, sum.created - sum.room); sum.created -= sum.limited }
      setDry(sum)
    } catch (e) { setError(errMessage(e, t as never)) }
    finally { setBusy(false) }
  }

  const commit = async () => {
    if (!plan) return
    const parts = importParts(plan.ready, 500)
    let at: Run = run || { parts: 0, rows: 0, jobId: null, created: 0, updated: 0, limited: 0, leftOut: [] }
    setRun(at); setBusy(true); setError(null)
    try {
      while (at.parts < parts.length) {
        const part = parts[at.parts]
        const { data } = await axios.post('/api/integrations/import/commit', {
          ...partBody(plan, part), total_rows: plan.total, invalid_rows: plan.invalid.length,
          field_labels: at.jobId ? undefined : newLabels(), job_id: at.jobId || undefined, more: at.parts < parts.length - 1, project_id: projectId || undefined,
        })
        at = { parts: at.parts + 1, rows: at.rows + part.length, jobId: data.job_id, created: data.batch.created, updated: data.batch.updated, limited: at.limited + data.limited,
          leftOut: [...at.leftOut, ...((data.left_out || []) as Run['leftOut']).map(x => inFile({ row: part[x.row - 1].row, reason: x.reason }))] }
        setRun(at)
      }
      const { created, updated, limited } = at
      const skipped = Math.max(0, plan.total - created - updated - limited - plan.invalid.length)
      const why = (reason: string) => at.leftOut.filter(x => x.reason === reason).map(x => x.row)
      const named = (['email_match', 'hidden', 'not_saved'] as const).map(r => ({ text: t(`x_${r}`), rows: why(r) }))
      setResult({
        created, updated, limited, skipped, invalid: plan.invalid.length,
        groups: [
          ...(['missing_phone', 'invalid_phone', 'excel_phone', 'local_phone'] as const).map(k => ({ text: t(`e_${k}`), rows: plan.invalid.filter(c => c.error === k).map(c => inFile(c).row) })),
          { text: t('x_repeated'), rows: plan.repeated.map(c => inFile(c).row) },
          ...named, { text: t('x_limited'), rows: why('limited'), n: limited },
          { text: t('x_unchanged'), n: Math.max(0, skipped - plan.repeated.length - named.reduce((n, g) => n + g.rows.length, 0)) },
        ],
      })
      setStep('done')
    } catch (e) { showError(null, e) }
    finally { setBusy(false); refetch() }
  }

  const badNumbers = (kind: Candidate['error']) => plan?.invalid.filter(c => c.error === kind).length || 0
  const hasPhone = Object.values(mapping).includes('phone')
  const zoho = info?.zoho?.[0]
  const ownKeys = columnKeys(loaded?.headers || [], fields)
  const targetOptions = (h: string) => [
    { value: 'ignore', label: t('t_ignore') },
    ...CORE_TARGETS.map(tg => ({ value: tg, label: t(`t_${tg}` as Key) })),
    ...(ownKeys[h] && !fields.some(f => f.key === ownKeys[h]) ? [{ value: `var:${ownKeys[h]}`, label: t('t_new_field', { key: ownKeys[h] }) }] : []),
    ...fields.map(f => ({ value: `var:${f.key}`, label: t('t_field', { label: f.label }) })),
  ]

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={step !== 'source' && !busy ? <Button variant="secondary" icon={ArrowPathIcon} onClick={reset}>{t('start_over')}</Button> : undefined} />

        {isLoading ? <Skeleton className="h-72 w-full rounded-card" /> : loadError ? (
          <EmptyState variant="card" icon={ExclamationTriangleIcon} title={t('load_error')} action={<Button variant="secondary" onClick={() => refetch()}>{t('retry')}</Button>} />
        ) : !info?.allowed ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={t('locked_title')} description={t('locked_desc')}
            action={<Button variant="dark" icon={SparklesIcon} href="/dashboard/billing">{t('upgrade')}</Button>} />
        ) : !canEdit ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={t('no_permission')} />
        ) : (
          <>
            <ol className="flex flex-wrap items-center gap-x-6 gap-y-2" aria-label={t('steps_aria')}>
              {(['source', 'map', 'preview', 'done'] as Step[]).map((s, i) => {
                const idx = ['source', 'map', 'preview', 'done'].indexOf(step === 'chat' ? 'map' : step)
                const done = i < idx
                const active = i === idx
                return (
                  <li key={s} className="flex items-center gap-2" aria-current={active ? 'step' : undefined}>
                    <span className={cn('flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold tabular',
                      done ? 'bg-brand-gradient text-[#04282C]' : active ? 'bg-ink text-canvas' : 'bg-surface-3 text-muted')}>{i + 1}</span>
                    <span className={cn('text-sm', active || done ? 'font-medium text-ink' : 'text-muted')}>{t(`step_${s}` as Key)}</span>
                  </li>
                )
              })}
            </ol>

            {error && step !== 'preview' && <p role="alert" className="rounded-card bg-danger-bg p-3 text-sm text-danger">{error}</p>}

            {step === 'source' && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                {/* File */}
                <Card className={cn('flex flex-col', source === 'file' && 'ring-2 ring-brand-teal/50')}>
                  <CardHeader icon={TableCellsIcon} title={t('src_file')} subtitle={t('src_file_desc')} />
                  <label onDragOver={e => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
                    onDrop={e => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files?.[0]; if (f) { setSource('file'); readFile(f) } }}
                    className={cn('mt-4 flex flex-1 cursor-pointer flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed p-6 text-center transition',
                      dragging ? 'border-brand-teal bg-chip' : 'border-line-strong hover:border-brand-teal hover:bg-surface-2')}>
                    <DocumentArrowUpIcon className="h-9 w-9 text-brand-ink" aria-hidden="true" />
                    <span className="text-sm font-medium text-ink">{busy && source === 'file' ? t('reading') : t('drop')}</span>
                    <span className="text-xs text-muted">{t('file_limits', { rows: fmtNumber(MAX_IMPORT_ROWS) })}</span>
                    <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="sr-only"
                      onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setSource('file'); readFile(f) } }} />
                  </label>
                </Card>

                {/* HubSpot */}
                <Card className={cn('flex flex-col', source === 'hubspot' && 'ring-2 ring-brand-teal/50')}>
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white p-2 shadow-card ring-1 ring-black/5" aria-hidden="true">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/brand/integrations/hubspot.svg" alt="" className="h-full w-full object-contain" />
                    </span>
                    <div className="min-w-0"><h2 className="font-semibold text-ink" dir="ltr">HubSpot</h2><p className="text-sm text-muted">{t('src_hubspot_desc')}</p></div>
                  </div>
                  <div className="mt-4 flex flex-1 flex-col gap-3">
                    <Field label={t('hubspot_token')} hint={t('hubspot_token_hint')}>
                      <Input dir="ltr" type="password" autoComplete="off" value={hubToken} onChange={e => { setHubToken(e.target.value); setSource('hubspot') }} placeholder="pat-…" />
                    </Field>
                    <div className="mt-auto">
                      <Button fullWidth variant="dark" loading={busy && source === 'hubspot'} disabled={!hubToken.trim() || busy} onClick={() => { setSource('hubspot'); fetchSource('hubspot') }}>
                        {busy && source === 'hubspot' && progress ? t('fetching', { n: fmtNumber(progress) }) : t('fetch_contacts')}
                      </Button>
                    </div>
                  </div>
                </Card>

                {/* Zoho */}
                <Card className={cn('flex flex-col', source === 'zoho_crm' && 'ring-2 ring-brand-teal/50')}>
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white p-2 shadow-card ring-1 ring-black/5" aria-hidden="true">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src="/brand/integrations/zoho.svg" alt="" className="h-full w-full object-contain" />
                    </span>
                    <div className="min-w-0"><h2 className="font-semibold text-ink" dir="ltr">Zoho CRM</h2><p className="text-sm text-muted">{t('src_zoho_desc')}</p></div>
                  </div>
                  <div className="mt-4 flex flex-1 flex-col gap-3">
                    {zoho ? (
                      <p className="flex items-center gap-2 text-sm text-success"><CheckCircleIcon className="h-5 w-5" aria-hidden="true" />{t('zoho_connected', { name: zoho.display_name || 'Zoho CRM' })}</p>
                    ) : !info.zoho_oauth_ready ? (
                      <p className="rounded-card bg-warning-bg p-3 text-sm text-warning">{t('zoho_unavailable')}</p>
                    ) : <p className="text-sm text-muted">{t('zoho_connect_hint')}</p>}
                    <div className="mt-auto">
                      {zoho ? (
                        <Button fullWidth variant="dark" loading={busy && source === 'zoho_crm'} disabled={busy} onClick={() => { setSource('zoho_crm'); fetchSource('zoho_crm', zoho.id) }}>
                          {busy && source === 'zoho_crm' && progress ? t('fetching', { n: fmtNumber(progress) }) : t('fetch_contacts')}
                        </Button>
                      ) : (
                        <Button fullWidth variant="secondary" iconEnd={ArrowTopRightOnSquareIcon} disabled={!info.zoho_oauth_ready || busy} onClick={connectZoho}>{t('zoho_connect')}</Button>
                      )}
                    </div>
                  </div>
                </Card>
              </div>
            )}

            {step === 'source' && (
              <ImportMoreSources disabled={busy} onError={showError}
                onRows={l => { setTag(t => t || (l.source !== 'vcard' && l.source !== 'google_contacts' ? l.name.split(' ')[0] : '')); acceptRows(l) }}
                onChat={(c, name) => { setChat({ chat: c, name }); setStep('chat') }} />
            )}

            {step === 'source' && !projectId && (
              <div className="flex flex-col gap-3 rounded-card border border-line-soft bg-surface-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex items-center gap-2 text-sm text-body"><ArrowsRightLeftIcon className="h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />{ti('migration_hint')}</p>
                <Button variant="secondary" size="sm" href="/dashboard/crm/migration">{ti('migration_cta')}</Button>
              </div>
            )}

            {step === 'chat' && chat && (
              <WhatsAppChatImport chat={chat.chat} fileName={chat.name} projectId={projectId} onError={showError} onDone={() => refetch()} />
            )}

            {step === 'map' && loaded && (
              <Card padding="none">
                <div className="flex flex-col gap-4 p-5 sm:p-6 lg:flex-row lg:items-start lg:justify-between">
                  <CardHeader icon={TableCellsIcon} title={t('map_title')} subtitle={t('map_desc', { name: loaded.name, n: fmtNumber(loaded.rows.length) })} />
                  <div className="grid gap-3 sm:grid-cols-2 lg:w-[420px]">
                    <Field label={t('default_cc')} hint={t('default_cc_hint')}>
                      <Select value={defaultCc} onChange={e => setDefaultCc(e.target.value)} options={countryCodes} />
                    </Field>
                    <Field label={t('tag_label')} hint={t('tag_hint')}><Input value={tag} maxLength={50} onChange={e => setTag(e.target.value)} placeholder={loaded.source === 'hubspot' ? 'HubSpot' : loaded.source === 'zoho_crm' ? 'Zoho' : ''} /></Field>
                    {loaded.file && <EncodingChoice value={loaded.file.encoding} onChange={readAs} className="sm:col-span-2" />}
                  </div>
                </div>
                {loaded.truncated && <p className="mx-5 mb-4 rounded-card bg-warning-bg p-3 text-sm text-warning sm:mx-6">{t('truncated', { n: fmtNumber(MAX_IMPORT_ROWS) })}</p>}
                <Table minWidth={640} dense>
                  <THead><TR><TH>{t('col_column')}</TH><TH>{t('col_sample')}</TH><TH>{t('col_target')}</TH></TR></THead>
                  <TBody>
                    {loaded.headers.map(h => (
                      <TR key={h}>
                        <TD><span className="font-medium text-ink" dir="auto">{h}</span></TD>
                        <TD className="max-w-[260px]"><span className="block truncate text-muted" dir="auto">{loaded.rows.slice(0, 3).map(r => r[h]).filter(Boolean).join(' · ') || '—'}</span></TD>
                        <TD className="w-[240px]">
                          <Select size="sm" aria-label={t('col_target_for', { col: h })} value={mapping[h] || 'ignore'}
                            onChange={e => {
                              const v = e.target.value as ImportTarget
                              setMapping(m => {
                                const next = { ...m }
                                // A field is filled from one column only.
                                if (v !== 'ignore') for (const k of Object.keys(next)) if (next[k] === v) next[k] = 'ignore'
                                next[h] = v
                                return next
                              })
                            }}
                            options={targetOptions(h)} />
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
                <div className="flex flex-col-reverse gap-3 border-t border-line-soft p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                  {!hasPhone ? <p className="text-sm text-danger">{t('err_missing_phone_column')}</p> : <span className="text-sm text-muted">{t('map_note')}</span>}
                  <Button onClick={runPreview} loading={busy} disabled={!hasPhone}>{t('check_duplicates')}</Button>
                </div>
              </Card>
            )}

            {step === 'preview' && preview && loaded && (
              <div className="space-y-5">
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
                  {/* Only somebody limited to some customers can meet hidden ones. */}
                  {VERDICTS.filter(v => v !== 'hidden' || preview.counts.hidden).map(v => <StatCard key={v} label={t(`v_${v}` as Key)} value={fmtNumber(preview.counts[v] || 0)} />)}
                </div>
                {(['excel_phone', 'local_phone'] as const).map(k => badNumbers(k) > 0 && (
                  <p key={k} className="flex items-start gap-2 rounded-card bg-warning-bg p-3 text-sm text-warning">
                    <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t(`w_${k}`, { n: fmtNumber(badNumbers(k)) })}
                  </p>
                ))}
                {plan && plan.badEmails > 0 && (
                  <p className="flex items-start gap-2 rounded-card bg-warning-bg p-3 text-sm text-warning">
                    <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('w_bad_email', { n: fmtNumber(plan.badEmails) })}
                  </p>
                )}
                <Card>
                  <CardHeader title={t('strategy_title')} subtitle={t('strategy_desc', { n: fmtNumber(preview.counts.update || 0) })} />
                  <div className="mt-4 grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t('strategy_title')}>
                    {(['merge', 'update', 'skip'] as Strategy[]).map(s => (
                      <button key={s} type="button" role="radio" aria-checked={strategy === s} disabled={busy} onClick={() => { setStrategy(s); setDry(null); setRun(null) }}
                        className={cn('rounded-card border p-4 text-start transition', strategy === s ? 'border-brand-teal bg-chip' : 'border-line hover:border-line-strong hover:bg-surface-2')}>
                        <p className="font-medium text-ink">{t(`strat_${s}` as Key)}</p>
                        <p className="mt-1 text-xs text-muted">{t(`strat_${s}_desc` as Key)}</p>
                      </button>
                    ))}
                  </div>
                </Card>
                <Card padding="none">
                  <div className="p-5 sm:p-6"><CardHeader title={t('samples_title')} subtitle={t('samples_desc')} /></div>
                  <Table minWidth={680} dense>
                    <THead><TR><TH>{t('col_row')}</TH><TH>{t('col_result')}</TH><TH>{t('col_name')}</TH><TH>{t('col_phone')}</TH><TH>{t('col_note')}</TH></TR></THead>
                    <TBody>
                      {VERDICTS.flatMap(v => (preview.samples[v] || []).slice(0, v === 'new' ? 4 : 5).map(s => (
                        <TR key={`${v}-${s.row}`}>
                          <TD className="tabular text-muted">{s.row}</TD>
                          <TD><Badge size="sm" tone={VERDICT_TONE[v]} dot>{t(`v_${v}` as Key)}</Badge></TD>
                          <TD>{s.name || '—'}</TD>
                          <TD><span dir="ltr">{s.phone ? `+${s.phone}` : '—'}</span></TD>
                          <TD className="text-muted">{s.error ? t(`e_${s.error}` as Key) : s.existing_name ? t('existing', { name: s.existing_name }) : v === 'email_match' ? t('email_match_note') : v === 'hidden' ? t('hidden_note') : ''}</TD>
                        </TR>
                      )))}
                    </TBody>
                  </Table>
                  {dry && <div className="border-t border-line-soft p-5 sm:px-6"><DryRunPanel result={dry} /></div>}
                  {(error || (busy && run)) && (
                    <div className="space-y-3 border-t border-line-soft p-5 sm:px-6">
                      {error && (
                        <p role="alert" className="whitespace-pre-line rounded-card bg-danger-bg p-3 text-sm text-danger">
                          {error}{!!run?.parts && `\n${t('stopped', { done: fmtNumber(run.rows), total: fmtNumber(plan?.ready.length || 0) })}`}
                        </p>
                      )}
                      {busy && run && <ProgressBar label={t('importing')} value={run.rows} max={plan?.ready.length || 0} valueText={`${fmtNumber(run.rows)} / ${fmtNumber(plan?.ready.length || 0)}`} />}
                    </div>
                  )}
                  <div className="flex flex-col-reverse gap-3 border-t border-line-soft p-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                    <Button variant="secondary" onClick={() => setStep('map')} disabled={busy}>{t('back_to_mapping')}</Button>
                    <div className="flex flex-col-reverse gap-3 sm:flex-row">
                    <Button variant="secondary" icon={BeakerIcon} onClick={dryRun} disabled={busy}>{ti('dry_run')}</Button>
                    <Button icon={ArrowUpTrayIcon} onClick={commit} loading={busy}
                      disabled={!(preview.counts.new || (strategy !== 'skip' && preview.counts.update))}>
                      {run?.parts && !busy ? t('continue_import') : t('import_n', { n: fmtNumber((preview.counts.new || 0) + (strategy !== 'skip' ? preview.counts.update || 0 : 0)) })}
                    </Button>
                    </div>
                  </div>
                </Card>
              </div>
            )}

            {step === 'done' && result && (
              <Card className="text-center">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-success-bg text-success"><CheckCircleIcon className="h-8 w-8" aria-hidden="true" /></span>
                <h2 className="mt-4 text-xl font-bold text-ink">{t('done_title')}</h2>
                <div className="mx-auto mt-5 grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
                  {[['r_created', result.created], ['r_updated', result.updated], ['r_skipped', result.skipped + result.limited], ['r_invalid', result.invalid]].map(([k, n]) => (
                    <div key={k as string} className="rounded-card bg-surface-2 p-3"><p className="text-2xl font-bold text-ink tabular">{fmtNumber(n as number)}</p><p className="text-xs text-muted">{t(k as Key)}</p></div>
                  ))}
                </div>
                {result.limited > 0 && <p className="mx-auto mt-4 max-w-xl rounded-card bg-warning-bg p-3 text-sm text-warning">{t('limited', { n: fmtNumber(result.limited) })}</p>}
                <LeftOutList groups={result.groups} className="mx-auto mt-5 max-w-2xl" />
                <div className="mt-6 flex flex-wrap justify-center gap-2">
                  <Button variant="dark" icon={UserGroupIcon} href="/dashboard/contacts">{t('view_contacts')}</Button>
                  <Button variant="secondary" onClick={reset}>{t('import_more')}</Button>
                </div>
              </Card>
            )}

            {step === 'source' && (
              <Card padding="none">
                <div className="p-5 sm:p-6"><CardHeader icon={ClockIcon} title={t('history_title')} /></div>
                {!info.jobs.length ? (
                  <div className="px-5 pb-6 sm:px-6"><EmptyState size="sm" icon={ClockIcon} title={t('history_empty')} /></div>
                ) : (
                  <Table minWidth={760} dense>
                    <THead><TR><TH>{t('col_when')}</TH><TH>{t('col_source')}</TH><TH align="end">{t('r_created')}</TH><TH align="end">{t('r_updated')}</TH><TH align="end">{t('r_skipped')}</TH><TH align="end">{ti('col_notes')}</TH><TH>{t('col_status')}</TH><TH align="end"><span className="sr-only">{ti('col_actions')}</span></TH></TR></THead>
                    <TBody>
                      {info.jobs.map(j => (
                        <TR key={j.id}>
                          <TD className="whitespace-nowrap text-muted">{fmtRelative(j.created_at)}</TD>
                          <TD sub={j.file_name ? <span dir="auto">{j.file_name}</span> : undefined}>{sourceLabel(j.source)}</TD>
                          <TD align="end" className="tabular">{fmtNumber(j.created_count)}</TD>
                          <TD align="end" className="tabular">{fmtNumber(j.updated_count)}</TD>
                          <TD align="end" className="tabular">{fmtNumber(j.skipped_count + j.invalid_count)}</TD>
                          <TD align="end" className="tabular">{fmtNumber(j.notes_count || 0)}</TD>
                          <TD><Badge size="sm" tone={j.status === 'done' ? 'success' : j.status === 'failed' ? 'danger' : j.status === 'rolled_back' ? 'neutral' : 'warning'}>{j.status === 'rolled_back' ? ti('js_rolled_back') : t(`js_${j.status}` as Key)}</Badge></TD>
                          <TD align="end">{j.can_rollback && canEdit && <Button size="sm" variant="ghost" icon={ArrowUturnLeftIcon} onClick={() => setRollbackJob(j)}>{ti('rollback')}</Button>}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                )}
              </Card>
            )}
            <ConfirmDialog open={!!rollbackJob} onClose={() => setRollbackJob(null)} onConfirm={rollback} loading={busy || !rollbackPlan.data} destructive
              title={ti('rollback_title')} confirmLabel={ti('rollback_confirm')}
              description={!rollbackPlan.data ? ti('rollback_checking') : [
                ti('rollback_counts', { deleted: fmtNumber(rollbackPlan.data.deleted), notes: fmtNumber(rollbackPlan.data.notes), restored: fmtNumber(rollbackPlan.data.restored) }),
                rollbackPlan.data.kept > 0 && ti('rollback_kept', { kept: fmtNumber(rollbackPlan.data.kept) }),
                rollbackPlan.data.deleted > 0 && (rollbackPlan.data.bin_days ? ti('rollback_bin', { days: fmtNumber(rollbackPlan.data.bin_days) }) : ti('rollback_no_bin')),
              ].filter(Boolean).map(line => <span key={line as string} className="mb-2 block last:mb-0">{line}</span>)} />
          </>
        )}
      </div>
    </DashboardLayout>
  )
}
