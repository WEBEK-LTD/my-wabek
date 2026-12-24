import { useEffect, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import {
  ArrowPathIcon, ArrowTopRightOnSquareIcon, LockClosedIcon, PlusIcon, TrashIcon, TruckIcon,
} from '@heroicons/react/24/outline'
import {
  Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, Input, Modal, SearchInput, Select, Skeleton, Switch,
  Table, TBody, TD, TH, THead, TR, Tabs,
} from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import { getProvider } from '@/lib/integrations/registry'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { STAGE_TONE, errMessage, type PublicConnection } from './shared'

type Key = keyof typeof messages.en

export interface ShipmentRow {
  id: string
  connection_id: string
  order_record_id: string | null
  order_reference: string | null
  tracking_number: string
  tracking_url: string | null
  label_url: string | null
  stage: string
  status_text: string | null
  recipient_phone: string | null
  recipient_name: string | null
  notify_whatsapp: boolean
  last_checked_at: string | null
  updated_at: string
  created_at: string
}

/** Shipments list (all carriers) + "New shipment". */
export function ShipmentsPanel({ carriers, locked, loadingCarriers, canEdit, connectionId, order }: {
  carriers: PublicConnection[]
  locked: boolean
  loadingCarriers?: boolean
  canEdit: boolean
  connectionId?: string
  order?: { id: string; number: string } | null
}) {
  const { t, fmtRelative } = useT(messages)
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [stopping, setStopping] = useState<ShipmentRow | null>(null)
  const { data, isLoading, isError, error, refetch } = useQuery(['crm-shipments', page, q, connectionId],
    () => axios.get('/api/integrations/shipments', { params: { page, q: q || undefined, connection_id: connectionId } }).then(r => r.data as { shipments: ShipmentRow[]; total: number; page_size: number }),
    { keepPreviousData: true, enabled: !locked, retry: 1 })
  const carrierById = new Map(carriers.map(c => [c.id, c]))
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1

  const refresh = async (s: ShipmentRow) => {
    setBusyId(s.id)
    try { await axios.post(`/api/integrations/shipments/${s.id}`); await refetch() }
    catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setBusyId(null) }
  }
  const stop = async () => {
    if (!stopping) return
    setBusyId(stopping.id)
    try { await axios.delete(`/api/integrations/shipments/${stopping.id}`); setStopping(null); await refetch() }
    catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setBusyId(null) }
  }

  if (locked) {
    return <EmptyState variant="card" icon={LockClosedIcon} title={t('sh_locked_title')} description={t('sh_locked_desc')}
      action={<Button href="/dashboard/billing" variant="dark">{t('locked_cta', { plan: t('plan_pro') })}</Button>} />
  }

  return (
    <Card padding="none">
      <div className="p-5 sm:p-6">
        <CardHeader icon={TruckIcon} title={t('sh_title')} subtitle={t('sh_desc')}
          action={canEdit && carriers.length > 0 ? <Button size="sm" icon={PlusIcon} onClick={() => setCreating(true)}>{t('sh_new')}</Button> : undefined} />
        {(data?.total || q) ? (
          <SearchInput className="mt-4 max-w-md" value={q} onChange={v => { setQ(v); setPage(1) }} placeholder={t('sh_search')} aria-label={t('sh_search')} />
        ) : null}
      </div>
      {isLoading || loadingCarriers ? (
        <div className="space-y-2 px-5 pb-5 sm:px-6"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
      ) : isError ? (
        <div className="px-5 pb-6 sm:px-6"><CrmErrorState size="sm" error={error} onRetry={() => refetch()} /></div>
      ) : !data?.shipments.length ? (
        <div className="px-5 pb-6 sm:px-6">
          <EmptyState size="sm" icon={TruckIcon} title={q ? t('no_results') : t('sh_empty_title')}
            description={q ? undefined : carriers.length ? t('sh_empty_desc') : t('sh_no_carrier')}
            action={!q && canEdit && carriers.length ? <Button size="sm" icon={PlusIcon} onClick={() => setCreating(true)}>{t('sh_new')}</Button> : undefined} />
        </div>
      ) : (
        <>
          <Table minWidth={760} dense>
            <THead><TR>
              <TH>{t('sh_col_tracking')}</TH><TH>{t('sh_col_carrier')}</TH><TH>{t('sh_col_order')}</TH>
              <TH>{t('sh_col_recipient')}</TH><TH>{t('sh_col_status')}</TH><TH>{t('sh_col_updated')}</TH><TH align="end"><span className="sr-only">{t('actions')}</span></TH>
            </TR></THead>
            <TBody>
              {data.shipments.map(s => {
                const conn = carrierById.get(s.connection_id)
                const def = conn ? getProvider(conn.provider) : undefined
                return (
                  <TR key={s.id}>
                    <TD><code dir="ltr" className="font-mono text-[13px] text-ink">{s.tracking_number}</code></TD>
                    <TD>{def?.name || '—'}</TD>
                    <TD><span dir="ltr">{s.order_reference || '—'}</span></TD>
                    <TD sub={s.recipient_phone ? <span dir="ltr">+{s.recipient_phone}</span> : undefined}>{s.recipient_name || '—'}</TD>
                    <TD><Badge size="sm" tone={STAGE_TONE[s.stage] || 'neutral'} dot>{t(`stage_${s.stage}` as Key)}</Badge>{!s.notify_whatsapp && <span className="ms-2 text-xs text-muted">{t('sh_muted')}</span>}</TD>
                    <TD className="text-muted">{fmtRelative(s.last_checked_at || s.updated_at)}</TD>
                    <TD align="end">
                      <div className="flex justify-end gap-1">
                        {s.tracking_url && <Button size="icon-sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={s.tracking_url} external aria-label={t('sh_open')} />}
                        {canEdit && <Button size="icon-sm" variant="ghost" icon={ArrowPathIcon} loading={busyId === s.id} onClick={() => refresh(s)} aria-label={t('sh_refresh')} />}
                        {canEdit && <Button size="icon-sm" variant="ghost" icon={TrashIcon} onClick={() => setStopping(s)} aria-label={t('sh_stop')} />}
                      </div>
                    </TD>
                  </TR>
                )
              })}
            </TBody>
          </Table>
          {pages > 1 && (
            <div className="flex items-center justify-between gap-3 border-t border-line-soft px-5 py-3 text-sm text-muted sm:px-6">
              <span className="tabular">{t('page_of', { page, pages })}</span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t('prev')}</Button>
                <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>{t('next')}</Button>
              </div>
            </div>
          )}
        </>
      )}
      <NewShipmentModal open={creating} carriers={carriers} order={order || null} onClose={() => setCreating(false)} onDone={() => { setCreating(false); setPage(1); refetch() }} />
      <ConfirmDialog open={!!stopping} onClose={() => setStopping(null)} onConfirm={stop} destructive loading={!!busyId}
        title={t('sh_stop_title')} description={t('sh_stop_desc')} confirmLabel={t('sh_stop')} cancelLabel={t('cancel')} />
    </Card>
  )
}

