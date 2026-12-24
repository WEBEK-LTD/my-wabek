import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { PlusIcon, TagIcon, TrashIcon, UserPlusIcon, UsersIcon, XMarkIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { CommerceGate, ProductThumb, apiErr, useMoney } from '@/components/commerce/shared'
import { ProductPicker, type PickedProduct } from '@/components/commerce/ProductPicker'
import { useT } from '@/lib/i18n-local'
import { cn } from '@/components/ui/utils'
import messages from '@/locales/dashboard/commerce/misc'
import common from '@/locales/dashboard/commerce/common'
import { phoneText } from '@/lib/channels/phone-display'

interface PriceList { id: string; name: string; customer_type: string; discount_pct: number; min_quantity: number; is_active: boolean; customers: number; items: number }
interface Detail { price_list: PriceList; items: { product_id: string; price: number; product: PickedProduct | null }[]; customers: { id: string; name: string | null; phone: string }[] }
type FixedRow = PickedProduct & { fixed: string }
const TYPE_TONE: Record<string, 'brand' | 'violet' | 'neutral'> = { wholesale: 'brand', vip: 'violet', retail: 'neutral' }

export default function PriceListsPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('commerce', 'edit')
  const [editing, setEditing] = useState<PriceList | 'new' | null>(null)
  const [toDelete, setToDelete] = useState<PriceList | null>(null)
  const { data, isLoading, isError, refetch } = useQuery<{ price_lists: PriceList[] }>('commerce-price-lists', () => axios.get('/api/commerce/price-lists').then(r => r.data))
  const del = useMutation((id: string) => axios.delete(`/api/commerce/price-lists/${id}`), {
    onSuccess: () => { toast.success(tc('deleted')); setToDelete(null); qc.invalidateQueries('commerce-price-lists') }, onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const typeLabel = (x: string) => (['retail', 'wholesale', 'vip'].includes(x) ? t(`type_${x}` as 'type_vip') : x)
  return (
    <DashboardLayout>
      <CommerceGate need="price_lists">
        {() => (
          <div className="flex flex-col gap-6">
            <PageHeader eyebrow={tc('eyebrow')} title={t('pl_title')} description={t('pl_desc')} actions={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('pl_new')}</Button> : undefined} />
            {isLoading ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-40" />)}</div>
              : isError ? <Card><LoadError onRetry={() => refetch()} /></Card>
              : !data?.price_lists.length ? <EmptyState variant="card" icon={TagIcon} title={t('pl_empty')} description={t('pl_empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('pl_new')}</Button> : undefined} />
              : (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {data.price_lists.map(l => (
                    <Card key={l.id} interactive={canEdit} className={cn(canEdit && 'cursor-pointer', !l.is_active && 'opacity-60')} onClick={() => canEdit && setEditing(l)}>
                      <div className="flex items-start justify-between gap-3">
                        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-chip text-brand-ink"><TagIcon className="h-5 w-5" aria-hidden="true" /></span>
                        <Badge tone={TYPE_TONE[l.customer_type] || 'neutral'}>{typeLabel(l.customer_type)}</Badge>
                      </div>
                      <h3 className="mt-4 text-lg font-bold text-ink">{l.name}</h3>
                      <p className="tabular mt-1 text-3xl font-bold text-ink">{Number(l.discount_pct) > 0 ? `−${fmtNumber(Number(l.discount_pct))}%` : '0%'}</p>
                      <div className="mt-4 flex flex-wrap gap-1.5">
                        <Badge size="sm" icon={UsersIcon}>{t('pl_customers', { n: fmtNumber(l.customers) })}</Badge>
                        {l.items > 0 && <Badge size="sm">{t('pl_fixed', { n: fmtNumber(l.items) })}</Badge>}
                        {l.min_quantity > 1 && <Badge size="sm">{t('pl_min_qty', { n: fmtNumber(l.min_quantity) })}</Badge>}
                      </div>
                    </Card>
                  ))}
                </div>
              )}
          </div>
        )}
      </CommerceGate>
      <ListModal list={editing} onClose={() => setEditing(null)} onDelete={l => { setEditing(null); setToDelete(l) }} />
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) del.mutate(toDelete.id) }}
        title={t('pl_delete_title')} description={t('pl_delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={del.isLoading} />
    </DashboardLayout>
  )
}

function ListModal({ list, onClose, onDelete }: { list: PriceList | 'new' | null; onClose: () => void; onDelete: (l: PriceList) => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const l = list && list !== 'new' ? list : null
  const [f, setF] = useState({ name: '', customer_type: 'wholesale', discount_pct: '10', min_quantity: '1', is_active: true })
  // `saved` holds the prices as they were opened: only what the user changed or removed is sent. null = not loaded.
  const [prices, setPrices] = useState<{ rows: FixedRow[]; saved: Map<string, number> } | null>(null)
  const [phone, setPhone] = useState('')
  const { data: detail, isFetching, isError, refetch } = useQuery<Detail>(['commerce-price-list', l?.id], () => axios.get(`/api/commerce/price-lists/${l!.id}`).then(r => r.data), { enabled: !!l })
  useEffect(() => {
    if (!list) return
    setF(l ? { name: l.name, customer_type: l.customer_type, discount_pct: String(l.discount_pct), min_quantity: String(l.min_quantity), is_active: l.is_active } : { name: '', customer_type: 'wholesale', discount_pct: '10', min_quantity: '1', is_active: true })
    setPrices(l ? null : { rows: [], saved: new Map() }); setPhone('')
  }, [list]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!detail || isFetching) return
    const rows = detail.items.flatMap(i => (i.product ? [{ ...i.product, fixed: String(i.price) }] : []))
    setPrices(p => p || { rows, saved: new Map(rows.map(x => [x.id, Number(x.fixed)])) })
  }, [detail, isFetching, list])
  const rows = prices?.rows || []
  const setRows = (fn: (rows: FixedRow[]) => FixedRow[]) => setPrices(p => p && { ...p, rows: fn(p.rows) })
  const noPrice = (x: FixedRow) => x.fixed.trim() === '' || !(Number(x.fixed) >= 0)
  const save = useMutation(() => {
    const body = {
      ...f, discount_pct: Number(f.discount_pct) || 0, min_quantity: Number(f.min_quantity) || 1,
      ...(prices && {
        items: rows.filter(x => prices.saved.get(x.id) !== Number(x.fixed)).map(x => ({ product_id: x.id, price: Number(x.fixed) })),
        removed_items: [...prices.saved.keys()].filter(id => !rows.some(x => x.id === id)),
      }),
    }
    return l ? axios.put(`/api/commerce/price-lists/${l.id}`, body) : axios.post('/api/commerce/price-lists', body)
  }, { onSuccess: () => { toast.success(t('pl_saved')); qc.invalidateQueries('commerce-price-lists'); onClose() }, onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) } })
  const assign = useMutation(({ action, ids }: { action: 'assign' | 'unassign'; ids?: string[] }) =>
    axios.post(`/api/commerce/price-lists/${l!.id}`, ids ? { action, contact_ids: ids } : { action, phones: [phone] }).then(r => r.data), {
    onSuccess: (d) => { qc.setQueryData(['commerce-price-list', l?.id], d); qc.invalidateQueries('commerce-price-lists'); setPhone('') },
    onError: (e) => { toast.error((e as { response?: { data?: { code?: string } } }).response?.data?.code === 'contact_not_found' ? t('pl_contact_not_found') : apiErr(e, tc('error_generic'))) },
  })
  return (
    <Modal open={!!list} onClose={onClose} size="lg" icon={TagIcon} title={l ? t('pl_form_edit') : t('pl_form_new')}
      footer={<>{l && <Button variant="danger-soft" className="me-auto" onClick={() => onDelete(l)}>{tc('delete')}</Button>}<Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} onClick={() => { if (rows.some(noPrice)) toast.error(t('pl_price_required')); else save.mutate() }}>{tc('save')}</Button></>}>
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_name')} required><Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} maxLength={120} /></Field>
          <Field label={t('f_type')}><Select value={['retail', 'wholesale', 'vip'].includes(f.customer_type) ? f.customer_type : 'retail'} onChange={e => setF({ ...f, customer_type: e.target.value })} options={['wholesale', 'retail', 'vip'].map(x => ({ value: x, label: t(`type_${x}` as 'type_vip') }))} /></Field>
          <Field label={t('f_discount')}><Input type="number" min={0} max={100} step="0.5" value={f.discount_pct} onChange={e => setF({ ...f, discount_pct: e.target.value })} endAdornment="%" /></Field>
          <Field label={t('f_min_qty')}><Input type="number" min={1} value={f.min_quantity} onChange={e => setF({ ...f, min_quantity: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Switch checked={f.is_active} onChange={v => setF({ ...f, is_active: v })} label={t('f_active')} /></div>
        </div>
        {!prices ? (isError ? <LoadError size="sm" onRetry={() => refetch()} /> : <Skeleton lines={4} />) : (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-ink">{t('pl_fixed_title')}</h3>
            <p className="text-xs text-muted">{t('pl_fixed_desc')}</p>
            <ProductPicker onPick={p => setRows(xs => xs.some(x => x.id === p.id) ? xs : [...xs, { ...p, fixed: String(p.price) }])} exclude={rows.map(x => x.id)} placeholder={t('pl_add_product')} />
            {rows.length > 0 && (
              <ul className="max-h-96 divide-y divide-line-soft overflow-y-auto rounded-card border border-line">
                {rows.map(x => (
                  <li key={x.id} className="flex items-center gap-3 px-3 py-2">
                    <ProductThumb src={x.image_url} alt="" className="h-9 w-9" />
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink" dir="auto">{x.name}</p><p className="tabular text-xs text-muted">{t('pl_catalog_price', { price: money(x.price, x.currency) })}</p></div>
                    <Input size="sm" type="number" min={0} step="0.01" wrapperClassName="w-32" value={x.fixed} invalid={noPrice(x)} onChange={e => setRows(xs => xs.map(y => y.id === x.id ? { ...y, fixed: e.target.value } : y))} endAdornment={x.currency} aria-label={x.name} />
                    <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={tc('remove')} onClick={() => setRows(xs => xs.filter(y => y.id !== x.id))} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {prices && detail && (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-ink">{t('pl_customers_title')}</h3>
            <p className="text-xs text-muted">{t('pl_customers_desc')}</p>
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (phone.replace(/\D/g, '').length >= 7) assign.mutate({ action: 'assign' }) }}>
              <Input dir="ltr" inputMode="tel" placeholder="201001234567" value={phone} onChange={e => setPhone(e.target.value)} wrapperClassName="flex-1" aria-label={t('pl_add_customer')} />
              <Button type="submit" variant="secondary" icon={UserPlusIcon} loading={assign.isLoading}>{t('pl_add')}</Button>
            </form>
            {detail.customers.length === 0 ? <p className="text-sm text-muted">{t('pl_no_customers')}</p> : (
              <ul className="flex flex-wrap gap-2">
                {detail.customers.map(c => (
                  <li key={c.id} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 py-1 pe-1 ps-3 text-sm">
                    <span className="text-ink">{c.name || <span dir="ltr">{phoneText(c.phone) || '—'}</span>}</span>
                    <button type="button" className="rounded-full p-1 text-muted hover:bg-surface-3 hover:text-ink" aria-label={tc('remove')} onClick={() => assign.mutate({ action: 'unassign', ids: [c.id] })}><XMarkIcon className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
            <span className="sr-only">{fmtNumber(detail.customers.length)}</span>
          </section>
        )}
      </div>
    </Modal>
  )
}
