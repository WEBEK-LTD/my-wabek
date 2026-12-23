import { symbolOrder } from '@/lib/symbol-order'
import { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import {
  ArrowUpTrayIcon, ArrowsRightLeftIcon, XMarkIcon, ChatBubbleLeftEllipsisIcon, CheckCircleIcon, ClipboardDocumentCheckIcon,
  ExclamationTriangleIcon, LockClosedIcon, PlusIcon, SparklesIcon,
} from '@heroicons/react/24/outline'
import { CheckCircleIcon as CheckSolid } from '@heroicons/react/24/solid'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, PageHeader, ProgressBar, Skeleton, Textarea, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { usePermissions } from '@/components/layout/usePermissions'
import { apiError } from '@/components/settings/Shared'
import { MigrationRequestForm } from '@/components/whitelabel-migrate/MigrationRequestForm'
import { Stepper } from '@/components/whitelabel-migrate/Stepper'
import { useAuthStore } from '@/lib/store'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/whitelabel-migrate/migration'
import formMessages from '@/locales/dashboard/whitelabel-migrate/migration-form'
import importerMessages from '@/locales/dashboard/whitelabel-migrate/importers'
import { customerCanCancel, type ChecklistItem } from '@/lib/migration/service'
import { SectionHead } from '@/components/whitelabel-migrate/SectionHead'

type Key = keyof typeof messages.en
type FKey = keyof typeof formMessages.en
type IKey = keyof typeof importerMessages.en
const TONE: Record<string, Tone> = { requested: 'brand', scheduled: 'info', in_progress: 'violet', review: 'warning', done: 'success', cancelled: 'neutral' }
const FLOW = ['requested', 'scheduled', 'in_progress', 'review', 'done'] as const

interface Ev { id: string; kind: string; status: string | null; note: string | null; actor: string; created_at: string }
interface Imp { id: string; source: string; status: string; created_count: number; updated_count: number; notes_count: number; created_at: string }
interface Project {
  id: string; status: string; source_crm: string; source_other: string | null; data_size: string; record_types: string[]
  preferred_date: string | null; scheduled_at: string | null; checklist: ChecklistItem[]; customer_note: string | null
  billing: string; price: number; currency: string; created_at: string; events: Ev[]; imports: Imp[]
}
interface Info {
  allowed: boolean; enabled: boolean; quote: { billing: string; price: number; currency: string }; annual: boolean; free_for_annual: boolean
  limit: { max: number; open: number }; projects: Project[]
}

export default function MigrationPage() {
  const { t, locale, fmtNumber, fmtDate, fmtDateTime } = useT(messages)
  const { t: tf } = useT(formMessages)
  const { t: ti } = useT(importerMessages)
  const user = useAuthStore(s => s.user)
  const perms = usePermissions()
  const canEdit = perms.can('migration', 'edit')
  const { data, isLoading, error, refetch } = useQuery('crm-migration', () => axios.get('/api/crm/migration').then(r => r.data as Info), { retry: 1 })
  const [showForm, setShowForm] = useState(false)
  const money = (n: number, c: string) => { try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(n)) } catch { return `${n} ${c}` } }

  const atLimit = !!data && data.limit.max >= 0 && data.limit.open >= data.limit.max
  const formOpen = !!data && (showForm || !data.projects.length) && !atLimit && data.enabled && canEdit

  const submit = async (body: Record<string, unknown>) => {
    try {
      await axios.post('/api/crm/migration', body)
      toast.success(t('sent')); setShowForm(false); refetch()
      return []
    } catch (e) {
      const d = (e as { response?: { data?: { code?: string; fields?: string[] } } })?.response?.data
      if (d?.code === 'invalid_fields') return d.fields || []
      toast.error(apiError(e)); return []
    }
  }

  const quoteText = data ? (data.quote.billing === 'free_annual' ? t('price_free_annual') : data.quote.billing === 'free_admin' ? t('price_free') : t('price_paid', { price: money(data.quote.price, data.quote.currency) })) : ''

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={data?.allowed && data.projects.length > 0 && !formOpen && !atLimit && data.enabled && canEdit ? <Button icon={PlusIcon} onClick={() => setShowForm(true)}>{t('new_project')}</Button> : undefined} />

        {isLoading ? <Skeleton className="h-96 w-full rounded-card" /> : error ? (
          <EmptyState variant="card" icon={ExclamationTriangleIcon} title={t('load_error')} action={<Button variant="secondary" onClick={() => refetch()}>{t('retry')}</Button>} />
        ) : !data?.allowed ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={t('locked_title')} description={t('locked_desc')}
            action={<div className="flex flex-wrap justify-center gap-2"><Button variant="dark" icon={SparklesIcon} href="/dashboard/billing">{t('upgrade')}</Button><Button variant="secondary" href="/dashboard/crm/import">{t('open_importer')}</Button></div>} />
        ) : (
          <>
            <div className="grid gap-5 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-3">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C]" aria-hidden="true"><ArrowsRightLeftIcon className="h-6 w-6" /></span>
                    <div>
                      <p className="text-lg font-bold text-ink">{quoteText}</p>
                      {data.quote.billing === 'paid' && data.free_for_annual && <p className="text-sm text-muted">{t('price_annual_hint')}</p>}
                    </div>
                  </div>
                  {data.limit.max > 0 && <Badge tone="neutral">{t('open_projects', { n: fmtNumber(data.limit.open), max: fmtNumber(data.limit.max) })}</Badge>}
                </div>
                <p className="mt-5 text-sm font-medium text-ink">{t('included')}</p>
                <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                  {(['kickoff_call', 'field_mapping', 'dry_run', 'import', 'verify_counts', 'customer_signoff'] as const).map(k => (
                    <li key={k} className="flex items-center gap-2 text-sm text-body"><CheckSolid className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />{tf(`cl_${k}` as FKey)}</li>
                  ))}
                </ul>
                {!data.enabled && <p className="mt-4 rounded-card bg-warning-bg p-3 text-sm text-warning">{t('paused')}</p>}
                {atLimit && <p className="mt-4 rounded-card bg-surface-2 p-3 text-sm text-muted">{t('limit_reached', { n: fmtNumber(data.limit.open) })}</p>}
              </Card>
              <Card>
                <CardHeader icon={ArrowUpTrayIcon} title={t('self_serve_title')} />
                <p className="mt-2 text-sm text-muted">{t('self_serve_desc')}</p>
                <Button className="mt-4" variant="secondary" href="/dashboard/crm/import">{t('open_importer')}</Button>
              </Card>
            </div>

            {formOpen && (
              <Card>
                <SectionHead icon={ClipboardDocumentCheckIcon} title={t('new_title')} description={t('new_desc')} />
                <div className="mt-5"><MigrationRequestForm initial={{ contact_name: user?.name, contact_email: user?.email }} onSubmit={submit} /></div>
              </Card>
            )}

            {data.projects.length > 0 && (
              <section className="space-y-4" aria-labelledby="mig-projects">
                <h2 id="mig-projects" className="text-lg font-semibold text-ink">{t('projects')}</h2>
                {data.projects.map(p => <ProjectCard key={p.id} p={p} canEdit={canEdit} onChanged={() => refetch()}
                  labels={{ t, tf, ti, fmtDate, fmtDateTime, fmtNumber, money }} />)}
              </section>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  )
}

