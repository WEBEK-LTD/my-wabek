// Google Sheets sync: connections (Google account / service account) and sync jobs.
import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import {
  ArrowPathIcon, ArrowTopRightOnSquareIcon, EllipsisHorizontalIcon, KeyIcon, PauseIcon, PencilSquareIcon, PlayIcon, PlusIcon,
  TableCellsIcon, TrashIcon, UserCircleIcon, ExclamationTriangleIcon, DocumentArrowUpIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, DataTable, Dropdown, EmptyState, Field, Input, Modal, Select, Skeleton, Switch, Textarea } from '@/components/ui'
import { SectionHeader } from '@/components/growth/shared'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/zapier'
import { SHEET_ROWS, apiCode, errKey, isRunning, sheetUrl, type Connection, type Job, type Key, type SheetsData } from './shared'

const DATASETS = ['contacts', 'deals', 'orders'] as const
const SCHEDULES = ['hourly', 'daily'] as const

export function SheetsPanel({ canEdit }: { canEdit: boolean }) {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<SheetsData>('zapier-sheets', () => axios.get('/api/zapier/sheets').then(r => r.data))
  const [saOpen, setSaOpen] = useState(false)
  const [editing, setEditing] = useState<Job | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Job | null>(null)
  const [disconnecting, setDisconnecting] = useState<Connection | null>(null)
  const refresh = () => qc.invalidateQueries('zapier-sheets')
  const fail = (e: unknown) => { toast.error(t(errKey(apiCode(e).code))) }

  const google = useMutation(() => axios.post('/api/zapier/sheets/google/connect').then(r => r.data as { url: string }), {
    onSuccess: d => { window.location.href = d.url },
    onError: fail,
  })
  const run = useMutation((j: Job) => axios.post('/api/zapier/sheets/jobs', { action: 'run', id: j.id }).then(r => r.data as { rows: number }), {
    onSuccess: d => { toast.success(t('ran', { n: fmtNumber(d.rows) })); refresh() },
    onError: e => { fail(e); refresh() },
  })
  const toggle = useMutation((j: Job) => axios.put('/api/zapier/sheets/jobs', { id: j.id, is_active: !j.is_active }), { onSuccess: refresh, onError: fail })
  const del = useMutation((j: Job) => axios.delete('/api/zapier/sheets/jobs', { params: { id: j.id } }), {
    onSuccess: () => { toast.success(t('deleted')); setDeleting(null); refresh() }, onError: fail,
  })
  const disconnect = useMutation((c: Connection) => axios.delete('/api/zapier/sheets/connections', { params: { id: c.id } }), {
    onSuccess: () => { toast.success(t('disconnected')); setDisconnecting(null); refresh() }, onError: fail,
  })

  if (error) return <Card padding="none"><SectionHeader title={t('sheets_title')} subtitle={t('sheets_sub')} icon={TableCellsIcon} tone="success" /><LoadError onRetry={() => refetch()} description={t(errKey(apiCode(error).code))} /></Card>

  const conns = data?.connections || []
  const oauth = conns.find(c => c.kind === 'oauth')
  const sa = conns.find(c => c.kind === 'service_account')
  const jobs = data?.jobs || []
  const max = data?.max_jobs ?? 0
  const atLimit = max >= 0 && jobs.length >= max
  const connLabel = (id: string) => {
    const c = conns.find(x => x.id === id)
    return c ? `${c.kind === 'oauth' ? t('conn_google') : t('conn_sa')}${c.email ? ` · ${c.email}` : ''}` : '—'
  }

  const statusBadge = (j: Job) => {
    if (isRunning(j)) return <Badge tone="info" dot pulse>{t('js_running')}</Badge>
    if (!j.is_active) return <Badge tone="neutral" dot>{t('js_paused')}</Badge>
    if (j.last_status === 'error') return <Badge tone="danger" dot>{t('js_error')}</Badge>
    if (j.last_status === 'ok') return <Badge tone="success" dot>{t('js_ok', { n: fmtNumber(j.last_rows || 0) })}</Badge>
    if (j.last_status === 'running') return <Badge tone="danger" dot>{t('js_error')}</Badge>
    return <Badge tone="neutral">{t('js_never')}</Badge>
  }

  const ConnCard = ({ kind, conn }: { kind: Connection['kind']; conn?: Connection }) => {
    const isG = kind === 'oauth'
    const unavailable = isG && !data?.oauth_available
    return (
      <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-line-soft bg-surface-2 p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] bg-chip text-brand-ink">{isG ? <UserCircleIcon className="h-5 w-5" aria-hidden="true" /> : <KeyIcon className="h-5 w-5" aria-hidden="true" />}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">{isG ? t('conn_google') : t('conn_sa')}</p>
            {conn ? (
              <p className="truncate text-[13px] text-success"><bdi dir="ltr">{t('conn_connected_as', { email: conn.email || '—' })}</bdi></p>
            ) : (
              <p className="text-[13px] leading-relaxed text-muted">{unavailable ? t('conn_google_na') : isG ? t('conn_google_d') : t('conn_sa_d')}</p>
            )}
          </div>
        </div>
        {conn?.last_error === 'google_access_revoked' && (
          <p className="flex items-center gap-1.5 text-[13px] text-danger"><ExclamationTriangleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('err_google_access_revoked')}</p>
        )}
        {conn && kind === 'service_account' && conn.email && <p className="text-[12.5px] leading-relaxed text-muted">{t('share_hint', { email: conn.email })}</p>}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {conn ? (
              <>
                {(isG || kind === 'service_account') && !unavailable && (
                  <Button size="sm" variant="secondary" onClick={() => (isG ? google.mutate() : setSaOpen(true))} loading={isG && google.isLoading}>{t('conn_replace')}</Button>
                )}
                <Button size="sm" variant="ghost" className="text-danger" onClick={() => setDisconnecting(conn)}>{t('disconnect')}</Button>
              </>
            ) : !unavailable && (
              <Button size="sm" icon={isG ? UserCircleIcon : KeyIcon} loading={isG && google.isLoading} onClick={() => (isG ? google.mutate() : setSaOpen(true))}>{isG ? t('conn_google_cta') : t('conn_sa_cta')}</Button>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <Card padding="none">
      <SectionHeader title={t('sheets_title')} subtitle={t('sheets_sub')} icon={TableCellsIcon} tone="success"
        action={canEdit && conns.length > 0 ? <Button size="sm" icon={PlusIcon} disabled={atLimit} onClick={() => setEditing('new')}>{t('new_job')}</Button> : undefined} />
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <div>
          <h3 className="eyebrow mb-3">{t('conn_title')}</h3>
          {isLoading ? <div className="grid gap-3 sm:grid-cols-2"><Skeleton className="h-28 rounded-xl" /><Skeleton className="h-28 rounded-xl" /></div> : (
            <div className="grid gap-3 sm:grid-cols-2">
              <ConnCard kind="oauth" conn={oauth} />
              <ConnCard kind="service_account" conn={sa} />
            </div>
          )}
        </div>
        <div>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="eyebrow">{t('jobs_title')}</h3>
              <p className="mt-1 text-[13px] text-muted">{t('jobs_sub')}</p>
            </div>
            {data && <span className="text-[13px] text-muted">{max < 0 ? t('jobs_limit_unl', { used: fmtNumber(jobs.length) }) : t('jobs_limit', { used: fmtNumber(jobs.length), max: fmtNumber(max) })}</span>}
          </div>
          <div className="overflow-hidden rounded-xl border border-line-soft">
            <DataTable<Job> rows={data?.jobs} loading={isLoading} rowKey={j => j.id} minWidth={660} caption={t('jobs_title')}
              empty={<EmptyState icon={TableCellsIcon} title={t('jobs_empty_t')} description={conns.length ? t('jobs_empty_d') : t('jobs_need_conn')}
                action={canEdit && conns.length ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('new_job')}</Button> : undefined} />}
              columns={[
                { key: 'name', header: t('col_name'), cell: j => (
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink" dir="auto">{j.name}</p>
                    <p className="truncate text-xs text-muted">{t(`ds_${j.dataset}` as Key)} · {t(`sch_${j.schedule}` as Key)}</p>
                  </div>
                ) },
                { key: 'sheet', header: t('col_sheet'), hideBelow: 'md', cell: j => (
                  <a href={sheetUrl(j.spreadsheet_id)} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-[220px] items-center gap-1 text-[13px] font-medium text-link hover:text-link-hover">
                    <span className="truncate" dir="auto">{j.sheet_name}</span><ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 shrink-0" aria-label={t('open_sheet')} />
                  </a>
                ) },
                { key: 'last', header: t('col_last_run'), hideBelow: 'lg', cell: j => (
                  <div className="text-[13px] text-muted">
                    <p>{fmtRelative(j.last_run_at)}</p>
                    {j.is_active && <p className="text-xs">{j.next_run_at ? t('next_run', { when: fmtRelative(j.next_run_at) }) : t('next_soon')}</p>}
                  </div>
                ) },
                { key: 'status', header: t('col_job_status'), cell: j => (
                  <div className="flex flex-col items-start gap-1">
                    {statusBadge(j)}
                    {j.last_status === 'ok' && (j.last_rows || 0) >= SHEET_ROWS && <span className="max-w-[240px] text-xs leading-snug text-muted">{t('js_newest', { n: fmtNumber(SHEET_ROWS) })}</span>}
                    {j.last_status === 'error' && j.last_error && <span className="max-w-[240px] text-xs leading-snug text-danger">{t(errKey(j.last_error))}</span>}
                  </div>
                ) },
                { key: 'actions', header: <span className="sr-only">{t('more')}</span>, align: 'end', cell: j => canEdit ? (
                  <span className="inline-flex items-center gap-1">
                    <Button size="xs" variant="secondary" icon={ArrowPathIcon} loading={run.isLoading && run.variables?.id === j.id} disabled={isRunning(j)} onClick={() => run.mutate(j)}>
                      <span className="hidden sm:inline">{t('run_now')}</span><span className="sr-only sm:hidden">{t('run_now')}</span>
                    </Button>
                    <Dropdown align="end" label={t('more')} trigger={<EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />} items={[
                      { label: t('edit'), icon: PencilSquareIcon, onClick: () => setEditing(j) },
                      { label: j.is_active ? t('pause') : t('resume'), icon: j.is_active ? PauseIcon : PlayIcon, onClick: () => toggle.mutate(j) },
                      { label: t('open_sheet'), icon: ArrowTopRightOnSquareIcon, href: sheetUrl(j.spreadsheet_id) },
                      { label: t('delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setDeleting(j) },
                    ]} />
                  </span>
                ) : null },
              ]} />
          </div>
        </div>
      </div>

      <ServiceAccountModal open={saOpen} onClose={() => setSaOpen(false)} onSaved={() => { setSaOpen(false); refresh() }} />
      {editing && data && (
        <JobModal job={editing === 'new' ? null : editing} connections={conns} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />
      )}
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} destructive loading={del.isLoading}
        title={t('delete_title')} description={t('delete_desc')} confirmLabel={t('delete')} cancelLabel={t('cancel')}
        onConfirm={() => { if (deleting) del.mutate(deleting) }} />
      <ConfirmDialog open={!!disconnecting} onClose={() => setDisconnecting(null)} destructive loading={disconnect.isLoading}
        title={t('disconnect_title')} description={<><span className="block font-medium text-ink" dir="auto">{disconnecting ? connLabel(disconnecting.id) : ''}</span>{t('disconnect_desc')}</>} confirmLabel={t('disconnect')} cancelLabel={t('cancel')}
        onConfirm={() => { if (disconnecting) disconnect.mutate(disconnecting) }} />
    </Card>
  )
}

function ServiceAccountModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useT(messages)
  const [json, setJson] = useState('')
  const [err, setErr] = useState<Key | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) { setJson(''); setErr(null) } }, [open])
  const save = useMutation(() => axios.post('/api/zapier/sheets/connections', { kind: 'service_account', key_json: json }), {
    onSuccess: () => { toast.success(t('sa_saved')); onSaved() },
    onError: e => setErr(errKey(apiCode(e).code)),
  })
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f || f.size > 20000) { setErr('err_invalid_key'); return }
    f.text().then(v => { setJson(v); setErr(null) }).catch(() => setErr('err_invalid_key'))
  }
  return (
    <Modal open={open} onClose={onClose} title={t('sa_modal_title')} description={t('sa_modal_d')} icon={KeyIcon} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} disabled={!json.trim()} onClick={() => save.mutate()}>{t('sa_save')}</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label={t('sa_json')} error={err ? t(err) : undefined}>
          <Textarea rows={7} dir="ltr" spellCheck={false} value={json} onChange={e => { setJson(e.target.value); setErr(null) }}
            placeholder='{ "type": "service_account", "client_email": "…@….iam.gserviceaccount.com", "private_key": "-----BEGIN PRIVATE KEY-----…" }'
            className="font-mono text-[12px]" />
        </Field>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={pick} />
        <Button size="sm" variant="secondary" icon={DocumentArrowUpIcon} className="self-start" onClick={() => fileRef.current?.click()}>{t('sa_file')}</Button>
      </div>
    </Modal>
  )
}

