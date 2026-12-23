import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowLeftIcon, ArrowRightIcon, ClipboardDocumentIcon, ClockIcon, MegaphoneIcon, PencilSquareIcon, PlusIcon,
  PrinterIcon, QrCodeIcon, QueueListIcon, TrashIcon, UserGroupIcon, UserPlusIcon, CheckIcon, ForwardIcon, XMarkIcon,
  ArrowUturnLeftIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Skeleton, StatCard, Switch, Textarea, Tooltip, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { apiFields, SchedulingGate, useApiErrorText, type SchedulingOverview } from '@/components/appointments/SchedulingGate'
import { makeFormatters } from '@/components/appointments/time'
import { QrCode } from '@/components/appointments/QrCode'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/queue'
import common from '@/locales/dashboard/appointments/common'

type TicketStatus = 'waiting' | 'called' | 'done' | 'skipped' | 'cancelled'
interface Summary { waiting: number; served: number; skipped: number; current: Ticket | null; avg_service_min: number | null; est_wait_min: number }
interface Line {
  id: string; name: string; token: string; is_open: boolean; prefix: string; avg_service_min: number; notify_ahead: number
  welcome_text: string | null; url: string; summary?: Summary
}
interface Ticket {
  id: string; number: number; label?: string; customer_name: string | null; customer_phone: string | null; status: TicketStatus
  called_at: string | null; finished_at: string | null; created_at: string
}
interface LineView { line: Line; tickets: Ticket[]; summary: Summary }
interface LineForm { name: string; prefix: string; avg_service_min: string; notify_ahead: string; welcome_text: string }

const EMPTY_FORM: LineForm = { name: '', prefix: 'A', avg_service_min: '10', notify_ahead: '3', welcome_text: '' }
const label = (prefix: string, n: number) => `${prefix ? `${prefix}-` : ''}${String(n).padStart(3, '0')}`
const STATUS_TONE: Record<TicketStatus, 'warning' | 'brand' | 'success' | 'neutral' | 'danger'> = {
  waiting: 'warning', called: 'brand', done: 'success', skipped: 'neutral', cancelled: 'danger',
}

function LineFormModal({ open, onClose, initial, saving, onSave, title }: {
  open: boolean; onClose: () => void; initial: LineForm; saving: boolean; onSave: (f: LineForm) => void; title: string
}) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [f, setF] = useState<LineForm>(initial)
  // The page behind it reloads every 10 seconds: only opening the dialog fills it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setF(initial) }, [open])
  const avgOk = /^\d+$/.test(f.avg_service_min) && +f.avg_service_min >= 1 && +f.avg_service_min <= 240
  const aheadOk = /^\d+$/.test(f.notify_ahead) && +f.notify_ahead >= 0 && +f.notify_ahead <= 50
  const valid = f.name.trim() && avgOk && aheadOk
  return (
    <Modal open={open} onClose={onClose} title={title} icon={QueueListIcon} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="queue-line-form" loading={saving} disabled={!valid}>{tc('save')}</Button></>}>
      <form id="queue-line-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); if (valid) onSave(f) }}>
        <Field label={t('f_name')} required className="sm:col-span-2">
          <Input value={f.name} maxLength={80} placeholder={t('f_name_ph')} autoFocus onChange={e => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label={t('f_prefix')} hint={t('f_prefix_hint')}>
          <Input value={f.prefix} maxLength={3} dir="ltr" className="font-mono uppercase" onChange={e => setF({ ...f, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} />
        </Field>
        <Field label={t('f_avg')} hint={t('f_avg_hint')} error={!avgOk ? ' ' : undefined}>
          <Input type="number" inputMode="numeric" min={1} max={240} value={f.avg_service_min} onChange={e => setF({ ...f, avg_service_min: e.target.value })} />
        </Field>
        <Field label={t('f_ahead')} hint={t('f_ahead_hint')} className="sm:col-span-2" error={!aheadOk ? ' ' : undefined}>
          <Input type="number" inputMode="numeric" min={0} max={50} value={f.notify_ahead} onChange={e => setF({ ...f, notify_ahead: e.target.value })} />
        </Field>
        <Field label={t('f_welcome')} className="sm:col-span-2">
          <Textarea rows={3} maxLength={500} showCount value={f.welcome_text} placeholder={t('f_welcome_ph')} onChange={e => setF({ ...f, welcome_text: e.target.value })} />
        </Field>
      </form>
    </Modal>
  )
}

function WalkInModal({ open, onClose, saving, refused, onSave }: { open: boolean; onClose: () => void; saving: boolean; refused: string | null; onSave: (b: { name: string; phone: string }) => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  useEffect(() => { if (open) { setName(''); setPhone('') } }, [open])
  const phoneOk = !phone.trim() || phone.replace(/[^0-9]/g, '').length >= 7
  return (
    <Modal open={open} onClose={onClose} title={t('walkin_title')} description={t('walkin_desc')} icon={UserPlusIcon}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="walkin-form" loading={saving} disabled={!phoneOk}>{t('add')}</Button></>}>
      <form id="walkin-form" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (phoneOk) onSave({ name: name.trim(), phone: phone.trim() }) }}>
        <Field label={t('f_customer_name')}><Input value={name} maxLength={120} autoFocus onChange={e => setName(e.target.value)} /></Field>
        <Field label={t('f_phone')} error={!phoneOk || (refused !== null && refused === phone.trim()) ? tc('err_invalid_phone') : undefined}>
          <Input type="tel" dir="ltr" inputMode="tel" value={phone} placeholder={t('f_phone_ph')} onChange={e => setPhone(e.target.value)} />
        </Field>
      </form>
    </Modal>
  )
}