const EMPTY: Record<string, string> = { weight_kg: '', pieces: '1', country: '' }

export function NewShipmentModal({ open, carriers, order, onClose, onDone }: {
  open: boolean
  carriers: PublicConnection[]
  order: { id: string; number: string } | null
  onClose: () => void
  onDone: () => void
}) {
  const { t } = useT(messages)
  const [mode, setMode] = useState<'create' | 'track'>('create')
  const [carrierId, setCarrierId] = useState('')
  const [f, setF] = useState<Record<string, string>>(EMPTY)
  const [notify, setNotify] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [bad, setBad] = useState<string[]>([])
  // What was typed belongs to one order: the next one starts empty.
  const orderId = order?.id
  useEffect(() => { setF(EMPTY); setMode('create'); setNotify(true); setError(null); setBad([]) }, [orderId])
  const carrier = carriers.find(c => c.id === (carrierId || carriers[0]?.id))
  const def = carrier ? getProvider(carrier.provider) : undefined
  const canCreate = !!def?.capabilities.includes('create_awb')
  const effMode = canCreate ? mode : 'track'
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF(v => ({ ...v, [k]: e.target.value }))

  const submit = async () => {
    if (!carrier) return
    setBusy(true); setError(null); setBad([])
    try {
      const body = effMode === 'track'
        ? { connection_id: carrier.id, mode: 'track', tracking_number: f.tracking_number, reference: f.reference, recipient_name: f.name, recipient_phone: f.phone, order_record_id: order?.id, notify }
        : {
            connection_id: carrier.id, mode: 'create', order_record_id: order?.id, reference: f.reference, notify,
            receiver: { name: f.name, phone: f.phone, line1: f.line1, city: f.city, country: f.country },
            weight_kg: f.weight_kg, pieces: f.pieces, cod_amount: f.cod_amount === '' || f.cod_amount === undefined ? undefined : f.cod_amount,
          }
      await axios.post('/api/integrations/shipments', body)
      toast.success(effMode === 'track' ? t('ns_tracking_started') : t('ns_created'))
      setF(EMPTY)
      onDone()
    } catch (e) {
      const fields = (e as { response?: { data?: { fields?: string[] } } })?.response?.data?.fields
      if (Array.isArray(fields)) setBad(fields.map(x => x === 'tracking_number' ? 'tracking_number' : x))
      setError(errMessage(e, t as never))
    } finally { setBusy(false) }
  }
  const err = (k: string) => (bad.includes(k) ? t('required') : undefined)
  const fromOrder = !!order

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} size="lg" icon={TruckIcon}
      title={t('ns_title')} description={order ? t('ns_from_order', { number: order.number }) : t('ns_desc')}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
        <Button onClick={submit} loading={busy} disabled={!carrier}>{effMode === 'track' ? t('ns_track') : t('ns_create')}</Button>
      </>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('ns_carrier')}>
            <Select value={carrier?.id || ''} onChange={e => setCarrierId(e.target.value)}
              options={carriers.map(c => ({ value: c.id, label: `${getProvider(c.provider)?.name || c.provider}${c.display_name && c.display_name !== getProvider(c.provider)?.name ? ` · ${c.display_name}` : ''}` }))} />
          </Field>
          <Field label={t('ns_reference')} hint={fromOrder ? t('ns_reference_hint') : undefined}>
            <Input dir="ltr" value={f.reference || ''} onChange={set('reference')} placeholder={order?.number} />
          </Field>
        </div>
        {canCreate && (
          <Tabs variant="segmented" size="sm" value={effMode} onChange={v => setMode(v as 'create' | 'track')} aria-label={t('ns_mode_aria')}
            tabs={[{ id: 'create', label: t('ns_mode_create') }, { id: 'track', label: t('ns_mode_track') }]} />
        )}
        {effMode === 'track' && (
          <Field label={t('ns_tracking')} required error={err('tracking_number')}>
            <Input dir="ltr" value={f.tracking_number || ''} onChange={set('tracking_number')} invalid={bad.includes('tracking_number')} />
          </Field>
        )}
        <fieldset className="space-y-4">
          <legend className="mb-2 text-sm font-semibold text-ink">{t('ns_receiver')}{fromOrder && <span className="ms-2 text-xs font-normal text-muted">{t('ns_receiver_from_order')}</span>}</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('ns_name')} required={effMode === 'create' && !fromOrder} error={err('name')}><Input value={f.name || ''} onChange={set('name')} invalid={bad.includes('name')} /></Field>
            <Field label={t('ns_phone')} required={effMode === 'create' && !fromOrder} error={err('phone')} hint={t('ns_phone_hint')}>
              <Input dir="ltr" inputMode="tel" value={f.phone || ''} onChange={set('phone')} placeholder="+9665…" invalid={bad.includes('phone')} />
            </Field>
            {effMode === 'create' && <>
              <Field label={t('ns_line1')} required={!fromOrder} error={err('line1')} className="sm:col-span-2"><Input value={f.line1 || ''} onChange={set('line1')} invalid={bad.includes('line1')} /></Field>
              <Field label={t('ns_city')} required={!fromOrder} error={err('city')}><Input value={f.city || ''} onChange={set('city')} invalid={bad.includes('city')} /></Field>
              <Field label={t('ns_country')} hint={t('ns_country_hint')}><Input dir="ltr" maxLength={2} value={f.country || ''} onChange={set('country')} placeholder="SA" /></Field>
            </>}
          </div>
        </fieldset>
        {effMode === 'create' && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t('ns_weight')}><Input dir="ltr" type="number" min={0.1} step={0.1} value={f.weight_kg} placeholder={String(carrier?.settings?.default_weight_kg || 1)} onChange={set('weight_kg')} /></Field>
            <Field label={t('ns_pieces')}><Input dir="ltr" type="number" min={1} step={1} value={f.pieces} onChange={set('pieces')} /></Field>
            <Field label={t('ns_cod')} hint={fromOrder ? t('ns_cod_hint_order') : t('ns_cod_hint')}><Input dir="ltr" type="number" min={0} step={0.01} value={f.cod_amount || ''} onChange={set('cod_amount')} /></Field>
          </div>
        )}
        <Switch checked={notify} onChange={setNotify} label={t('ns_notify')} description={t('ns_notify_desc')} />
        {error && <p role="alert" className="rounded-card bg-danger-bg p-3 text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  )
}