function JobModal({ job, connections, onClose, onSaved }: { job: Job | null; connections: Connection[]; onClose: () => void; onSaved: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const [f, setF] = useState(() => ({
    name: job?.name || '', dataset: job?.dataset || 'contacts', spreadsheet: job ? sheetUrl(job.spreadsheet_id) : '',
    sheet_name: job?.sheet_name || '', schedule: job?.schedule || 'daily', connection_id: job?.connection_id || connections[0]?.id || '',
    is_active: job?.is_active ?? true,
  }))
  const [field, setField] = useState<string | null>(null)
  const [err, setErr] = useState<Key | null>(null)
  const save = useMutation(() => job
    ? axios.put('/api/zapier/sheets/jobs', { id: job.id, ...f })
    : axios.post('/api/zapier/sheets/jobs', f), {
    onSuccess: () => { toast.success(t('updated')); onSaved() },
    onError: e => {
      const c = apiCode(e)
      setField(c.field || (c.code && ['sheet_forbidden', 'sheet_not_found'].includes(c.code) ? 'spreadsheet' : null))
      setErr(errKey(c.code))
    },
  })
  const fe = (k: string) => (field === k && err ? t(err) : undefined)
  const set = (patch: Partial<typeof f>) => { setF(p => ({ ...p, ...patch })); setField(null); setErr(null) }
  return (
    <Modal open onClose={onClose} title={job ? t('job_modal_edit') : t('job_modal_new')} icon={TableCellsIcon} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} disabled={!f.name.trim() || !f.spreadsheet.trim() || !f.sheet_name.trim()} onClick={() => save.mutate()}>{t('save')}</Button></>}>
      <div className="flex flex-col gap-4">
        {err && !field && <p className="rounded-xl border border-danger/30 bg-danger-bg px-3 py-2 text-sm text-danger" role="alert">{t(err)}</p>}
        <Field label={t('f_name')} error={fe('name')}><Input value={f.name} maxLength={120} placeholder={t('f_name_ph')} onChange={e => set({ name: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_dataset')} hint={t('f_dataset_hint', { n: fmtNumber(SHEET_ROWS) })} error={fe('dataset')}>
            <Select value={f.dataset} onChange={e => set({ dataset: e.target.value as Job['dataset'] })} options={DATASETS.map(d => ({ value: d, label: t(`ds_${d}` as Key) }))} />
          </Field>
          <Field label={t('f_schedule')} error={fe('schedule')}>
            <Select value={f.schedule} onChange={e => set({ schedule: e.target.value as Job['schedule'] })} options={SCHEDULES.map(s => ({ value: s, label: t(`sch_${s}` as Key) }))} />
          </Field>
        </div>
        <Field label={t('f_spreadsheet')} hint={t('f_spreadsheet_hint')} error={fe('spreadsheet')}>
          <Input type="url" dir="ltr" value={f.spreadsheet} placeholder="https://docs.google.com/spreadsheets/d/…" onChange={e => set({ spreadsheet: e.target.value })} />
        </Field>
        <Field label={t('f_sheet')} hint={t('f_sheet_hint')} error={fe('sheet_name')}>
          <Input value={f.sheet_name} maxLength={100} dir="auto" placeholder={t(`ds_${f.dataset}` as Key)} onChange={e => set({ sheet_name: e.target.value })} />
        </Field>
        {connections.length > 1 && (
          <Field label={t('f_connection')} error={fe('connection_id')}>
            <Select value={f.connection_id} onChange={e => set({ connection_id: e.target.value })}
              options={connections.map(c => ({ value: c.id, label: `${c.kind === 'oauth' ? t('conn_google') : t('conn_sa')}${c.email ? ` · ${c.email}` : ''}` }))} />
          </Field>
        )}
        {job && <Switch checked={f.is_active} onChange={v => set({ is_active: v })} label={t('f_active')} />}
      </div>
    </Modal>
  )
}