/** Poster block: on screen as a card, alone on the page when printing. */
function PosterPanel({ line, business }: { line: Line; business: string }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const copy = () => navigator.clipboard?.writeText(line.url).then(() => toast.success(tc('copied')), () => {})
  return (
    <Card padding="lg" className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><QrCodeIcon className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">{t('poster')}</h2>
          <p className="text-sm text-muted">{t('poster_desc')}</p>
        </div>
      </div>
      <div className="flex justify-center rounded-card bg-surface-2 p-4">
        <QrCode value={line.url} size={176} label={t('scan_to_join')} />
      </div>
      <p className="truncate rounded-lg bg-surface-2 px-3 py-2 font-mono text-xs text-muted" dir="ltr">{line.url}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" icon={ClipboardDocumentIcon} onClick={copy}>{t('copy_link')}</Button>
        <Button variant="secondary" size="sm" icon={PrinterIcon} onClick={() => window.print()}>{t('print_poster')}</Button>
      </div>
      {/* Print-only poster */}
      <div id="queue-poster" aria-hidden="true" className="hidden">
        <div style={{ textAlign: 'center', fontFamily: 'var(--font-sans), sans-serif', color: '#04282C', padding: '48px 24px' }}>
          {business && <p style={{ fontSize: 28, fontWeight: 600, margin: 0 }}>{business}</p>}
          <p style={{ fontSize: 44, fontWeight: 800, margin: '12px 0 32px' }}>{line.name}</p>
          <div style={{ display: 'flex', justifyContent: 'center' }}><QrCode value={line.url} size={420} /></div>
          <p style={{ fontSize: 34, fontWeight: 700, margin: '32px 0 8px' }}>{t('scan_to_join')}</p>
          <p style={{ fontSize: 18, margin: 0 }}>{t('scan_hint')}</p>
        </div>
      </div>
      <style>{`@media print {
        body * { visibility: hidden !important; }
        #queue-poster, #queue-poster * { visibility: visible !important; }
        #queue-poster { display: block !important; position: fixed; inset: 0; background: #fff; }
      }`}</style>
    </Card>
  )
}

