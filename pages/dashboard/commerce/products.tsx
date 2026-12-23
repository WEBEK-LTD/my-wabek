import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArchiveBoxXMarkIcon, ArrowPathIcon, BellAlertIcon, CubeIcon, EllipsisHorizontalIcon, ExclamationTriangleIcon,
  PencilSquareIcon, PlusIcon, TrashIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, ConfirmDialog, DataTable, Dropdown, EmptyState, Field, Input, Modal, PageHeader, SearchInput, Select,
  StatCard, Switch, Tabs, Textarea,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { CommerceGate, Pagination, ProductThumb, apiErr, fieldErr, useMoney } from '@/components/commerce/shared'
import { useCommerceSettings } from '@/components/commerce/OrderFormModal'
import { useT } from '@/lib/i18n-local'
import { CURRENCY_CODES } from '@/lib/commerce/constants'
import messages from '@/locales/dashboard/commerce/products'
import common from '@/locales/dashboard/commerce/common'

interface Product {
  id: string; name: string; sku: string | null; description: string | null; category: string | null; image_url: string | null; product_url: string | null
  price: number; compare_at_price: number | null; currency: string; vat_rate: number | null; track_inventory: boolean; stock_qty: number
  low_stock_threshold: number | null; low_stock: boolean; is_active: boolean; meta_retailer_id: string | null
  external_source: string; waiting_alerts: number; updated_at: string
}
interface Alert { id: string; product_id: string; phone: string; kind: string; status: string; created_at: string; notified_at: string | null }

const FILTERS = ['all', 'active', 'inactive', 'low', 'out'] as const

