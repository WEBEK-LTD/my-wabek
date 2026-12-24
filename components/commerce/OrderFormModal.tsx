// New order (dashboard / inbox): customer, items from the catalog or custom,
// discount, delivery (zone fee or manual), notes. Prices and totals come from
// the server (the customer's price list, exchange rate, VAT, zone fee): what is
// shown here is what the order will ask for.
import React, { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { MinusIcon, PlusIcon, ShoppingBagIcon, TrashIcon, MapPinIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Input, Modal, Select, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import { CURRENCY_CODES } from '@/lib/commerce/constants'
import messages from '@/locales/dashboard/commerce/orders'
import common from '@/locales/dashboard/commerce/common'
import { ProductPicker, type PickedProduct } from './ProductPicker'
import { ProductThumb, apiCode, apiErr, moneyStep, useMoney } from './shared'

interface Line { key: string; product_id: string | null; name: string; unit_price: string; quantity: number; currency: string; image_url?: string | null; max?: number | null }
export interface OrderFormInitial { phone?: string; name?: string; contactId?: string | null; instanceId?: string | null }
export interface CommerceSettingsLite { base_currency: string; vat_rate: number; prices_include_vat: boolean; discount_approval_pct: number }
interface Preview {
  currency: string; lines: Record<string, { unit_price: number; line_total: number }>
  subtotal: number; discount_total: number; vat_total: number; delivery_fee: number; total: number
  prices_include_vat: boolean; zone: { name: string } | null; approval_needed: boolean; warnings: string[]
}

export function useCommerceSettings(enabled = true) {
  return useQuery<{ settings: CommerceSettingsLite & Record<string, any> }>('commerce-settings', () => axios.get('/api/commerce/settings').then(r => r.data), { enabled, staleTime: 60_000 })
}

let seq = 0
const newKey = () => `l${++seq}`

export function OrderFormModal({ open, onClose, initial, onCreated }: { open: boolean; onClose: () => void; initial?: OrderFormInitial; onCreated?: (order: { id: string; number: number }) => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const qc = useQueryClient()
  const { data: sdata } = useCommerceSettings(open)
  const s = sdata?.settings
  const [phone, setPhone] = useState('')
  const [name, setName] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [currency, setCurrency] = useState('')
  const [discount, setDiscount] = useState('')
  const [city, setCity] = useState('')
  const [address, setAddress] = useState('')
  const [fee, setFee] = useState('')
  const [notes, setNotes] = useState('')
  const [sendSummary, setSendSummary] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setPhone(initial?.phone || ''); setName(initial?.name || ''); setLines([]); setCurrency(''); setDiscount('')
    setCity(''); setAddress(''); setFee(''); setNotes(''); setSendSummary(true); setErrors({})
  }, [open, initial?.phone, initial?.name])

  const cur = currency || lines[0]?.currency || s?.base_currency || 'USD'
  const pricing = {
    contact_id: initial?.contactId || null, currency: cur, discount_pct: Number(discount) || 0,
    address: city || address ? { city: city || null, text: address || null } : null,
    delivery_fee: fee === '' ? null : Number(fee),
  }
  const digits = phone.replace(/\D/g, '')

  // The server's totals for what is typed (debounced). An unfinished custom item counts with what it has so far.
  const wanted = lines.length ? JSON.stringify({
    ...pricing, customer_phone: digits.length >= 7 ? digits : '',
    items: lines.map(l => ({ key: l.key, quantity: l.quantity, ...(l.product_id ? { product_id: l.product_id } : { name: l.name.trim() || '-', unit_price: Number(l.unit_price) || 0 }) })),
  }) : ''
  const [asked, setAsked] = useState('')
  useEffect(() => { const id = setTimeout(() => setAsked(wanted), 400); return () => clearTimeout(id) }, [wanted])
  const previewQ = useQuery<Preview>(['commerce-order-preview', asked], async () => {
    const b = JSON.parse(asked) as { items: { key: string }[] }
    const { data } = await axios.post('/api/commerce/orders/preview', b)
    return { ...data, lines: Object.fromEntries(b.items.map((it, i) => [it.key, data.items[i]])) }
  }, { enabled: open && !!wanted && !!asked, keepPreviousData: true, cacheTime: 0, retry: false, refetchOnWindowFocus: false })
  const preview = wanted ? previewQ.data : undefined
  const ready = asked === wanted && previewQ.isSuccess && !previewQ.isPreviousData && !previewQ.isFetching

  const addProduct = (p: PickedProduct) => setLines(ls => {
    const existing = ls.find(l => l.product_id === p.id)
    if (existing) return ls.map(l => (l === existing ? { ...l, quantity: Math.min(l.max ?? 1e6, l.quantity + 1) } : l))
    return [...ls, { key: newKey(), product_id: p.id, name: p.name, unit_price: String(p.price), quantity: 1, currency: p.currency, image_url: p.image_url, max: p.track_inventory ? p.stock_qty : null }]
  })
  const addCustom = () => setLines(ls => [...ls, { key: newKey(), product_id: null, name: '', unit_price: '', quantity: 1, currency: cur }])
  const patch = (key: string, v: Partial<Line>) => setLines(ls => ls.map(l => (l.key === key ? { ...l, ...v } : l)))

  const create = useMutation(() => axios.post('/api/commerce/orders', {
    ...pricing, customer_phone: phone, customer_name: name || null, instance_id: initial?.instanceId || null, notes: notes || null, expected_total: preview?.total,
    items: lines.map(l => (l.product_id ? { product_id: l.product_id, quantity: l.quantity } : { name: l.name, unit_price: Number(l.unit_price) || 0, quantity: l.quantity })),
  }).then(r => r.data), {
    onSuccess: async (d) => {
      const warn = (d.warnings || []) as string[]
      const onHold = d.order.approval_status === 'pending'
      toast.success(t(onHold ? 'created_on_hold' : 'created', { number: d.order.number }), onHold ? { duration: 8000 } : undefined)
      if (warn.includes('outside_delivery_zones')) toast(t('warn_outside_zones'))
      if (warn.includes('delivery_rate_missing')) toast(t('warn_fee_rate'), { duration: 8000 })
      if (warn.includes('below_minimum_order')) toast(t('warn_below_min'))
      if (warn.includes('fx_rate_missing')) toast(t('warn_fx'))
      if (sendSummary && !onHold) {
        await axios.post(`/api/commerce/orders/${d.order.id}/send`).catch(e => toast.error(apiErr(e, tc('error_generic'))))
      }
      qc.invalidateQueries('commerce-orders'); qc.invalidateQueries('commerce-access'); qc.invalidateQueries('commerce-customer')
      onCreated?.(d.order)
      onClose()
    },
    onError: (e) => {
      if (apiCode(e) !== 'total_changed') { toast.error(apiErr(e, tc('error_generic'))); return }
      const d = (e as { response: { data: { total: number; currency: string } } }).response.data
      toast.error(t('f_total_changed', { total: money(d.total, d.currency) }))
      previewQ.refetch()
    },
  })

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (digits.length < 7) errs.phone = t('f_phone_hint')
    if (!lines.length) errs.items = t('f_no_items')
    if (lines.some(l => !l.product_id && (!l.name.trim() || !(Number(l.unit_price) >= 0) || l.unit_price === ''))) errs.items = t('f_item_name')
    setErrors(errs)
    if (!Object.keys(errs).length && ready) create.mutate()
  }

  const approvalPct = s?.discount_approval_pct || 0

  return (
    <Modal open={open} onClose={onClose} size="xl" icon={ShoppingBagIcon} title={t('new_order')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button>
        <Button type="submit" form="commerce-order-form" loading={create.isLoading} disabled={!!wanted && !ready} icon={ShoppingBagIcon}>{t('f_create')}</Button>
      </>}>
      <form id="commerce-order-form" onSubmit={submit} className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <div className="flex min-w-0 flex-col gap-5">
          <section className="grid gap-3 sm:grid-cols-2">
            <Field label={t('f_phone')} required error={errors.phone}>
              <Input dir="ltr" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="201001234567" disabled={!!initial?.phone} />
            </Field>
            <Field label={t('f_name')}>
              <Input value={name} onChange={e => setName(e.target.value)} maxLength={200} />
            </Field>
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">{t('f_items')}</h3>
              <Button size="xs" variant="ghost" icon={PlusIcon} onClick={addCustom}>{t('f_custom_item')}</Button>
            </div>
            <ProductPicker onPick={addProduct} placeholder={t('f_add_product')} />
            {errors.items && <p className="text-xs text-danger" role="alert">{errors.items}</p>}
            {lines.length === 0 ? (
              <p className="rounded-card border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{t('f_no_items')}</p>
            ) : (
              <ul className="divide-y divide-line-soft rounded-card border border-line">
                {lines.map(l => {
                  const priced = preview?.lines[l.key]
                  const listed = money(l.unit_price, l.currency)
                  const unit = priced ? money(priced.unit_price, preview!.currency) : listed
                  return (
                    <li key={l.key} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                      <ProductThumb src={l.image_url} alt="" className="h-10 w-10" />
                      <div className="min-w-[140px] flex-1">
                        {l.product_id ? <p className="truncate text-sm font-medium text-ink" dir="auto">{l.name}</p> : (
                          <Input size="sm" value={l.name} onChange={e => patch(l.key, { name: e.target.value })} placeholder={t('f_item_name')} aria-label={t('f_item_name')} />
                        )}
                        {l.product_id && <p className="tabular text-xs text-muted">{unit}{unit !== listed && ` · ${t('f_catalog_price', { price: listed })}`}</p>}
                      </div>
                      {!l.product_id && (
                        <Input size="sm" type="number" min={0} step={moneyStep(cur)} dir="ltr" value={l.unit_price} onChange={e => patch(l.key, { unit_price: e.target.value })} wrapperClassName="w-28" aria-label={t('f_price')} placeholder={t('f_price')} />
                      )}
                      <div className="inline-flex items-center rounded-full border border-line bg-surface-2">
                        <Button size="icon-sm" variant="ghost" icon={MinusIcon} aria-label="−" disabled={l.quantity <= 1} onClick={() => patch(l.key, { quantity: Math.max(1, l.quantity - 1) })} />
                        <span className="tabular w-8 text-center text-sm font-semibold text-ink" aria-label={t('f_qty')}>{fmtNumber(l.quantity)}</span>
                        <Button size="icon-sm" variant="ghost" icon={PlusIcon} aria-label="+" disabled={l.max !== null && l.max !== undefined && l.quantity >= l.max} onClick={() => patch(l.key, { quantity: l.quantity + 1 })} />
                      </div>
                      <span className="tabular w-24 text-end text-sm font-semibold text-ink">{priced ? money(priced.line_total, preview!.currency) : '…'}</span>
                      <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={tc('remove')} onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} />
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <Field label={t('f_currency')}>
              <Select value={cur} onChange={e => setCurrency(e.target.value)} options={CURRENCY_CODES.map(c => ({ value: c, label: c }))} />
            </Field>
            <Field label={t('f_discount')} hint={approvalPct > 0 ? t('f_discount_hint_approval', { pct: fmtNumber(approvalPct) }) : undefined}>
              <Input type="number" min={0} max={100} step="any" value={discount} onChange={e => setDiscount(e.target.value)} endAdornment="%" />
            </Field>
          </section>

          <section className="flex flex-col gap-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><MapPinIcon className="h-4 w-4 text-brand-ink" aria-hidden="true" />{t('f_delivery')}</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('f_city')}><Input value={city} onChange={e => setCity(e.target.value)} maxLength={120} /></Field>
              <Field label={t('f_fee')} hint={fee === '' ? (preview?.warnings.includes('delivery_rate_missing') ? t('warn_fee_rate') : preview?.zone ? `${t('f_fee_auto')}: ${preview.zone.name}` : preview?.warnings.includes('outside_delivery_zones') ? t('warn_outside_zones') : t('f_fee_auto')) : undefined}>
                <Input type="number" min={0} step={moneyStep(cur)} dir="ltr" value={fee} onChange={e => setFee(e.target.value)} placeholder={preview?.warnings.includes('delivery_rate_missing') ? '' : preview?.zone ? String(preview.delivery_fee) : '0'} />
              </Field>
            </div>
            <Field label={t('f_address')}><Textarea rows={2} value={address} onChange={e => setAddress(e.target.value)} maxLength={500} /></Field>
          </section>

          <Field label={t('f_notes')}><Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder={t('f_notes_ph')} maxLength={2000} /></Field>
        </div>

        <aside className="flex flex-col gap-3 lg:sticky lg:top-0 lg:self-start">
          <div className="rounded-card border border-line bg-surface-2 p-4">
            <h3 className="mb-3 text-sm font-semibold text-ink">{t('f_summary')}</h3>
            {wanted && previewQ.isError ? (
              <LoadError size="sm" title={t('f_preview_failed')} description={apiErr(previewQ.error, tc('error_generic'))} onRetry={() => previewQ.refetch()} />
            ) : (
              <div className={cn('transition-opacity', wanted && !ready && 'opacity-50')} aria-busy={!!wanted && !ready}>
                <TotalsList currency={preview?.currency || cur} includeVat={preview?.prices_include_vat !== false}
                  totals={{ subtotal: preview?.subtotal || 0, discountTotal: preview?.discount_total || 0, vatTotal: preview?.vat_total || 0, deliveryFee: preview?.delivery_fee || 0, total: preview?.total || 0 }} />
              </div>
            )}
          </div>
          {preview?.approval_needed
            ? <p className="rounded-xl bg-warning-bg px-3 py-2 text-xs leading-relaxed text-warning" role="status">{t('f_needs_approval')}</p>
            : <Checkbox label={t('f_send_summary')} checked={sendSummary} onChange={e => setSendSummary(e.target.checked)} />}
        </aside>
      </form>
    </Modal>
  )
}

export function TotalsList({ totals, currency, includeVat, paid }: { totals: { subtotal: number; discountTotal: number; vatTotal: number; deliveryFee: number; total: number }; currency: string; includeVat: boolean; paid?: number }) {
  const { t } = useT(messages)
  const money = useMoney()
  const row = (label: string, value: string, strong = false, tone?: string) => (
    <div className={cn('flex items-center justify-between gap-3 py-1 text-sm', strong ? 'font-semibold text-ink' : 'text-body', tone)}>
      <span>{label}</span><span className="tabular">{value}</span>
    </div>
  )
  return (
    <div>
      {row(t('subtotal'), money(totals.subtotal, currency))}
      {totals.discountTotal > 0 && row(t('discount'), `−${money(totals.discountTotal, currency)}`, false, 'text-success')}
      {totals.deliveryFee > 0 && row(t('delivery'), money(totals.deliveryFee, currency))}
      {totals.vatTotal > 0 && row(includeVat ? t('vat_incl') : t('vat'), money(totals.vatTotal, currency))}
      <div className="my-2 border-t border-line" />
      {row(t('total'), money(totals.total, currency), true)}
      {paid !== undefined && paid > 0 && <>
        {row(t('paid'), money(paid, currency), false, 'text-success')}
        {row(t('due'), money(Math.max(0, totals.total - paid), currency), true)}
      </>}
    </div>
  )
}