function StaffScreen({ lineId, canEdit, business, tz, onBack }: { lineId: string; canEdit: boolean; business: string; tz: string; onBack: () => void }) {
  const { t, fmtNumber, locale } = useT(messages)
  const fmtTime = useMemo(() => makeFormatters(locale, tz), [locale, tz]).time
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [walkIn, setWalkIn] = useState(false)
  const [toDelete, setToDelete] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const key = ['queue-line', lineId]
  const q = useQuery<LineView>(key, () => axios.get(`/api/queue/lines/${lineId}`).then(r => r.data), { refetchInterval: 10_000 })

  const setView = (v: LineView) => { qc.setQueryData(key, v); qc.invalidateQueries('queue-lines') }
  const act = useMutation((body: Record<string, unknown>) => axios.post(`/api/queue/lines/${lineId}`, body).then(r => r.data), {
    onSuccess: (data: LineView & { called?: Ticket | null; added?: { label: string; existing: boolean; sent: boolean | null } }, body) => {
      setView(data)
      if (body.action === 'call_next') {
        if (data.called) toast.success(t('called_x', { n: data.called.label || label(data.line.prefix, data.called.number) }))
        else toast(t('no_one_waiting'))
      }
      if (body.action === 'add') {
        setWalkIn(false)
        const a = data.added
        if (a?.existing) toast(t('added_existing', { n: a.label }))
        else toast.success(a ? t('added_x', { n: a.label }) : t('added'))
        if (a && !a.existing && a.sent === false) toast.error(t('added_not_sent'), { duration: 9000 })
      }
    },
    onError: (e: unknown, body) => {
      if (body.action === 'add' && apiFields(e).includes('phone')) setRefused(String(body.phone))
      else toast.error(errText(e, t('action_failed')))
    },
  })
  const put = useMutation((body: Record<string, unknown>) => axios.put(`/api/queue/lines/${lineId}`, body).then(r => r.data), {
    onSuccess: (data: LineView) => { setView(data); setEditing(false); toast.success(t('updated')) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const del = useMutation(() => axios.delete(`/api/queue/lines/${lineId}`), {
    onSuccess: () => { qc.invalidateQueries('queue-lines'); toast.success(t('deleted')); onBack() },
    onError: (e: unknown) => void toast.error(errText(e, t('action_failed'))),
  })

  if (q.isLoading) return <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]"><Card><Skeleton lines={8} /></Card><Card><Skeleton lines={6} /></Card></div>
  if (!q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  const { line, tickets, summary } = q.data
  const waiting = tickets.filter(x => x.status === 'waiting')
  const finished = tickets.filter(x => x.status === 'done' || x.status === 'skipped' || x.status === 'cancelled').sort((a, b) => (b.finished_at || '').localeCompare(a.finished_at || ''))
  const current = summary.current
  const lab = (x: Ticket) => x.label || label(line.prefix, x.number)
  const ticketAct = (ticket: Ticket, status: TicketStatus) => act.mutate({ action: 'ticket', ticket_id: ticket.id, status })
  const BackIcon = ArrowLeftIcon

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={<button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-link hover:text-link-hover"><BackIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />{t('back_to_lines')}</button>}
        title={<span className="flex flex-wrap items-center gap-3">{line.name}<Badge tone={line.is_open ? 'success' : 'neutral'} dot>{line.is_open ? t('open') : t('closed')}</Badge></span>}
        description={t('auto_refresh')}
        actions={canEdit && (
          <>
            <Switch checked={line.is_open} onChange={v => put.mutate({ is_open: v })} label={t('accept_numbers')} disabled={put.isLoading} />
            <Tooltip content={t('edit_line')}><Button variant="secondary" size="icon" icon={PencilSquareIcon} aria-label={t('edit_line')} onClick={() => setEditing(true)} /></Tooltip>
            <Tooltip content={tc('delete')}><Button variant="secondary" size="icon" icon={TrashIcon} aria-label={tc('delete')} className="hover:text-danger" onClick={() => setToDelete(true)} /></Tooltip>
          </>
        )}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-6">
          {/* Now serving */}
          <Card variant="deep" padding="lg" className="relative overflow-hidden">
            <div aria-hidden="true" className="pointer-events-none absolute -end-16 -top-16 h-56 w-56 rounded-full bg-brand-gradient opacity-20 blur-2xl" />
            <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-deep-muted">{t('now_serving')}</p>
                <p className="tabular mt-1 font-mono text-6xl font-extrabold leading-none tracking-tight text-deep-ink sm:text-7xl" dir="ltr" aria-live="polite">
                  {current ? lab(current) : t('nobody')}
                </p>
                {current?.customer_name && <p className="mt-2 truncate text-base text-deep-ink/90" dir="auto">{current.customer_name}</p>}
              </div>
              {canEdit && (
                <Button variant="on-deep" size="xl" icon={MegaphoneIcon} loading={act.isLoading && act.variables?.action === 'call_next'}
                  disabled={!waiting.length} onClick={() => act.mutate({ action: 'call_next' })} className="w-full sm:w-auto">
                  {t('call_next')}
                </Button>
              )}
            </div>
            {current && canEdit && (
              <div className="relative mt-5 flex flex-wrap gap-2">
                <Button size="sm" variant="on-deep-ghost" icon={CheckIcon} onClick={() => ticketAct(current, 'done')}>{t('act_done')}</Button>
                <Button size="sm" variant="on-deep-ghost" icon={ForwardIcon} onClick={() => ticketAct(current, 'skipped')}>{t('act_skip')}</Button>
                <Button size="sm" variant="on-deep-ghost" icon={ArrowUturnLeftIcon} onClick={() => ticketAct(current, 'waiting')}>{t('act_back')}</Button>
              </div>
            )}
          </Card>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <StatCard label={t('waiting')} value={fmtNumber(summary.waiting)} icon={UserGroupIcon} />
            <StatCard label={t('served')} value={fmtNumber(summary.served)} icon={CheckIcon} />
            <StatCard label={t('est_wait')} value={t('min_short', { n: fmtNumber(summary.est_wait_min) })} icon={ClockIcon} />
            <StatCard label={t('avg_service')} value={summary.avg_service_min !== null ? t('min_short', { n: fmtNumber(summary.avg_service_min) }) : '—'} icon={ClockIcon} />
          </div>

          <Card padding="none">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
              <h2 className="text-base font-semibold text-ink">{t('waiting_list')} <span className="tabular text-muted">({fmtNumber(waiting.length)})</span></h2>
              {canEdit && <Button size="sm" variant="secondary" icon={UserPlusIcon} onClick={() => setWalkIn(true)}>{t('add_walkin')}</Button>}
            </div>
            {waiting.length === 0 ? (
              <EmptyState size="sm" icon={UserGroupIcon} title={t('no_one_waiting')} className="border-t border-line-soft" />
            ) : (
              <ul className="divide-y divide-line-soft border-t border-line-soft">
                {waiting.map((x, i) => (
                  <li key={x.id} className="flex flex-wrap items-center gap-3 px-5 py-3 sm:px-6">
                    <span className={cn('tabular flex h-11 min-w-[72px] items-center justify-center rounded-xl px-2 font-mono text-base font-bold', i === 0 ? 'bg-brand-gradient text-[#04282C]' : 'bg-surface-3 text-ink')} dir="ltr">{lab(x)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink" dir="auto">{x.customer_name || t('walk_in')}</p>
                      <p className="text-xs text-muted">
                        {x.customer_phone && <><span dir="ltr">+{x.customer_phone}</span> · </>}
                        {t('joined_at', { time: fmtTime(x.created_at) })}
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button size="xs" variant="secondary" icon={MegaphoneIcon} onClick={() => ticketAct(x, 'called')}>{t('act_call')}</Button>
                        <Tooltip content={t('act_skip')}><Button size="icon-sm" variant="ghost" icon={ForwardIcon} aria-label={t('act_skip')} onClick={() => ticketAct(x, 'skipped')} /></Tooltip>
                        <Tooltip content={t('act_cancel')}><Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('act_cancel')} className="hover:text-danger" onClick={() => ticketAct(x, 'cancelled')} /></Tooltip>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card padding="none">
            <h2 className="px-5 py-4 text-base font-semibold text-ink sm:px-6">{t('history')}</h2>
            {finished.length === 0 ? (
              <p className="border-t border-line-soft px-6 py-6 text-center text-sm text-muted">{t('no_history')}</p>
            ) : (
              <ul className="max-h-80 divide-y divide-line-soft overflow-y-auto border-t border-line-soft">
                {finished.map(x => (
                  <li key={x.id} className="flex items-center gap-3 px-5 py-2.5 sm:px-6">
                    <span className="tabular w-16 shrink-0 font-mono text-sm font-semibold text-ink" dir="ltr">{lab(x)}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-body" dir="auto">{x.customer_name || t('walk_in')}</span>
                    <Badge size="sm" tone={STATUS_TONE[x.status]}>{t(`st_${x.status}` as 'st_done')}</Badge>
                    <span className="tabular hidden w-14 text-end text-xs text-muted sm:block">{x.finished_at ? fmtTime(x.finished_at) : ''}</span>
                    {canEdit && x.status !== 'done' && (
                      <Tooltip content={t('act_back')}><Button size="icon-sm" variant="ghost" icon={ArrowUturnLeftIcon} aria-label={t('act_back')} onClick={() => ticketAct(x, 'waiting')} /></Tooltip>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="flex flex-col gap-6">
          <PosterPanel line={line} business={business} />
        </div>
      </div>

      <LineFormModal open={editing} onClose={() => setEditing(false)} title={t('edit_line')} saving={put.isLoading}
        initial={{ name: line.name, prefix: line.prefix, avg_service_min: String(line.avg_service_min), notify_ahead: String(line.notify_ahead), welcome_text: line.welcome_text || '' }}
        onSave={f => put.mutate({ name: f.name.trim(), prefix: f.prefix, avg_service_min: +f.avg_service_min, notify_ahead: +f.notify_ahead, welcome_text: f.welcome_text })} />
      <WalkInModal open={walkIn} onClose={() => setWalkIn(false)} refused={refused} saving={act.isLoading && act.variables?.action === 'add'} onSave={b => act.mutate({ action: 'add', ...b })} />
      <ConfirmDialog destructive open={toDelete} onClose={() => setToDelete(false)} onConfirm={() => del.mutate()} loading={del.isLoading}
        title={t('delete_title')} description={t('delete_desc', { name: line.name })} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
    </div>
  )
}

function LinesView({ o, canEdit, onOpen }: { o: SchedulingOverview; canEdit: boolean; onOpen: (id: string) => void }) {
  const { t, fmtNumber } = useT(messages)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const [creating, setCreating] = useState(false)
  const q = useQuery<{ lines: Line[]; limit: number }>('queue-lines', () => axios.get('/api/queue/lines').then(r => r.data), { refetchInterval: 15_000 })
  const create = useMutation((f: LineForm) => axios.post('/api/queue/lines', {
    name: f.name.trim(), prefix: f.prefix, avg_service_min: +f.avg_service_min, notify_ahead: +f.notify_ahead, welcome_text: f.welcome_text,
  }).then(r => r.data), {
    onSuccess: (d: { line: Line }) => { qc.invalidateQueries('queue-lines'); setCreating(false); toast.success(t('created')); onOpen(d.line.id) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const lines = q.data?.lines || []
  const limit = q.data?.limit ?? o.access.maxQueueLines
  const atLimit = limit >= 0 && lines.length >= limit
  const limitText = limit < 0 ? t('limit_unlimited', { used: fmtNumber(lines.length) }) : t('limit_label', { used: fmtNumber(lines.length), max: fmtNumber(limit) })

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow={t('page_title')}
        title={t('title')}
        description={t('description')}
        actions={canEdit && lines.length > 0 && (
          <Button icon={PlusIcon} onClick={() => setCreating(true)} disabled={atLimit}>{t('new_line')}</Button>
        )}
      >
        {q.data && lines.length > 0 && <p className="text-sm text-muted tabular">{limitText}</p>}
      </PageHeader>

      {q.isError && !q.data ? <Card><LoadError onRetry={() => q.refetch()} /></Card>
        : q.isLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={4} /></Card>)}</div>
        : lines.length === 0 ? (
          <EmptyState variant="card" icon={QueueListIcon} title={t('empty_title')} description={t('empty_desc')}
            action={canEdit ? <Button icon={PlusIcon} onClick={() => setCreating(true)} disabled={atLimit}>{t('empty_action')}</Button> : undefined} />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {lines.map(l => {
              const s = l.summary
              return (
                <Card key={l.id} interactive padding="lg" className="flex cursor-pointer flex-col gap-4" onClick={() => onOpen(l.id)}
                  role="button" tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(l.id) } }}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold text-ink" dir="auto">{l.name}</h3>
                      <p className="mt-0.5 text-xs text-muted">{t('min_short', { n: fmtNumber(l.avg_service_min) })} · {t('avg_service')}</p>
                    </div>
                    <Badge tone={l.is_open ? 'success' : 'neutral'} dot size="sm">{l.is_open ? t('open') : t('closed')}</Badge>
                  </div>
                  <div className="flex items-end justify-between gap-3 rounded-card bg-surface-2 p-4">
                    <div>
                      <p className="text-xs text-muted">{t('now_serving')}</p>
                      <p className="tabular font-mono text-3xl font-extrabold text-ink" dir="ltr">{s?.current ? label(l.prefix, s.current.number) : t('nobody')}</p>
                    </div>
                    <div className="text-end">
                      <p className="tabular text-2xl font-bold text-ink">{fmtNumber(s?.waiting ?? 0)}</p>
                      <p className="text-xs text-muted">{t('waiting')}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
                    <span className="tabular">{t('served')}: <b className="font-semibold text-ink">{fmtNumber(s?.served ?? 0)}</b></span>
                    <span className="tabular">{t('est_wait')}: <b className="font-semibold text-ink">{t('min_short', { n: fmtNumber(s?.est_wait_min ?? 0) })}</b></span>
                  </div>
                  <span className="mt-auto inline-flex items-center gap-1 text-sm font-medium text-link">
                    {t('manage')}<ArrowRightIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                  </span>
                </Card>
              )
            })}
          </div>
        )}

      {lines.length > 0 && <OfficialTemplates area="queue" />}

      <LineFormModal open={creating} onClose={() => setCreating(false)} title={t('new_line')} initial={EMPTY_FORM} saving={create.isLoading} onSave={f => create.mutate(f)} />
    </div>
  )
}

export default function QueuePage() {
  const { t } = useT(messages)
  const router = useRouter()
  const canEdit = usePermissions().can('appointments', 'edit')
  const lineId = typeof router.query.line === 'string' ? router.query.line : null
  const open = (id: string | null) => router.push({ pathname: '/dashboard/queue', query: id ? { line: id } : {} }, undefined, { shallow: true })
  return (
    <DashboardLayout title={t('page_title')}>
      <SchedulingGate feature="queue">
        {o => lineId
          ? <StaffScreen lineId={lineId} canEdit={canEdit} business={String(o.settings?.business_name || '')} tz={String(o.settings?.timezone || 'UTC')} onBack={() => open(null)} />
          : <LinesView o={o} canEdit={canEdit} onOpen={id => open(id)} />}
      </SchedulingGate>
    </DashboardLayout>
  )
}
