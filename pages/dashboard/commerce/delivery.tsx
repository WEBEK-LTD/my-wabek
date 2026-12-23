import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BuildingOffice2Icon, EllipsisHorizontalIcon, MapIcon, MapPinIcon, PencilSquareIcon, PlusIcon, TrashIcon, TruckIcon, ViewfinderCircleIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Textarea } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { CommerceGate, apiErr, fieldErr, useMoney } from '@/components/commerce/shared'
import { useT } from '@/lib/i18n-local'
import { CURRENCY_CODES } from '@/lib/commerce/constants'
import messages from '@/locales/dashboard/commerce/misc'
import common from '@/locales/dashboard/commerce/common'

interface Zone {
  id: string; name: string; kind: 'radius' | 'polygon' | 'city'; radius_km: number | null; center_lat: number | null; center_lng: number | null
  polygon: [number, number][] | null; cities: string[]; fee: number; free_over: number | null; min_order: number | null; currency: string; sort_order: number; is_active: boolean
}
const KIND_ICON = { radius: ViewfinderCircleIcon, polygon: MapIcon, city: BuildingOffice2Icon }

export default function DeliveryPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('commerce', 'edit')
  const [editing, setEditing] = useState<Zone | 'new' | null>(null)
  const [toDelete, setToDelete] = useState<Zone | null>(null)
  const [testQ, setTestQ] = useState('')
  const [testR, setTestR] = useState<string | null>(null)
  const { data, isLoading, isError, refetch } = useQuery<{ zones: Zone[]; store: { lat: number | null; lng: number | null }; base_currency: string }>('commerce-zones', () => axios.get('/api/commerce/zones').then(r => r.data))
  const del = useMutation((id: string) => axios.delete(`/api/commerce/zones/${id}`), {
    onSuccess: () => { toast.success(tc('deleted')); setToDelete(null); qc.invalidateQueries('commerce-zones') },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const test = useMutation(() => {
    const m = testQ.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/)
    return axios.post('/api/commerce/zones/quote', m ? { lat: Number(m[1]), lng: Number(m[2]) } : { text: testQ }).then(r => r.data)
  }, { onSuccess: (r) => setTestR(r.rate_missing ? t('dz_test_rate', { zone: r.zone.name }) : r.zone ? t('dz_test_result', { zone: r.zone.name, fee: money(r.fee, r.currency) }) : t('dz_test_none')), onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) } })

  const zones = data?.zones || []
  const noStore = data && (data.store.lat === null || data.store.lng === null) && zones.some(z => z.kind === 'radius' && z.center_lat === null)
  const detail = (z: Zone) => z.kind === 'radius' ? t('dz_radius_n', { n: fmtNumber(Number(z.radius_km)) }) : z.kind === 'polygon' ? t('dz_points_n', { n: fmtNumber(z.polygon?.length || 0) }) : z.cities.slice(0, 4).join(t('list_sep')) + (z.cities.length > 4 ? ` +${fmtNumber(z.cities.length - 4)}` : '')

  return (
    <DashboardLayout>
      <CommerceGate>
        {() => (
          <div className="flex flex-col gap-6">
            <PageHeader eyebrow={tc('eyebrow')} title={t('dz_title')} description={t('dz_desc')} actions={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('dz_new')}</Button> : undefined} />
            {noStore && <p className="flex flex-wrap items-center gap-2 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning"><MapPinIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('dz_no_store')}<Button size="xs" variant="secondary" href="/dashboard/commerce/settings">{t('dz_store_settings')}</Button></p>}
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
              <div className="flex flex-col gap-3">
                {isLoading ? [0, 1, 2].map(i => <Skeleton key={i} className="h-24" />) : isError ? <Card><LoadError onRetry={() => refetch()} /></Card> : zones.length === 0 ? (
                  <EmptyState variant="card" icon={TruckIcon} title={t('dz_empty')} description={t('dz_empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('dz_new')}</Button> : undefined} />
                ) : (
                  <>
                    <p className="text-xs text-muted">{t('dz_order_hint')}</p>
                    {zones.map((z, i) => {
                      const Icon = KIND_ICON[z.kind]
                      return (
                        <Card key={z.id} padding="sm" className={z.is_active ? '' : 'opacity-60'}>
                          <div className="flex items-center gap-3">
                            <span className="tabular flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-3 text-xs font-semibold text-muted">{fmtNumber(i + 1)}</span>
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                            <div className="min-w-0 flex-1">
                              <p className="flex flex-wrap items-center gap-2 font-semibold text-ink">{z.name}{!z.is_active && <Badge size="sm">{t('dz_off')}</Badge>}</p>
                              <p className="truncate text-xs text-muted">{t(`dz_kind_${z.kind}` as 'dz_kind_city')} · {detail(z)}</p>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {z.free_over !== null && <Badge size="sm" tone="success">{t('dz_free_over', { amount: money(z.free_over, z.currency) })}</Badge>}
                                {z.min_order !== null && <Badge size="sm">{t('dz_min', { amount: money(z.min_order, z.currency) })}</Badge>}
                              </div>
                            </div>
                            <div className="text-end">
                              <p className="text-xs text-muted">{t('dz_fee')}</p>
                              <p className="tabular font-bold text-ink">{money(z.fee, z.currency)}</p>
                            </div>
                            {canEdit && <Dropdown label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                              items={[{ label: tc('edit'), icon: PencilSquareIcon, onClick: () => setEditing(z) }, { label: tc('delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setToDelete(z) }]} />}
                          </div>
                        </Card>
                      )
                    })}
                  </>
                )}
              </div>
              <Card>
                <CardHeader title={t('dz_test')} icon={MapPinIcon} />
                <p className="mt-2 text-sm text-muted">{t('dz_test_desc')}</p>
                <form className="mt-4 flex flex-col gap-3" onSubmit={e => { e.preventDefault(); if (testQ.trim()) test.mutate() }}>
                  <Field label={t('dz_test_city')}><Input placeholder="Giza · 30.0444, 31.2357" value={testQ} onChange={e => { setTestQ(e.target.value); setTestR(null) }} /></Field>
                  <Button type="submit" variant="secondary" loading={test.isLoading} disabled={!testQ.trim()}>{t('dz_test_btn')}</Button>
                  {testR && <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm font-medium text-ink" role="status">{testR}</p>}
                </form>
              </Card>
            </div>
          </div>
        )}
      </CommerceGate>
      <ZoneModal zone={editing} baseCurrency={data?.base_currency || 'USD'} nextOrder={zones.length} onClose={() => setEditing(null)} />
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) del.mutate(toDelete.id) }}
        title={t('dz_delete_title')} description={t('dz_delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={del.isLoading} />
    </DashboardLayout>
  )
}

function ZoneModal({ zone, baseCurrency, nextOrder, onClose }: { zone: Zone | 'new' | null; baseCurrency: string; nextOrder: number; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const z = zone && zone !== 'new' ? zone : null
  const blank = { name: '', kind: 'radius', radius_km: '5', center_lat: '', center_lng: '', polygon: '', cities: '', fee: '', free_over: '', min_order: '', currency: baseCurrency, sort_order: String(nextOrder), is_active: true }
  const [f, setF] = useState<Record<string, any>>(blank)
  const [err, setErr] = useState<{ field?: string; error?: string }>({})
  useEffect(() => {
    if (!zone) return
    setErr({})
    setF(z ? {
      name: z.name, kind: z.kind, radius_km: z.radius_km ?? '', center_lat: z.center_lat ?? '', center_lng: z.center_lng ?? '',
      polygon: (z.polygon || []).map(p => `${p[0]}, ${p[1]}`).join('\n'), cities: z.cities.join(', '), fee: z.fee, free_over: z.free_over ?? '', min_order: z.min_order ?? '',
      currency: z.currency, sort_order: z.sort_order, is_active: z.is_active,
    } : { ...blank, sort_order: String(nextOrder) })
  }, [zone]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: unknown) => setF(x => ({ ...x, [k]: v }))
  const save = useMutation(() => {
    const body = { ...f, polygon: String(f.polygon).split('\n').map((l: string) => l.split(',').map(Number)).filter((p: number[]) => p.length === 2 && p.every(Number.isFinite)) }
    return z ? axios.put(`/api/commerce/zones/${z.id}`, body) : axios.post('/api/commerce/zones', body)
  }, {
    onSuccess: () => { toast.success(tc('saved')); qc.invalidateQueries('commerce-zones'); onClose() },
    onError: (e) => { setErr((e as { response?: { data?: { field?: string; error?: string } } }).response?.data || {}); toast.error(apiErr(e, tc('error_generic'))) },
  })
  const fe = (k: string) => (err.field === k ? fieldErr(k, err.error) : undefined)
  return (
    <Modal open={!!zone} onClose={onClose} size="lg" icon={TruckIcon} title={z ? t('dz_form_edit') : t('dz_form_new')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="zone-form" loading={save.isLoading}>{tc('save')}</Button></>}>
      <form id="zone-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        <Field label={t('f_name')} required error={fe('name')}><Input value={f.name} onChange={e => set('name', e.target.value)} maxLength={120} /></Field>
        <Field label={t('f_kind')}><Select value={f.kind} onChange={e => set('kind', e.target.value)} options={(['radius', 'polygon', 'city'] as const).map(k => ({ value: k, label: t(`dz_kind_${k}`) }))} /></Field>
        {f.kind === 'radius' && <>
          <Field label={t('f_radius')} error={fe('radius_km')}><Input type="number" min={0} step="any" value={f.radius_km} onChange={e => set('radius_km', e.target.value)} endAdornment="km" /></Field>
          <div />
          <Field label={`${t('f_center')} · ${t('f_lat')}`} hint={t('f_center_hint')} error={fe('center_lat')}><Input dir="ltr" inputMode="decimal" value={f.center_lat} onChange={e => set('center_lat', e.target.value)} /></Field>
          <Field label={`${t('f_center')} · ${t('f_lng')}`} error={fe('center_lng')}><Input dir="ltr" inputMode="decimal" value={f.center_lng} onChange={e => set('center_lng', e.target.value)} /></Field>
        </>}
        {f.kind === 'polygon' && <div className="sm:col-span-2"><Field label={t('f_polygon')} hint={t('f_polygon_hint')} error={fe('polygon')}><Textarea rows={5} dir="ltr" className="font-mono text-xs" value={f.polygon} onChange={e => set('polygon', e.target.value)} placeholder={'30.07, 31.20\n30.07, 31.30\n29.98, 31.30\n29.98, 31.20'} /></Field></div>}
        {f.kind === 'city' && <div className="sm:col-span-2"><Field label={t('f_cities')} hint={t('f_cities_hint')} error={fe('cities')}><Textarea rows={3} value={f.cities} onChange={e => set('cities', e.target.value)} placeholder={t('f_cities_ph')} /></Field></div>}
        <Field label={t('f_fee')} required error={fe('fee')}><Input type="number" min={0} step="any" value={f.fee} onChange={e => set('fee', e.target.value)} endAdornment={f.currency} /></Field>
        <Field label={t('f_currency')}><Select value={f.currency} onChange={e => set('currency', e.target.value)} options={CURRENCY_CODES.map(c => ({ value: c, label: c }))} /></Field>
        <Field label={t('f_free_over')} error={fe('free_over')}><Input type="number" min={0} step="any" value={f.free_over} onChange={e => set('free_over', e.target.value)} endAdornment={f.currency} /></Field>
        <Field label={t('f_min_order')} error={fe('min_order')}><Input type="number" min={0} step="any" value={f.min_order} onChange={e => set('min_order', e.target.value)} endAdornment={f.currency} /></Field>
        <Field label={t('dz_order')} hint={t('dz_order_hint')}><Input type="number" value={f.sort_order} onChange={e => set('sort_order', e.target.value)} /></Field>
        <div className="flex items-end pb-2"><Switch checked={f.is_active} onChange={v => set('is_active', v)} label={t('f_active')} /></div>
      </form>
    </Modal>
  )
}
