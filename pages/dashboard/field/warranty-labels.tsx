// Field team → Warranty QR labels (roadmap #118): printable serial batches, serial checks, scan analytics.
// Registration itself (pages, warranties) lives in CRM → Warranties.
import { useEffect, useState, useMemo } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, DocumentDuplicateIcon, ExclamationTriangleIcon, EyeIcon, NoSymbolIcon, PlusIcon, PrinterIcon, QrCodeIcon, ShieldCheckIcon, EllipsisHorizontalIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  AreaChart, Badge, Button, CHART_COLORS, Card, CardHeader, Checkbox, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton,
  StatCard, Switch, Tabs, Textarea, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { FieldGate, usageText, useFieldErrorText } from '@/components/field-team/FieldGate'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/field-team/labels'
import common from '@/locales/dashboard/field-team/common'

const LAYOUTS = ['a4_3x8', 'a4_2x7', 'a4_4x10', 'letter_3x10'] as const
type Layout = (typeof LAYOUTS)[number]
interface RegPage { id: string; slug: string; title: string; product_name: string; serial_mode?: 'free' | 'validated'; is_active: boolean; registrations: number }
interface Batch { id: string; page_id: string; name: string; prefix: string; quantity: number; label_layout: Layout; created_at: string; registered: number; scanned: number; printable: number }
interface Analytics {
  totals: { views: number; registered: number; duplicate: number; unknown: number; void: number }
  countries: { key: string; n: number }[]; devices: { key: string; n: number }[]; trend: { day: string; views: number; registered: number }[]
  trend_step: 'day' | 'week'
}
interface BatchPage { batches: Batch[]; batches_total: number }
interface Data { pages: RegPage[]; analytics: Analytics; days: number; plan: { limit: number; used: number } }

