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
import messages from '@/locales/dashboard/commerce/misc'
import common from '@/locales/dashboard/commerce/common'
import { phoneText } from '@/lib/channels/phone-display'

interface PriceList { id: string; name: string; customer_type: string; discount_pct: number; min_quantity: number; is_active: boolean; customers: number; items: number }
interface Detail { price_list: PriceList; items: { product_id: string; price: number }[]; customers: { id: string; name: string | null; phone: string }[] }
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
                    <Card key={l.id} interactive={canEdit} className={l.is_active ? 'cursor-pointer' : 'cursor-pointer opacity-60'} onClick={() => canEdit && setEditing(l)}>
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
  const [fixed, setFixed] = useState<(PickedProduct & { fixed: string })[]>([])
  const [phone, setPhone] = useState('')
  const { data: detail, isLoading } = useQuery<Detail>(['commerce-price-list', l?.id], () => axios.get(`/api/commerce/price-lists/${l!.id}`).then(r => r.data), { enabled: !!l })
  const { data: prodData } = useQuery(['commerce-pl-products', l?.id, detail?.items.length], () => axios.get('/api/commerce/products', { params: { ids: (detail?.items || []).map(i => i.product_id).join(','), limit: 100 } }).then(r => r.data.products as PickedProduct[]), { enabled: !!detail && detail.items.length > 0 })
  useEffect(() => {
    if (!list) return
    setF(l ? { name: l.name, customer_type: l.customer_type, discount_pct: String(l.discount_pct), min_quantity: String(l.min_quantity), is_active: l.is_active } : { name: '', customer_type: 'wholesale', discount_pct: '10', min_quantity: '1', is_active: true })
    setFixed([]); setPhone('')
  }, [list]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (detail && prodData) setFixed(detail.items.map(i => ({ ...(prodData.find(p => p.id === i.product_id) as PickedProduct), fixed: String(i.price) })).filter(x => x.id))
  }, [detail, prodData])
  const save = useMutation(async () => {
    const body = { ...f, discount_pct: Number(f.discount_pct) || 0, min_quantity: Number(f.min_quantity) || 1, items: fixed.map(x => ({ product_id: x.id, price: Number(x.fixed) })) }
    if (l) return axios.put(`/api/commerce/price-lists/${l.id}`, body)
    const r = await axios.post('/api/commerce/price-lists', body)
    if (fixed.length) await axios.put(`/api/commerce/price-lists/${r.data.price_list.id}`, { items: body.items })
    return r
  }, { onSuccess: () => { toast.success(t('pl_saved')); qc.invalidateQueries('commerce-price-lists'); onClose() }, onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) } })
  const assign = useMutation(({ action, ids }: { action: 'assign' | 'unassign'; ids?: string[] }) =>
    axios.post(`/api/commerce/price-lists/${l!.id}`, ids ? { action, contact_ids: ids } : { action, phones: [phone] }).then(r => r.data), {
    onSuccess: (d) => { qc.setQueryData(['commerce-price-list', l?.id], d); qc.invalidateQueries('commerce-price-lists'); setPhone('') },
    onError: (e) => { toast.error((e as { response?: { data?: { code?: string } } }).response?.data?.code === 'contact_not_found' ? t('pl_contact_not_found') : apiErr(e, tc('error_generic'))) },
  })
  return (
    <Modal open={!!list} onClose={onClose} size="lg" icon={TagIcon} title={l ? t('pl_form_edit') : t('pl_form_new')}
      footer={<>{l && <Button variant="danger-soft" className="me-auto" onClick={() => onDelete(l)}>{tc('delete')}</Button>}<Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} onClick={() => save.mutate()}>{tc('save')}</Button></>}>
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_name')} required><Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} maxLength={120} /></Field>
          <Field label={t('f_type')}><Select value={['retail', 'wholesale', 'vip'].includes(f.customer_type) ? f.customer_type : 'retail'} onChange={e => setF({ ...f, customer_type: e.target.value })} options={['wholesale', 'retail', 'vip'].map(x => ({ value: x, label: t(`type_${x}` as 'type_vip') }))} /></Field>
          <Field label={t('f_discount')}><Input type="number" min={0} max={100} step="0.5" value={f.discount_pct} onChange={e => setF({ ...f, discount_pct: e.target.value })} endAdornment="%" /></Field>
          <Field label={t('f_min_qty')}><Input type="number" min={1} value={f.min_quantity} onChange={e => setF({ ...f, min_quantity: e.target.value })} /></Field>
          <div className="sm:col-span-2"><Switch checked={f.is_active} onChange={v => setF({ ...f, is_active: v })} label={t('f_active')} /></div>
        </div>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-ink">{t('pl_fixed_title')}</h3>
          <p className="text-xs text-muted">{t('pl_fixed_desc')}</p>
          <ProductPicker onPick={p => setFixed(xs => xs.some(x => x.id === p.id) ? xs : [...xs, { ...p, fixed: String(p.price) }])} exclude={fixed.map(x => x.id)} placeholder={t('pl_add_product')} />
          {l && isLoading ? <Skeleton lines={2} /> : fixed.length > 0 && (
            <ul className="divide-y divide-line-soft rounded-card border border-line">
              {fixed.map(x => (
                <li key={x.id} className="flex items-center gap-3 px-3 py-2">
                  <ProductThumb src={x.image_url} alt="" className="h-9 w-9" />
                  <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-ink">{x.name}</p><p className="tabular text-xs text-muted">{t('pl_catalog_price', { price: money(x.price, x.currency) })}</p></div>
                  <Input size="sm" type="number" min={0} step="0.01" wrapperClassName="w-32" value={x.fixed} onChange={e => setFixed(xs => xs.map(y => y.id === x.id ? { ...y, fixed: e.target.value } : y))} endAdornment={x.currency} aria-label={x.name} />
                  <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={tc('remove')} onClick={() => setFixed(xs => xs.filter(y => y.id !== x.id))} />
                </li>
              ))}
            </ul>
          )}
        </section>
        {l && (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-ink">{t('pl_customers_title')}</h3>
            <p className="text-xs text-muted">{t('pl_customers_desc')}</p>
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (phone.replace(/\D/g, '').length >= 7) assign.mutate({ action: 'assign' }) }}>
              <Input dir="ltr" inputMode="tel" placeholder="201001234567" value={phone} onChange={e => setPhone(e.target.value)} wrapperClassName="flex-1" aria-label={t('pl_add_customer')} />
              <Button type="submit" variant="secondary" icon={UserPlusIcon} loading={assign.isLoading}>{t('pl_add')}</Button>
            </form>
            {(detail?.customers || []).length === 0 ? <p className="text-sm text-muted">{t('pl_no_customers')}</p> : (
              <ul className="flex flex-wrap gap-2">
                {detail!.customers.map(c => (
                  <li key={c.id} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 py-1 pe-1 ps-3 text-sm">
                    <span className="text-ink">{c.name || <span dir="ltr">{phoneText(c.phone) || '—'}</span>}</span>
                    <button type="button" className="rounded-full p-1 text-muted hover:bg-surface-3 hover:text-ink" aria-label={tc('remove')} onClick={() => assign.mutate({ action: 'unassign', ids: [c.id] })}><XMarkIcon className="h-3.5 w-3.5" /></button>
                  </li>
                ))}
              </ul>
            )}
            <span className="sr-only">{fmtNumber((detail?.customers || []).length)}</span>
          </section>
        )}
      </div>
    </Modal>
  )
}
