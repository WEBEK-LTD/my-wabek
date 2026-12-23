import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathRoundedSquareIcon, CalendarDaysIcon, EllipsisHorizontalIcon, MinusIcon, PauseCircleIcon, PencilSquareIcon, PlayCircleIcon, PlusIcon, TrashIcon, XCircleIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, ConfirmDialog, DataTable, Dropdown, EmptyState, Field, Input, Modal, PageHeader, SearchInput, Select, StatCard, Switch, Tabs, Textarea } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { CommerceGate, Pagination, ProductThumb, apiErr, fieldErr } from '@/components/commerce/shared'
import { ProductPicker } from '@/components/commerce/ProductPicker'
import { useT } from '@/lib/i18n-local'
import { LANGS } from '@/lib/commerce/constants'
import messages from '@/locales/dashboard/commerce/misc'
import common from '@/locales/dashboard/commerce/common'
import { deviceTimeZone } from '@/lib/timezones'
import { localDay } from '@/lib/reports/core/dates'

interface Sub {
  id: string; customer_name: string | null; customer_phone: string; language: string; items: { product_id: string; quantity: number }[]
  interval_unit: string; interval_count: number; next_run_on: string; remind_days_before: number; auto_create_order: boolean
  address: { text?: string | null; city?: string | null } | null; notes: string | null; status: string; cycles_done: number
}
interface P { id: string; name: string; image_url: string | null; price?: number; currency?: string }

const day = (offset = 0) => localDay(Date.now() + offset * 86400000, deviceTimeZone())