function BatchModal({ open, onClose, pages, remaining, onCreated }: { open: boolean; onClose: () => void; pages: RegPage[]; remaining: number | null; onCreated: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const [f, setF] = useState({ page_id: '', name: '', quantity: '100', prefix: '', layout: 'a4_3x8' as Layout, notes: '' })
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) setF({ page_id: pages[0]?.id || '', name: '', quantity: '100', prefix: '', layout: 'a4_3x8', notes: '' }) }, [open, pages])
  const qty = Number(f.quantity)
  const qtyOk = Number.isInteger(qty) && qty >= 1 && qty <= 5000 && (remaining === null || qty <= remaining)
  const valid = f.page_id && f.name.trim() && qtyOk
  const save = async () => {
    setBusy(true)
    try {
      await axios.post('/api/field/labels', { ...f, quantity: qty })
      toast.success(t('created'))
      onCreated()
    } catch (e) {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      toast.error(code && `err_${code}` in messages.en ? t(`err_${code}` as 'err_invalid_page') : errText(e))
    } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={t('new_batch')} icon={QrCodeIcon} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={save} loading={busy} disabled={!valid}>{tc('create')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('f_page')} required className="sm:col-span-2">
          <Select value={f.page_id} onChange={e => setF({ ...f, page_id: e.target.value })} options={pages.map(p => ({ value: p.id, label: `${p.product_name} — ${p.title}` }))} />
        </Field>
        <Field label={t('f_name')} required><Input value={f.name} maxLength={120} placeholder={t('f_name_ph')} onChange={e => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label={t('f_qty')} required hint={remaining !== null ? t('remaining', { n: fmtNumber(remaining) }) : t('f_qty_hint')} error={f.quantity && !qtyOk ? t('err_invalid_quantity') : undefined}>
          <Input type="number" inputMode="numeric" min={1} max={5000} value={f.quantity} onChange={e => setF({ ...f, quantity: e.target.value })} />
        </Field>
        <Field label={t('f_prefix')} hint={t('f_prefix_hint')}>
          <Input dir="ltr" className="font-mono uppercase" maxLength={6} value={f.prefix} onChange={e => setF({ ...f, prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} />
        </Field>
        <Field label={t('f_layout')}>
          <Select value={f.layout} onChange={e => setF({ ...f, layout: e.target.value as Layout })} options={LAYOUTS.map(l => ({ value: l, label: t(`layout_${l}`) }))} />
        </Field>
        <Field label={t('f_notes')} className="sm:col-span-2"><Textarea rows={2} maxLength={500} value={f.notes} onChange={e => setF({ ...f, notes: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

// Same as lib/field-team/labels-pdf LABELS_PER_PART (that module is server-only: fonts, pdf-lib).
const LABELS_PER_PART = 480

function PrintMenu({ batch }: { batch: Batch }) {
  const { t, lang, fmtNumber } = useT(messages)
  const [open, setOpen] = useState(false)
  const [layout, setLayout] = useState<Layout>(batch.label_layout)
  const [outline, setOutline] = useState(false)
  const [part, setPart] = useState(1)
  const parts = Math.max(1, Math.ceil(batch.printable / LABELS_PER_PART))
  const url = `/api/field/labels/${batch.id}/pdf?layout=${layout}&lang=${lang}&part=${part}${outline ? '&outline=1' : ''}`
  return (
    <>
      <Button size="sm" variant="secondary" icon={PrinterIcon} onClick={() => setOpen(true)}>{t('print')}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`${t('print')} · ${batch.name}`} icon={PrinterIcon} size="sm"
        footer={<Button href={url} target="_blank" rel="noopener" icon={PrinterIcon} onClick={() => setOpen(false)}>{t('print')}</Button>}>
        <div className="flex flex-col gap-4">
          <Field label={t('print_layout')}><Select value={layout} onChange={e => setLayout(e.target.value as Layout)} options={LAYOUTS.map(l => ({ value: l, label: t(`layout_${l}`) }))} /></Field>
          {parts > 1 && (
            <Field label={t('print_part')} hint={t('print_part_hint', { n: fmtNumber(LABELS_PER_PART) })}>
              <Select value={String(part)} onChange={e => setPart(Number(e.target.value))}
                options={Array.from({ length: parts }, (_, i) => ({ value: String(i + 1), label: t('print_part_range', { from: fmtNumber(i * LABELS_PER_PART + 1), to: fmtNumber(Math.min(batch.printable, (i + 1) * LABELS_PER_PART)) }) }))} />
            </Field>
          )}
          <Checkbox label={t('print_outline')} checked={outline} onChange={e => setOutline(e.target.checked)} />
        </div>
      </Modal>
    </>
  )
}

function Tally({ title, rows, label }: { title: string; rows: { key: string; n: number }[]; label: (k: string) => string }) {
  const { t, fmtNumber } = useT(messages)
  const max = Math.max(1, ...rows.map(r => r.n))
  return (
    <Card>
      <h3 className="mb-3 text-sm font-semibold text-ink">{title}</h3>
      {!rows.length ? <p className="text-sm text-muted">{t('no_scans')}</p> : (
        <ul className="flex flex-col gap-2.5">
          {rows.map(r => (
            <li key={r.key} className="text-sm">
              <div className="mb-1 flex justify-between gap-2"><span className="text-body">{label(r.key)}</span><span className="tabular-nums text-muted">{fmtNumber(r.n)}</span></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-brand-gradient" style={{ width: `${(r.n / max) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function LabelsScreen() {
  const { t, lang, locale, fmtNumber, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const shortDay = (d: string) => { try { return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`)) } catch { return d } }
  const canEdit = usePermissions().can('field_team', 'edit')
  const qc = useQueryClient()
  const [days, setDays] = useState('30')
  const [creating, setCreating] = useState(false)
  const [voiding, setVoiding] = useState<Batch | null>(null)
  const q = useQuery<Data>(['field-labels', days], () => axios.get('/api/field/labels', { params: { days } }).then(r => r.data), { keepPreviousData: true })
  const bq = useInfiniteQuery<BatchPage>(['field-labels', 'batches'], ({ pageParam = 1 }) => axios.get('/api/field/labels', { params: { batches_page: pageParam } }).then(r => r.data), {
    enabled: q.isSuccess, getNextPageParam: (last, all) => (last.batches.length && all.reduce((n, p) => n + p.batches.length, 0) < last.batches_total ? all.length + 1 : undefined),
  })
  const batches = Array.from(new Map((bq.data?.pages || []).flatMap(p => p.batches).map(b => [b.id, b])).values())
  const mode = useMutation((p: { page_id: string; serial_mode: 'free' | 'validated' }) => axios.patch('/api/field/labels/pages', p), {
    onSuccess: () => { qc.invalidateQueries('field-labels'); toast.success(tc('saved')) }, onError: e => { toast.error(errText(e)) },
  })
  const voidBatch = useMutation((id: string) => axios.delete(`/api/field/labels/${id}`).then(r => r.data), {
    onSuccess: d => { qc.invalidateQueries('field-labels'); toast.success(t('voided', { n: fmtNumber(d.voided) })) }, onError: e => { toast.error(errText(e)) },
  })
  const data = q.data
  const remaining = data && data.plan.limit >= 0 ? Math.max(0, data.plan.limit - data.plan.used) : null
  const regionName = (() => { try { return new Intl.DisplayNames([lang], { type: 'region' }) } catch { return null } })()
  const openPages = useMemo(() => (data?.pages || []).filter(p => p.is_active), [data?.pages])
  const pageOf = (id: string) => data?.pages.find(p => p.id === id)

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
        actions={canEdit && openPages.length ? <Button icon={PlusIcon} disabled={remaining === 0} onClick={() => setCreating(true)}>{t('new_batch')}</Button> : null}>
        {data && <p className={cn('text-xs', remaining === 0 ? 'text-warning' : 'text-muted')}>{usageText(tc, data.plan.used, data.plan.limit, n => fmtNumber(n))}</p>}
      </PageHeader>
      {q.isLoading ? (
        <><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div><Card><Skeleton lines={8} /></Card></>
      ) : q.isError || !data ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : !data.pages.length ? (
        <Card padding="lg"><EmptyState icon={ShieldCheckIcon} title={t('no_pages_title')} description={t('no_pages_desc')} action={<Button href="/dashboard/warranties?tab=pages">{t('open_warranties')}</Button>} /></Card>
      ) : (
        <>
          <div className="flex justify-end">
            <Tabs variant="segmented" size="sm" idPrefix="labels-days" aria-label={tc('last_days', { n: days })} value={days} onChange={setDays}
              tabs={[{ id: '7', label: tc('days_7') }, { id: '30', label: tc('days_30') }, { id: '90', label: tc('days_90') }, { id: '365', label: tc('days_365') }]} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard icon={EyeIcon} label={t('stat_scans')} value={fmtNumber(data.analytics.totals.views)} />
            <StatCard icon={ShieldCheckIcon} label={t('stat_registered')} value={fmtNumber(data.analytics.totals.registered)} />
            <StatCard icon={DocumentDuplicateIcon} label={t('stat_duplicate')} value={fmtNumber(data.analytics.totals.duplicate)} subTone={data.analytics.totals.duplicate ? 'warning' : 'muted'} />
            <StatCard icon={ExclamationTriangleIcon} label={t('stat_unknown')} value={fmtNumber(data.analytics.totals.unknown + data.analytics.totals.void)} sub={t('stat_unknown_hint')} subTone={data.analytics.totals.unknown ? 'danger' : 'muted'} />
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <h3 className="mb-3 text-sm font-semibold text-ink">{t('trend')}{data.analytics.trend_step === 'week' && <span className="ms-2 text-xs font-normal text-muted">{t('trend_weeks')}</span>}</h3>
              <AreaChart height={220} ariaLabel={t('trend')} labels={data.analytics.trend.map(d => shortDay(d.day))}
                series={[{ name: t('series_scans'), data: data.analytics.trend.map(d => d.views), color: CHART_COLORS[0] }, { name: t('series_registered'), data: data.analytics.trend.map(d => d.registered), color: CHART_COLORS[1] }]}
                formatValue={v => fmtNumber(v)} showLegend />
            </Card>
            <div className="flex flex-col gap-4">
              <Tally title={t('countries')} rows={data.analytics.countries} label={k => (k === 'unknown' ? t('unknown') : regionName?.of(k) || k)} />
              <Tally title={t('devices')} rows={data.analytics.devices} label={k => (['ios', 'android', 'desktop', 'other'].includes(k) ? t(`device_${k}` as 'device_ios') : t('unknown'))} />
            </div>
          </div>
          <Card padding="none">
            <CardHeader title={t('pages')} />
            <ul className="divide-y divide-line-soft">
              {data.pages.map(p => (
                <li key={p.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-medium text-ink"><span className="truncate" dir="auto">{p.product_name}</span>{!p.is_active && <Badge size="sm" tone="neutral">{t('page_off')}</Badge>}</p>
                    <p className="truncate text-sm text-muted" dir="auto">{p.title} · {t('registrations', { n: fmtNumber(p.registrations) })}</p>
                  </div>
                  <Switch size="sm" disabled={!canEdit || mode.isLoading} checked={p.serial_mode === 'validated'} label={t('serial_check')} description={t('serial_check_desc')}
                    onChange={v => mode.mutate({ page_id: p.id, serial_mode: v ? 'validated' : 'free' })} className="sm:max-w-sm" />
                </li>
              ))}
            </ul>
          </Card>
          <Card padding="none">
            <CardHeader title={t('batches')} />
            {bq.isError && !bq.data ? <LoadError onRetry={() => bq.refetch()} /> : !bq.data ? <div className="px-5 pb-6"><Skeleton className="h-24" /></div> : !batches.length ? <p className="px-5 pb-6 text-sm text-muted">{t('batches_empty')}</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead><tr className="border-y border-line-soft bg-surface-2 text-start text-xs font-medium uppercase tracking-wide text-muted">
                    {['col_batch', 'col_product', 'col_qty', 'col_scanned', 'col_registered', 'col_created'].map(k => <th key={k} className="px-4 py-2.5 text-start font-medium">{t(k as 'col_batch')}</th>)}
                    <th className="px-4 py-2.5"><span className="sr-only">{tc('more')}</span></th>
                  </tr></thead>
                  <tbody className="divide-y divide-line-soft">
                    {batches.map(b => (
                      <tr key={b.id}>
                        <td className="px-4 py-3"><p className="font-medium text-ink" dir="auto">{b.name}</p>{b.prefix && <p className="font-mono text-xs text-muted" dir="ltr">{b.prefix}-…</p>}</td>
                        <td className="px-4 py-3 text-body" dir="auto">{pageOf(b.page_id)?.product_name || '—'}</td>
                        <td className="px-4 py-3 tabular-nums">{fmtNumber(b.quantity)}</td>
                        <td className="px-4 py-3 tabular-nums">{fmtNumber(b.scanned)}</td>
                        <td className="px-4 py-3"><Badge tone={b.registered ? 'success' : 'neutral'} size="sm">{fmtNumber(b.registered)}</Badge></td>
                        <td className="px-4 py-3 text-muted">{fmtDate(b.created_at)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            {b.printable > 0 && <PrintMenu batch={b} />}
                            <Dropdown align="end" label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                              items={[
                                { label: t('download_csv'), icon: ArrowDownTrayIcon, href: `/api/field/labels/${b.id}?format=csv` },
                                ...(canEdit ? [{ label: t('void_unused'), icon: NoSymbolIcon, danger: true, onClick: () => setVoiding(b) }] : []),
                              ]} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {bq.hasNextPage && (
              <div className="flex justify-center border-t border-line-soft px-4 py-3">
                <Button size="sm" variant="secondary" loading={bq.isFetchingNextPage} onClick={() => { void bq.fetchNextPage().then(r => { if (r.isError) toast.error(errText(r.error)) }) }}>{t('load_more')}</Button>
              </div>
            )}
          </Card>
          <BatchModal open={creating} onClose={() => setCreating(false)} pages={openPages} remaining={remaining} onCreated={() => { setCreating(false); qc.invalidateQueries('field-labels') }} />
          <ConfirmDialog open={!!voiding} onClose={() => setVoiding(null)} destructive title={t('void_unused')} description={voiding ? t('void_confirm', { name: voiding.name }) : ''}
            confirmLabel={t('void_unused')} onConfirm={() => { if (voiding) voidBatch.mutate(voiding.id); setVoiding(null) }} />
        </>
      )}
    </div>
  )
}

export default function WarrantyLabelsPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('page_title')}>
      <FieldGate feature="labels">{() => <LabelsScreen />}</FieldGate>
    </DashboardLayout>
  )
}
