// Commerce section of the inbox customer panel: the customer's recent orders,
// price list, recurring order and alerts, plus "New order" and "Send products".
// Hidden for accounts without commerce and for members without the section.
import React, { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { PaperAirplaneIcon, PlusIcon, ShoppingBagIcon, TagIcon, ArrowPathRoundedSquareIcon, BellAlertIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Modal, Skeleton } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { canUseWhatsApp } from '@/lib/channels/phone-display'
import { userCan } from '@/lib/team-permissions'
import { usePermissions } from '@/components/layout/usePermissions'
import messages from '@/locales/dashboard/commerce/misc'
import productsMsg from '@/locales/dashboard/commerce/products'
import common from '@/locales/dashboard/commerce/common'
import { OrderFormModal } from './OrderFormModal'
import { ProductPicker, type PickedProduct } from './ProductPicker'
import { OrderStatusBadge, ProductThumb, apiCode, apiErr, useMoney } from './shared'

interface CustomerData {
  enabled: boolean
  orders?: { id: string; number: number; status: string; total: number; currency: string; created_at: string }[]
  subscriptions?: { id: string; status: string; next_run_on: string }[]
  alerts?: { id: string }[]
  price_list?: { name: string } | null
}

export function InboxCommercePanel({ contactId, phone, name, instanceId, sendFrom, onSent, readOnly }: {
  contactId?: string | null; phone?: string | null; name?: string | null; instanceId?: string | null; readOnly?: boolean
  /** Number the products go out from; null: this conversation has none that can send. */
  sendFrom?: string | null
  /** Where the products were filed (POST /api/commerce/send-product). */
  onSent?: (r: { conversation_id?: string | null }) => void
}) {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const money = useMoney()
  const { me } = usePermissions()
  const allowed = userCan(me, 'commerce', 'view')
  const canEdit = !readOnly && userCan(me, 'commerce', 'edit')
  const [newOpen, setNewOpen] = useState(false)
  const [sendOpen, setSendOpen] = useState(false)
  const digits = canUseWhatsApp(phone) ? String(phone).replace(/\D/g, '') : ''
  const { data, isLoading } = useQuery<CustomerData>(['commerce-customer', contactId, digits], () =>
    axios.get('/api/commerce/customer', { params: contactId ? { contact_id: contactId } : { phone: digits } }).then(r => r.data), { enabled: allowed && (!!contactId || digits.length >= 7), retry: false, staleTime: 30_000 })
  if (!allowed || (!isLoading && !data?.enabled)) return null

  const sub = data?.subscriptions?.find(s => s.status === 'active')
  return (
    <section className="flex flex-col gap-3 border-b border-line-soft px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">{t('ip_title')}</h3>
        {(data?.orders?.length || 0) > 0 && <Link href={`/dashboard/commerce/orders?${contactId ? `contact_id=${contactId}` : `q=${digits}`}`} className="text-xs text-link hover:text-link-hover">{t('ip_all')}</Link>}
      </div>
      {isLoading ? <Skeleton lines={2} /> : (
        <>
          {canEdit && (
            <div className="grid grid-cols-2 gap-2">
              <Button size="sm" icon={PlusIcon} onClick={() => setNewOpen(true)}>{t('ip_new')}</Button>
              <Button size="sm" variant="secondary" icon={PaperAirplaneIcon} disabled={sendFrom === null || (!isLoading && !digits)} onClick={() => setSendOpen(true)}>{t('ip_send_products')}</Button>
              {!digits && <p className="col-span-2 text-xs text-muted">{t('ip_no_whatsapp')}</p>}
            </div>
          )}
          {(data?.orders || []).length === 0 ? <p className="text-sm text-muted">{t('ip_none')}</p> : (
            <ul className="flex flex-col gap-1.5">
              {data!.orders!.map(o => (
                <li key={o.id}>
                  <Link href={`/dashboard/commerce/orders/${o.id}`} className="flex items-center gap-2 rounded-xl border border-line-soft px-3 py-2 transition hover:bg-surface-2">
                    <ShoppingBagIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                    <span className="min-w-0 flex-1"><span className="tabular block text-sm font-semibold text-ink">#{o.number}</span><span className="block text-[11px] text-muted">{fmtDate(o.created_at)}</span></span>
                    <span className="flex flex-col items-end gap-1"><span className="tabular text-sm font-medium text-ink">{money(o.total, o.currency)}</span><OrderStatusBadge status={o.status} size="sm" /></span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-1.5">
            {data?.price_list && <Badge size="sm" tone="brand" icon={TagIcon}>{t('ip_price_list', { name: data.price_list.name })}</Badge>}
            {sub && <Badge size="sm" tone="violet" icon={ArrowPathRoundedSquareIcon}>{t('ip_subscription', { date: fmtDate(`${sub.next_run_on}T12:00:00`) })}</Badge>}
            {(data?.alerts?.length || 0) > 0 && <Badge size="sm" icon={BellAlertIcon}>{t('ip_alerts', { n: fmtNumber(data!.alerts!.length) })}</Badge>}
          </div>
        </>
      )}
      {canEdit && <OrderFormModal open={newOpen} onClose={() => setNewOpen(false)} initial={{ phone: digits, name: name || '', contactId: contactId || null, instanceId: instanceId || null }} />}
      {canEdit && <SendProductsModal open={sendOpen} onClose={() => setSendOpen(false)} to={digits} contactId={contactId || null} instanceId={sendFrom || null} onSent={onSent} />}
    </section>
  )
}

export function SendProductsModal({ open, onClose, to, contactId, instanceId, onSent }: { open: boolean; onClose: () => void; to: string; contactId: string | null; instanceId: string | null; onSent?: (r: { conversation_id?: string | null }) => void }) {
  const { t, fmtNumber } = useT(productsMsg)
  const { t: tc } = useT(common)
  const money = useMoney()
  const [picked, setPicked] = useState<PickedProduct[]>([])
  const send = useMutation(() => axios.post('/api/commerce/send-product', { to, contact_id: contactId, instance_id: instanceId, product_ids: picked.map(p => p.id) }).then(r => r.data), {
    onSuccess: (d) => { toast.success(d.mode === 'catalog' ? t('send_mode_catalog') : t('send_ok')); setPicked([]); onClose() },
    onError: (e) => { toast.error(apiCode(e) === 'outside_window' ? tc('outside_window') : apiErr(e, tc('error_generic'))) },
  })
  return (
    <Modal open={open} onClose={onClose} icon={PaperAirplaneIcon} title={t('send_title')} description={t('send_desc')}
      footer={<><span className="me-auto text-xs text-muted">{t('send_selected', { n: fmtNumber(picked.length) })}</span><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button icon={PaperAirplaneIcon} loading={send.isLoading} disabled={!picked.length} onClick={() => send.mutate(undefined, { onSuccess: onSent })}>{t('send_btn')}</Button></>}>
      <div className="flex flex-col gap-3">
        <ProductPicker onPick={p => setPicked(xs => (xs.length >= 30 || xs.some(x => x.id === p.id) ? xs : [...xs, p]))} exclude={picked.map(p => p.id)} autoFocus />
        {picked.length === 0 ? <p className="rounded-card border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{t('send_none')}</p> : (
          <ul className="divide-y divide-line-soft rounded-card border border-line">
            {picked.map(p => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                <ProductThumb src={p.image_url} alt="" className="h-10 w-10" />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink" dir="auto">{p.name}</span><span className="tabular block text-xs text-muted">{money(p.price, p.currency)}</span></span>
                <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={tc('remove')} onClick={() => setPicked(xs => xs.filter(x => x.id !== p.id))} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

export default InboxCommercePanel