export default function SubscriptionsPage() {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('commerce', 'edit')
  const [status, setStatus] = useState('active')
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<Sub | 'new' | null>(null)
  const [toDelete, setToDelete] = useState<Sub | null>(null)
  useEffect(() => { const id = setTimeout(() => { setDebounced(search); setPage(1) }, 300); return () => clearTimeout(id) }, [search])
  const { data, isLoading, isError, refetch } = useQuery<{ subscriptions: Sub[]; products: P[]; total: number; page: number; limit: number }>(['commerce-subs', status, debounced, page],
    () => axios.get('/api/commerce/subscriptions', { params: { status, q: debounced, page } }).then(r => r.data), { keepPreviousData: true })
  const { data: activeAll } = useQuery(['commerce-subs', 'stats'], () => axios.get('/api/commerce/subscriptions', { params: { status: 'active', limit: 1 } }).then(r => r.data.total as number))
  const { data: dueWeek } = useQuery(['commerce-subs', 'due-week'], () => axios.get('/api/commerce/subscriptions', { params: { status: 'active', due_days: 7, limit: 1 } }).then(r => r.data.total as number))
  const { data: pausedCount } = useQuery(['commerce-subs', 'paused-count'], () => axios.get('/api/commerce/subscriptions', { params: { status: 'paused', limit: 1 } }).then(r => r.data.total as number))
  const patch = useMutation(({ id, body }: { id: string; body: Record<string, unknown> }) => axios.put(`/api/commerce/subscriptions/${id}`, body), {
    onSuccess: () => { toast.success(tc('saved')); qc.invalidateQueries('commerce-subs') }, onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const del = useMutation((id: string) => axios.delete(`/api/commerce/subscriptions/${id}`), {
    onSuccess: () => { toast.success(tc('deleted')); setToDelete(null); qc.invalidateQueries('commerce-subs') }, onError: (e) => { toast.error(apiErr(e, tc('error_generic'))) },
  })
  const names = new Map((data?.products || []).map(p => [p.id, p]))

  return (
    <DashboardLayout>
      <CommerceGate>
        {() => (
          <div className="flex flex-col gap-6">
            <PageHeader eyebrow={tc('eyebrow')} title={t('sb_title')} description={t('sb_desc')} actions={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('sb_new')}</Button> : undefined} />
            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-3">
              <StatCard loading={activeAll === undefined} label={t('stat_active')} value={fmtNumber(activeAll ?? 0)} icon={ArrowPathRoundedSquareIcon} />
              <StatCard loading={dueWeek === undefined} label={t('stat_due_week')} value={fmtNumber(dueWeek ?? 0)} icon={CalendarDaysIcon} />
              <StatCard loading={pausedCount === undefined} label={t('stat_paused')} value={fmtNumber(pausedCount ?? 0)} icon={PauseCircleIcon} />
            </div>
            <Card padding="none">
              <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <Tabs variant="segmented" size="sm" value={status} onChange={v => { setStatus(v); setPage(1) }} tabs={['active', 'paused', 'cancelled'].map(s => ({ id: s, label: t(`sb_${s}` as 'sb_active') }))} />
                <SearchInput value={search} onChange={setSearch} size="sm" wrapperClassName="w-full sm:w-72" placeholder={tc('search')} aria-label={tc('search')} />
              </div>
              {isError ? <LoadError onRetry={() => refetch()} /> : (
                <DataTable<Sub>
                  rows={data?.subscriptions} loading={isLoading} rowKey={s => s.id} minWidth={720} caption={t('sb_title')} onRowClick={canEdit ? s => setEditing(s) : undefined}
                  empty={<EmptyState icon={ArrowPathRoundedSquareIcon} title={t('sb_empty')} description={t('sb_empty_desc')} action={canEdit && status === 'active' && !debounced ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('sb_new')}</Button> : undefined} />}
                  columns={[
                    { key: 'customer', header: t('sb_customer'), cell: s => <div className="min-w-0"><p className="truncate font-medium text-ink">{s.customer_name || <span dir="ltr">+{s.customer_phone}</span>}</p>{s.customer_name && <p className="text-xs text-muted" dir="ltr">+{s.customer_phone}</p>}</div> },
                    {
                      key: 'items', header: t('sb_items'),
                      cell: s => <div className="flex items-center gap-2"><div className="flex -space-x-2 rtl:space-x-reverse">{s.items.slice(0, 3).map(i => <ProductThumb key={i.product_id} src={names.get(i.product_id)?.image_url} alt="" className="h-8 w-8 ring-2 ring-surface" />)}</div><span className="truncate text-[13px] text-body">{s.items.map(i => `${fmtNumber(i.quantity)}× ${names.get(i.product_id)?.name || '—'}`).join(', ')}</span></div>,
                    },
                    { key: 'every', header: t('sb_every'), hideBelow: 'md', cell: s => <span className="text-[13px] text-body">{s.interval_count === 1 ? tc(`every_1_${s.interval_unit}` as 'every_1_month') : tc('every_n', { n: fmtNumber(s.interval_count), unit: tc(`unit_${s.interval_unit}` as 'unit_month') })}</span> },
                    { key: 'next', header: t('sb_next_col'), cell: s => <div><p className="tabular text-sm font-medium text-ink">{fmtDate(`${s.next_run_on}T12:00:00`)}</p><p className="text-xs text-muted">{t('sb_cycles', { n: fmtNumber(s.cycles_done) })}</p></div> },
                    { key: 'status', header: t('sb_status'), hideBelow: 'sm', cell: s => <Badge size="sm" dot tone={s.status === 'active' ? 'success' : s.status === 'paused' ? 'warning' : 'neutral'}>{t(`sb_${s.status}` as 'sb_active')}</Badge> },
                    ...(canEdit ? [{
                      key: 'x', header: <span className="sr-only">{tc('more')}</span>, align: 'end' as const,
                      cell: (s: Sub) => <div onClick={e => e.stopPropagation()}><Dropdown label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                        items={[
                          { label: tc('edit'), icon: PencilSquareIcon, onClick: () => setEditing(s) },
                          ...(s.status === 'active' ? [{ label: t('sb_pause'), icon: PauseCircleIcon, onClick: () => patch.mutate({ id: s.id, body: { status: 'paused' } }) }] : []),
                          ...(s.status !== 'active' ? [{ label: t('sb_resume'), icon: PlayCircleIcon, onClick: () => patch.mutate({ id: s.id, body: { status: 'active' } }) }] : []),
                          ...(s.status !== 'cancelled' ? [{ label: t('sb_cancel'), icon: XCircleIcon, onClick: () => patch.mutate({ id: s.id, body: { status: 'cancelled' } }) }] : []),
                          { label: tc('delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setToDelete(s) },
                        ]} /></div>,
                    }] : []),
                  ]}
                />
              )}
              {data && <Pagination page={data.page} total={data.total} limit={data.limit} onChange={setPage} />}
            </Card>
          </div>
        )}
      </CommerceGate>
      <SubModal sub={editing} products={data?.products || []} onClose={() => setEditing(null)} />
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) del.mutate(toDelete.id) }}
        title={t('sb_delete_title')} description={t('sb_delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={del.isLoading} />
    </DashboardLayout>
  )
}

function SubModal({ sub, products, onClose }: { sub: Sub | 'new' | null; products: P[]; onClose: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const s = sub && sub !== 'new' ? sub : null
  const [f, setF] = useState<Record<string, any>>({})
  const [items, setItems] = useState<(P & { quantity: number })[]>([])
  const [err, setErr] = useState<{ field?: string; error?: string }>({})
  useEffect(() => {
    if (!sub) return
    setErr({})
    setF(s ? { customer_phone: s.customer_phone, customer_name: s.customer_name || '', interval_unit: s.interval_unit, interval_count: s.interval_count, next_run_on: s.next_run_on, remind_days_before: s.remind_days_before, auto_create_order: s.auto_create_order, language: s.language, address_text: s.address?.text || '', address_city: s.address?.city || '', notes: s.notes || '' }
      : { customer_phone: '', customer_name: '', interval_unit: 'month', interval_count: 1, next_run_on: day(7), remind_days_before: 1, auto_create_order: true, language: 'ar', address_text: '', address_city: '', notes: '' })
    setItems(s ? s.items.map(i => ({ ...(products.find(p => p.id === i.product_id) || { id: i.product_id, name: '—', image_url: null }), quantity: i.quantity })) : [])
  }, [sub]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: string, v: unknown) => setF(x => ({ ...x, [k]: v }))
  const save = useMutation(() => {
    const body = { ...f, items: items.map(i => ({ product_id: i.id, quantity: i.quantity })), address: f.address_text || f.address_city ? { text: f.address_text, city: f.address_city } : null }
    return s ? axios.put(`/api/commerce/subscriptions/${s.id}`, body) : axios.post('/api/commerce/subscriptions', body)
  }, {
    onSuccess: () => { toast.success(t('sb_saved')); qc.invalidateQueries('commerce-subs'); onClose() },
    onError: (e) => { setErr((e as { response?: { data?: { field?: string; error?: string } } }).response?.data || {}); toast.error(apiErr(e, tc('error_generic'))) },
  })
  const fe = (k: string) => (err.field === k ? fieldErr(k, err.error) : undefined)
  return (
    <Modal open={!!sub} onClose={onClose} size="lg" icon={ArrowPathRoundedSquareIcon} title={s ? t('sb_form_edit') : t('sb_form_new')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="sub-form" loading={save.isLoading}>{tc('save')}</Button></>}>
      <form id="sub-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        <Field label={t('f_phone')} required error={fe('customer_phone')}><Input dir="ltr" inputMode="tel" value={f.customer_phone || ''} onChange={e => set('customer_phone', e.target.value)} disabled={!!s} /></Field>
        <Field label={t('f_customer_name')}><Input value={f.customer_name || ''} onChange={e => set('customer_name', e.target.value)} /></Field>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <p className="text-sm font-medium text-ink">{t('sb_items')}</p>
          <ProductPicker onPick={p => setItems(xs => xs.some(x => x.id === p.id) ? xs : [...xs, { id: p.id, name: p.name, image_url: p.image_url, quantity: 1 }])} exclude={items.map(i => i.id)} />
          {fe('items') && <p className="text-xs text-danger" role="alert">{fe('items')}</p>}
          {items.length > 0 && (
            <ul className="divide-y divide-line-soft rounded-card border border-line">
              {items.map(i => (
                <li key={i.id} className="flex items-center gap-3 px-3 py-2">
                  <ProductThumb src={i.image_url} alt="" className="h-9 w-9" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink" dir="auto">{i.name}</span>
                  <div className="inline-flex items-center rounded-full border border-line bg-surface-2">
                    <Button size="icon-sm" variant="ghost" icon={MinusIcon} aria-label="−" disabled={i.quantity <= 1} onClick={() => setItems(xs => xs.map(x => x.id === i.id ? { ...x, quantity: x.quantity - 1 } : x))} />
                    <span className="tabular w-8 text-center text-sm font-semibold">{fmtNumber(i.quantity)}</span>
                    <Button size="icon-sm" variant="ghost" icon={PlusIcon} aria-label="+" onClick={() => setItems(xs => xs.map(x => x.id === i.id ? { ...x, quantity: x.quantity + 1 } : x))} />
                  </div>
                  <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={tc('remove')} onClick={() => setItems(xs => xs.filter(x => x.id !== i.id))} />
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('f_interval')} error={fe('interval_count')}><Input type="number" min={1} max={365} value={f.interval_count ?? 1} onChange={e => set('interval_count', Number(e.target.value) || 1)} /></Field>
          <Field label={<span className="sr-only">{t('f_interval')}</span>}><Select value={f.interval_unit || 'month'} onChange={e => set('interval_unit', e.target.value)} options={['day', 'week', 'month'].map(u => ({ value: u, label: tc(`unit_${u}` as 'unit_day') }))} /></Field>
        </div>
        <Field label={t('f_next')} error={fe('next_run_on')}><Input type="date" dir="ltr" min={day(0)} value={f.next_run_on || ''} onChange={e => set('next_run_on', e.target.value)} /></Field>
        <Field label={t('f_remind')} error={fe('remind_days_before')}><Input type="number" min={0} max={30} value={f.remind_days_before ?? 1} onChange={e => set('remind_days_before', Number(e.target.value))} /></Field>
        <Field label={t('f_language')}><Select value={f.language || 'ar'} onChange={e => set('language', e.target.value)} options={LANGS.map(l => ({ value: l, label: tc(`lang_${l}` as 'lang_en') }))} /></Field>
        <Field label={t('f_address')}><Input value={f.address_city || ''} onChange={e => set('address_city', e.target.value)} placeholder={t('dz_test_city')} /></Field>
        <Field label={<span className="sr-only">{t('f_address')}</span>}><Input value={f.address_text || ''} onChange={e => set('address_text', e.target.value)} /></Field>
        <div className="sm:col-span-2"><Switch checked={f.auto_create_order !== false} onChange={v => set('auto_create_order', v)} label={t('f_auto')} description={t('f_auto_desc')} /></div>
        <div className="sm:col-span-2"><Field label={t('f_notes')}><Textarea rows={2} value={f.notes || ''} onChange={e => set('notes', e.target.value)} /></Field></div>
      </form>
    </Modal>
  )
}