export default function ProductsPage() {
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const router = useRouter()
  const { can } = usePermissions()
  const canEdit = can('commerce', 'edit')
  const [tab, setTab] = useState('products')
  const [filter, setFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(1)
  const [alertsPage, setAlertsPage] = useState(1)
  const [editing, setEditing] = useState<Product | 'new' | null>(null)
  const [toDelete, setToDelete] = useState<Product | null>(null)
  useEffect(() => { if (typeof router.query.q === 'string') setSearch(router.query.q) }, [router.query.q])
  useEffect(() => { const id = setTimeout(() => { setDebounced(search); setPage(1) }, 300); return () => clearTimeout(id) }, [search])

  const { data, isLoading, isError, refetch } = useQuery<{ products: Product[]; total: number; page: number; limit: number; max_products: number }>(
    ['commerce-products', filter, debounced, page], () => axios.get('/api/commerce/products', { params: { status: filter === 'all' ? '' : filter, q: debounced, page } }).then(r => r.data), { keepPreviousData: true })
  const { data: lowData } = useQuery(['commerce-products', 'count-low'], () => axios.get('/api/commerce/products', { params: { status: 'low', limit: 1 } }).then(r => r.data.total as number))
  const { data: outData } = useQuery(['commerce-products', 'count-out'], () => axios.get('/api/commerce/products', { params: { status: 'out', limit: 1 } }).then(r => r.data.total as number))
  const { data: allData } = useQuery(['commerce-products', 'count-all'], () => axios.get('/api/commerce/products', { params: { limit: 1 } }).then(r => r.data as { total: number; max_products: number }))
  const { data: alertsData, isLoading: alertsLoading, isError: alertsError, refetch: refetchAlerts } = useQuery<{ alerts: Alert[]; products: Product[]; total: number; page: number; limit: number }>(
    ['commerce-alerts', alertsPage], () => axios.get('/api/commerce/alerts', { params: { status: 'waiting', page: alertsPage } }).then(r => r.data), { keepPreviousData: true })
  const { data: sdata } = useCommerceSettings()
  const settings = sdata?.settings

  const [syncDone, setSyncDone] = useState(0)
  const sync = useMutation(async (source: string) => {
    const sum = { created: 0, updated: 0, skipped_count: 0, total: 0 }
    setSyncDone(0)
    for (let page: number | null = 1, failed = 0; page;) {
      try {
        const r: typeof sum & { next: number | null } = (await axios.post('/api/commerce/products/sync', { source, page })).data.result
        for (const k of ['created', 'updated', 'skipped_count', 'total'] as const) sum[k] += r[k]
        setSyncDone(sum.total)
        page = r.next
        failed = 0
      } catch (e) {
        // A part that did not get through is asked for again; what was imported stays.
        const status = axios.isAxiosError(e) ? e.response?.status : 0
        if (page === 1 || (status && status < 500) || ++failed > 2) throw e
      }
    }
    return sum
  }, {
    onSettled: () => { qc.invalidateQueries('commerce-products'); qc.invalidateQueries('commerce-settings') },
    onSuccess: (r) => {
      toast.success(t('synced', { created: fmtNumber(r.created), updated: fmtNumber(r.updated) }))
      if (r.skipped_count) toast(t('sync_skipped', { n: fmtNumber(r.skipped_count) }))
    },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const del = useMutation((id: string) => axios.delete(`/api/commerce/products/${id}`), {
    onSuccess: () => { toast.success(tc('deleted')); setToDelete(null); qc.invalidateQueries('commerce-products') },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const cancelAlert = useMutation((id: string) => axios.delete('/api/commerce/alerts', { params: { id } }), {
    onSuccess: () => { toast.success(t('al_cancelled_toast')); if (alertsData?.alerts.length === 1 && alertsPage > 1) setAlertsPage(alertsPage - 1); qc.invalidateQueries('commerce-alerts'); qc.invalidateQueries('commerce-products') },
    onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })

  const lastSync = settings?.last_sync as Record<string, { at: string }> | undefined
  const productName = (id: string) => alertsData?.products.find(p => p.id === id)?.name || '—'
  const stockCell = (p: Product) => {
    if (!p.track_inventory) return <span className="text-[13px] text-muted">{t('not_tracked')}</span>
    if (p.stock_qty <= 0) return <Badge size="sm" tone="danger">{t('out_of_stock')}</Badge>
    return <span className="inline-flex items-center gap-1.5"><span className="tabular font-medium text-ink">{fmtNumber(p.stock_qty)}</span>{p.low_stock && <Badge size="sm" tone="warning">{t('low_stock')}</Badge>}</span>
  }

  return (
    <DashboardLayout>
      <CommerceGate>
        {() => (
          <div className="flex flex-col gap-6">
            <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
              actions={canEdit ? <>
                <Dropdown label={t('sync')} align="end"
                  trigger={<span className="inline-flex h-11 items-center gap-2 rounded-btn border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-surface-2"><ArrowPathIcon className={sync.isLoading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} aria-hidden="true" />{sync.isLoading && syncDone ? t('syncing', { n: fmtNumber(syncDone) }) : t('sync')}</span>}
                  items={[
                    { label: t('sync_woo'), hint: lastSync?.woocommerce?.at ? t('last_sync', { date: fmtDateTime(lastSync.woocommerce.at) }) : undefined, onClick: () => sync.mutate('woocommerce'), disabled: sync.isLoading },
                    { label: t('sync_wix'), hint: lastSync?.wix?.at ? t('last_sync', { date: fmtDateTime(lastSync.wix.at) }) : undefined, onClick: () => sync.mutate('wix'), disabled: sync.isLoading },
                  ]} />
                <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('new_product')}</Button>
              </> : <Badge>{tc('view_only')}</Badge>} />

            {sync.isLoading && <p role="status" className="rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-body">{t('sync_wait', { n: fmtNumber(syncDone) })}</p>}

            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
              <StatCard loading={!allData} label={t('stat_products')} value={fmtNumber(allData?.total ?? 0)} icon={CubeIcon}
                sub={allData && allData.max_products > 0 ? t('limit_note', { n: fmtNumber(allData.total), max: fmtNumber(allData.max_products) }) : undefined}
                progress={allData && allData.max_products > 0 ? allData.total : undefined} progressMax={allData && allData.max_products > 0 ? allData.max_products : undefined} />
              <StatCard loading={lowData === undefined} label={t('stat_low')} value={fmtNumber(lowData ?? 0)} icon={ExclamationTriangleIcon} />
              <StatCard loading={outData === undefined} label={t('stat_out')} value={fmtNumber(outData ?? 0)} icon={ArchiveBoxXMarkIcon} />
              <StatCard loading={alertsLoading} label={t('stat_waiting')} value={fmtNumber(alertsData?.total ?? 0)} icon={BellAlertIcon} />
            </div>

            <Card padding="none">
              <div className="px-4 pt-3 sm:px-6">
                <Tabs idPrefix="prod" value={tab} onChange={setTab} size="sm"
                  tabs={[{ id: 'products', label: t('tab_products'), icon: CubeIcon }, { id: 'alerts', label: t('tab_alerts'), icon: BellAlertIcon, count: alertsData?.total || undefined }]} />
              </div>
              {tab === 'products' ? (
                <>
                  <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                    <Tabs variant="segmented" size="sm" value={filter} onChange={v => { setFilter(v); setPage(1) }} tabs={FILTERS.map(f => ({ id: f, label: t(`filter_${f}` as 'filter_all') }))} />
                    <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} size="sm" wrapperClassName="w-full sm:w-72" aria-label={t('search_ph')} />
                  </div>
                  {isError ? <LoadError onRetry={() => refetch()} /> : (
                    <DataTable<Product>
                      rows={data?.products} loading={isLoading} rowKey={p => p.id} minWidth={720} caption={t('title')}
                      onRowClick={canEdit ? p => setEditing(p) : undefined}
                      empty={debounced || filter !== 'all'
                        ? <EmptyState size="sm" icon={CubeIcon} title={t('empty_filtered')} description={t('empty_filtered_desc')} />
                        : <EmptyState icon={CubeIcon} title={t('empty_title')} description={t('empty_desc')}
                          action={canEdit ? <div className="flex flex-wrap justify-center gap-2"><Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('new_product')}</Button><Button variant="secondary" icon={ArrowPathIcon} loading={sync.isLoading} onClick={() => sync.mutate('woocommerce')}>{t('sync_woo')}</Button></div> : undefined} />}
                      columns={[
                        {
                          key: 'product', header: t('col_product'),
                          cell: p => (
                            <div className="flex min-w-0 items-center gap-3">
                              <ProductThumb src={p.image_url} alt="" />
                              <div className="min-w-0">
                                <p className="truncate font-medium text-ink" dir="auto">{p.name}</p>
                                <p className="truncate text-xs text-muted">{p.sku ? <bdi dir="ltr">{p.sku}</bdi> : null}{p.sku && p.category ? ' · ' : ''}{p.category}</p>
                              </div>
                            </div>
                          ),
                        },
                        {
                          key: 'price', header: t('col_price'),
                          cell: p => <span className="tabular whitespace-nowrap"><span className="font-semibold text-ink">{money(p.price, p.currency)}</span>{p.compare_at_price && Number(p.compare_at_price) > Number(p.price) ? <s className="ms-1.5 text-xs text-muted">{money(p.compare_at_price, p.currency)}</s> : null}</span>,
                        },
                        { key: 'stock', header: t('col_stock'), cell: stockCell },
                        { key: 'alerts', header: t('col_alerts'), align: 'center', hideBelow: 'md', cell: p => p.waiting_alerts ? <Badge size="sm" tone="violet" icon={UserGroupIcon}>{fmtNumber(p.waiting_alerts)}</Badge> : <span className="text-muted">—</span> },
                        { key: 'source', header: t('col_source'), hideBelow: 'lg', cell: p => <span className="text-[13px] text-muted">{['manual', 'woocommerce', 'wix'].includes(p.external_source) ? t(`src_${p.external_source}` as 'src_manual') : t('src_other', { source: p.external_source })}</span> },
                        { key: 'status', header: t('col_status'), hideBelow: 'sm', cell: p => <Badge size="sm" tone={p.is_active ? 'success' : 'neutral'} dot>{p.is_active ? t('active') : t('hidden')}</Badge> },
                        ...(canEdit ? [{
                          key: 'actions', header: <span className="sr-only">{tc('more')}</span>, align: 'end' as const,
                          cell: (p: Product) => (
                            <div onClick={e => e.stopPropagation()}>
                              <Dropdown label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                                items={[{ label: tc('edit'), icon: PencilSquareIcon, onClick: () => setEditing(p) }, { label: tc('delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setToDelete(p) }]} />
                            </div>
                          ),
                        }] : []),
                      ]}
                    />
                  )}
                  {data && <Pagination page={data.page} total={data.total} limit={data.limit} onChange={setPage} />}
                </>
              ) : alertsError ? <LoadError onRetry={() => refetchAlerts()} /> : (
                <div className="pt-3">
                  <DataTable<Alert>
                    rows={alertsData?.alerts} loading={alertsLoading} rowKey={a => a.id} minWidth={600} caption={t('tab_alerts')}
                    empty={<EmptyState icon={BellAlertIcon} title={t('alerts_empty')} description={t('alerts_empty_desc')} />}
                    columns={[
                      { key: 'customer', header: t('al_customer'), cell: a => <span className="tabular text-ink" dir="ltr">+{a.phone}</span> },
                      { key: 'product', header: t('al_product'), cell: a => <span className="font-medium text-ink">{productName(a.product_id)}</span> },
                      { key: 'kind', header: t('al_kind'), cell: a => <Badge size="sm" tone={a.kind === 'back_in_stock' ? 'brand' : 'violet'}>{a.kind === 'back_in_stock' ? t('al_back') : t('al_price')}</Badge> },
                      { key: 'date', header: t('al_date'), hideBelow: 'sm', cell: a => <span className="text-[13px] text-muted">{fmtDateTime(a.created_at)}</span> },
                      ...(canEdit ? [{ key: 'x', header: <span className="sr-only">{t('al_cancel')}</span>, align: 'end' as const, cell: (a: Alert) => <Button size="xs" variant="ghost" onClick={() => cancelAlert.mutate(a.id)}>{t('al_cancel')}</Button> }] : []),
                    ]}
                  />
                  {alertsData && <Pagination page={alertsData.page} total={alertsData.total} limit={alertsData.limit} onChange={setAlertsPage} />}
                </div>
              )}
            </Card>
          </div>
        )}
      </CommerceGate>
      <ProductModal product={editing} baseCurrency={settings?.base_currency || 'USD'} onClose={() => setEditing(null)} />
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) del.mutate(toDelete.id) }}
        title={t('delete_title')} description={t('delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={del.isLoading} />
    </DashboardLayout>
  )
}

type Form = Record<string, string | boolean>
const toForm = (p: Product | null, base: string): Form => ({
  name: p?.name || '', sku: p?.sku || '', description: p?.description || '', category: p?.category || '', image_url: p?.image_url || '', product_url: p?.product_url || '',
  price: p ? String(p.price) : '', compare_at_price: p?.compare_at_price != null ? String(p.compare_at_price) : '', currency: p?.currency || base,
  vat_rate: p?.vat_rate != null ? String(p.vat_rate) : '', track_inventory: p?.track_inventory ?? false, stock_qty: p ? String(p.stock_qty) : '0',
  low_stock_threshold: p?.low_stock_threshold != null ? String(p.low_stock_threshold) : '', is_active: p?.is_active ?? true, meta_retailer_id: p?.meta_retailer_id || '',
})

function ProductModal({ product, baseCurrency, onClose }: { product: Product | 'new' | null; baseCurrency: string; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const p = product && product !== 'new' ? product : null
  const [f, setF] = useState<Form>(toForm(null, baseCurrency))
  const [err, setErr] = useState<{ field?: string; error?: string }>({})
  useEffect(() => { if (product) { setF(toForm(p, baseCurrency)); setErr({}) } }, [product]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  const save = useMutation(() => {
    const body = {
      ...f, price: f.price === '' ? '' : Number(f.price), compare_at_price: f.compare_at_price === '' ? null : Number(f.compare_at_price),
      vat_rate: f.vat_rate === '' ? null : Number(f.vat_rate), stock_qty: Number(f.stock_qty) || 0,
      low_stock_threshold: f.low_stock_threshold === '' ? null : Number(f.low_stock_threshold),
      sku: f.sku || null, description: f.description || null, category: f.category || null, image_url: f.image_url || null, product_url: f.product_url || null, meta_retailer_id: f.meta_retailer_id || null,
    }
    return p ? axios.put(`/api/commerce/products/${p.id}`, body) : axios.post('/api/commerce/products', body)
  }, {
    onSuccess: () => { toast.success(p ? t('updated') : t('created')); qc.invalidateQueries('commerce-products'); onClose() },
    onError: (e) => { const d = (e as { response?: { data?: { field?: string; error?: string } } }).response?.data; setErr(d || {}); toast.error(apiErr(e, tc('error_generic'))) },
  })
  const fe = (k: string) => (err.field === k ? fieldErr(k, err.error) : undefined)
  const synced = p && p.external_source !== 'manual'
  return (
    <Modal open={!!product} onClose={onClose} size="lg" icon={CubeIcon} title={p ? t('form_edit') : t('form_new')} description={synced ? t('synced_note', { source: p!.external_source }) : t('form_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="product-form" loading={save.isLoading}>{tc('save')}</Button></>}>
      <form id="product-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        <div className="sm:col-span-2"><Field label={t('f_name')} required error={fe('name')}><Input value={String(f.name)} onChange={e => set('name', e.target.value)} maxLength={300} /></Field></div>
        <Field label={t('f_price')} required error={fe('price')}><Input type="number" min={0} step="any" dir="ltr" value={String(f.price)} onChange={e => set('price', e.target.value)} /></Field>
        <Field label={t('f_currency')}><Select value={String(f.currency)} onChange={e => set('currency', e.target.value)} options={CURRENCY_CODES.map(c => ({ value: c, label: c }))} /></Field>
        <Field label={t('f_compare')} hint={t('f_compare_hint')} error={fe('compare_at_price')}><Input type="number" min={0} step="any" dir="ltr" value={String(f.compare_at_price)} onChange={e => set('compare_at_price', e.target.value)} /></Field>
        <Field label={t('f_vat')} hint={t('f_vat_hint')} error={fe('vat_rate')}><Input type="number" min={0} max={100} step="any" value={String(f.vat_rate)} onChange={e => set('vat_rate', e.target.value)} endAdornment="%" /></Field>
        <Field label={t('f_sku')} hint={t('f_sku_hint')}><Input dir="ltr" value={String(f.sku)} onChange={e => set('sku', e.target.value)} maxLength={100} /></Field>
        <Field label={t('f_category')}><Input value={String(f.category)} onChange={e => set('category', e.target.value)} maxLength={120} /></Field>
        <div className="sm:col-span-2"><Field label={t('f_description')}><Textarea rows={3} value={String(f.description)} onChange={e => set('description', e.target.value)} maxLength={4000} /></Field></div>
        <Field label={t('f_image')} hint={t('f_image_hint')}><Input type="url" dir="ltr" value={String(f.image_url)} onChange={e => set('image_url', e.target.value)} placeholder="https://" /></Field>
        <Field label={t('f_url')}><Input type="url" dir="ltr" value={String(f.product_url)} onChange={e => set('product_url', e.target.value)} placeholder="https://" /></Field>
        <div className="rounded-card border border-line-soft bg-surface-2 p-4 sm:col-span-2">
          <Switch checked={!!f.track_inventory} onChange={v => set('track_inventory', v)} label={t('f_track')} description={t('f_track_desc')} />
          {f.track_inventory && (
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label={t('f_stock')} error={fe('stock_qty')}><Input type="number" dir="ltr" step="1" value={String(f.stock_qty)} onChange={e => set('stock_qty', e.target.value)} /></Field>
              <Field label={t('f_low')} hint={t('f_low_hint')} error={fe('low_stock_threshold')}><Input type="number" min={0} dir="ltr" value={String(f.low_stock_threshold)} onChange={e => set('low_stock_threshold', e.target.value)} /></Field>
            </div>
          )}
        </div>
        <div className="sm:col-span-2"><Field label={t('f_retailer')} hint={t('f_retailer_hint')}><Input dir="ltr" value={String(f.meta_retailer_id)} onChange={e => set('meta_retailer_id', e.target.value)} maxLength={100} /></Field></div>
        <div className="sm:col-span-2"><Switch checked={!!f.is_active} onChange={v => set('is_active', v)} label={t('f_active')} description={t('f_active_desc')} /></div>
      </form>
    </Modal>
  )
}