interface Labels {
  t: (k: Key, v?: Record<string, string | number>) => string
  tf: (k: FKey, v?: Record<string, string | number>) => string
  ti: (k: IKey, v?: Record<string, string | number>) => string
  fmtDate: (v: string | null | undefined) => string
  fmtDateTime: (v: string | null | undefined) => string
  fmtNumber: (n: number) => string
  money: (n: number, c: string) => string
}

function ProjectCard({ p, canEdit, onChanged, labels: { t, tf, ti, fmtDate, fmtDateTime, fmtNumber, money } }: { p: Project; canEdit: boolean; onChanged: () => void; labels: Labels }) {
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState<'msg' | 'cancel' | null>(null)
  const [confirm, setConfirm] = useState(false)
  const done = p.checklist.filter(i => i.done).length
  const cancelled = p.status === 'cancelled'
  const active = cancelled ? 0 : FLOW.indexOf(p.status as (typeof FLOW)[number])
  const source = p.source_crm === 'other' && p.source_other ? p.source_other : tf(`src_${p.source_crm}` as FKey)
  const srcLabel = (s: string) => (`s_${s}` in importerMessages.en ? ti(`s_${s}` as IKey) : s)

  const send = async () => {
    setBusy('msg')
    try { await axios.post(`/api/crm/migration/${p.id}`, { action: 'note', note: msg }); setMsg(''); toast.success(t('message_sent')); onChanged() }
    catch (e) { toast.error(apiError(e)) } finally { setBusy(null) }
  }
  const cancel = async () => {
    setBusy('cancel')
    try { await axios.post(`/api/crm/migration/${p.id}`, { action: 'cancel' }); toast.success(t('cancelled')); onChanged() }
    catch (e) { toast.error((e as { response?: { data?: { code?: string } } })?.response?.data?.code === 'cannot_cancel' ? t('cannot_cancel') : apiError(e)) }
    finally { setBusy(null); setConfirm(false) }
  }

  return (
    <Card>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink" dir="auto">{t('source_size', { source, size: tf(`size_${p.data_size}` as FKey) })}</h3>
          <p className="mt-0.5 text-sm text-muted">
            {t('requested_on', { date: fmtDate(p.created_at) })}
            {p.scheduled_at ? ` · ${t('scheduled_for', { date: fmtDateTime(p.scheduled_at) })}` : p.preferred_date ? ` · ${t('preferred', { date: fmtDate(p.preferred_date) })}` : ''}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {p.record_types.map(r => <Badge key={r} size="sm" tone="neutral">{tf(`rt_${r}` as FKey)}</Badge>)}
            <Badge size="sm" tone={p.billing === 'paid' || p.billing === 'quote' ? 'warning' : 'success'}>{p.billing === 'paid' ? `${tf('billing_paid')} · ${money(Number(p.price), p.currency)}` : tf(`billing_${p.billing}` as FKey)}</Badge>
          </div>
        </div>
        <Badge tone={TONE[p.status] || 'neutral'} dot>{tf(`st_${p.status}` as FKey)}</Badge>
      </div>

      {!cancelled && <div className="mt-6"><Stepper label={tf(`st_${p.status}` as FKey)} steps={FLOW.map(s => tf(`st_${s}` as FKey))} active={Math.max(0, active)} /></div>}

      {p.customer_note && (
        <div className="mt-5 rounded-card bg-chip p-4 text-sm text-chip-ink">
          <p className="font-semibold">{t('team_note')}</p>
          <p className="mt-1 whitespace-pre-line" dir="auto">{p.customer_note}</p>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-ink">{t('checklist')}</h4>
            <span className="text-xs text-muted">{t('checklist_progress', { done: fmtNumber(done), total: fmtNumber(p.checklist.length) })}</span>
          </div>
          <ProgressBar value={p.checklist.length ? (done / p.checklist.length) * 100 : 0} />
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {p.checklist.map(i => (
              <li key={i.key} className={cn('flex items-center gap-2 text-sm', i.done ? 'text-ink' : 'text-muted')}>
                {i.done ? <CheckSolid className="h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : <span className="h-4 w-4 shrink-0 rounded-full border-2 border-line-strong" aria-hidden="true" />}
                <span>{tf(`cl_${i.key}` as FKey)}</span>
              </li>
            ))}
          </ul>
          {p.imports.length > 0 && (
            <div className="mt-5">
              <h4 className="mb-2 text-sm font-semibold text-ink">{t('imports')}</h4>
              <ul className="space-y-1 text-sm text-body">
                {p.imports.map(i => (
                  <li key={i.id} className="flex items-center gap-2"><CheckCircleIcon className="h-4 w-4 text-success" aria-hidden="true" />
                    {t('import_row', { source: srcLabel(i.source), created: fmtNumber(i.created_count), updated: fmtNumber(i.updated_count) })}
                    {i.notes_count > 0 && <span className="text-muted">· {t('import_notes', { n: fmtNumber(i.notes_count) })}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div>
          <h4 className="mb-2 text-sm font-semibold text-ink">{t('timeline')}</h4>
          <ol className="max-h-64 space-y-2.5 overflow-y-auto pe-1">
            {p.events.map(e => (
              <li key={e.id} className="border-s-2 border-line ps-3">
                <p className="text-sm text-ink">
                  {e.kind === 'status' && e.status ? t('ev_status', { status: tf(`st_${e.status}` as FKey) })
                    : e.kind === 'import' ? t('ev_import') : e.kind === 'checklist' ? t('ev_checklist')
                      : e.actor === 'admin' ? t('ev_note_admin') : t('ev_note_customer')}
                </p>
                {e.kind === 'note' && e.note && <p className="whitespace-pre-line text-sm text-body" dir="auto">{e.note}</p>}
                <p className="text-xs text-muted">{fmtDateTime(e.created_at)}</p>
              </li>
            ))}
          </ol>
          {canEdit && !cancelled && p.status !== 'done' && (
            <div className="mt-4 space-y-2">
              <label htmlFor={`msg-${p.id}`} className="text-sm font-medium text-ink">{t('message')}</label>
              <Textarea id={`msg-${p.id}`} rows={2} maxLength={2000} value={msg} placeholder={t('message_placeholder')} onChange={e => setMsg(e.target.value)} />
              <div className="flex flex-wrap justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" icon={ChatBubbleLeftEllipsisIcon} loading={busy === 'msg'} disabled={!msg.trim() || !!busy} onClick={send}>{t('send_message')}</Button>
                  <Button size="sm" variant="secondary" icon={ArrowUpTrayIcon} href={`/dashboard/crm/import?project=${p.id}`}>{t('use_importer')}</Button>
                </div>
                {customerCanCancel(p.status) && <Button size="sm" variant="ghost" icon={XMarkIcon} onClick={() => setConfirm(true)} disabled={!!busy}>{t('cancel')}</Button>}
              </div>
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={cancel} loading={busy === 'cancel'} destructive
        title={t('cancel_title')} description={t('cancel_body')} confirmLabel={t('cancel_confirm')} cancelLabel={t('keep')} />
    </Card>
  )
}
