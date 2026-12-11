import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ChatBubbleOvalLeftEllipsisIcon, ClipboardDocumentIcon, EllipsisHorizontalIcon, LinkIcon, MapPinIcon, PencilSquareIcon, PlusIcon, TrashIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/delivery/manage'
import common from '@/locales/dashboard/delivery/common'
import { DeliveryGate, DeliveryTabs, useDeliveryError, type Courier, type SettingsResponse } from '@/components/delivery/shared'

interface Data { couriers: Courier[]; zones: { id: string; name: string; is_active: boolean }[]; members: { id: string; name: string; email: string; owner: boolean }[]; access: { maxCouriers: number } }
interface Form { name: string; phone: string; vehicle: string; language: string; zone_ids: string[]; member_user_id: string }
const EMPTY: Form = { name: '', phone: '', vehicle: '', language: 'ar', zone_ids: [], member_user_id: '' }

function CourierModal({ open, courier, data, onClose }: { open: boolean; courier: Courier | null; data: Data; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useDeliveryError()
  const qc = useQueryClient()
  const [f, setF] = useState<Form>(EMPTY)
  const [bad, setBad] = useState<string[]>([])
  useEffect(() => {
    if (!open) return
    setBad([])
    setF(courier ? { name: courier.name, phone: courier.phone, vehicle: courier.vehicle || '', language: courier.language, zone_ids: courier.zone_ids, member_user_id: courier.member_user_id || '' } : EMPTY)
  }, [open, courier])
  const save = useMutation(() => {
    const body = { ...f, member_user_id: f.member_user_id || null }
    return courier ? axios.patch(`/api/delivery/couriers/${courier.id}`, body) : axios.post('/api/delivery/couriers', body)
  }, {
    onSuccess: () => { toast.success(tc('saved')); qc.invalidateQueries('delivery-couriers'); qc.invalidateQueries('delivery-board'); onClose() },
    onError: (e) => { setBad(((e as { response?: { data?: { fields?: string[] } } })?.response?.data?.fields) || []); toast.error(errText(e)) },
  })
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(p => ({ ...p, [k]: v }))
  const takenMembers = new Set(data.couriers.filter(c => c.id !== courier?.id && c.member_user_id).map(c => c.member_user_id))
  return (
    <Modal open={open} onClose={onClose} title={courier ? t('c_edit') : t('c_new')} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} onClick={() => save.mutate()} disabled={!f.name.trim() || !f.phone.trim()}>{tc('save')}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        <Field label={t('c_name')} required error={bad.includes('name') ? tc('err_invalid_fields') : undefined}><Input value={f.name} maxLength={80} onChange={e => set('name', e.target.value)} dir="auto" autoFocus /></Field>
        <Field label={t('c_phone')} hint={t('c_phone_hint')} required error={bad.includes('phone') ? tc('err_invalid_fields') : undefined}><Input value={f.phone} inputMode="tel" dir="ltr" onChange={e => set('phone', e.target.value)} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('c_vehicle')}><Input value={f.vehicle} maxLength={60} placeholder={t('c_vehicle_ph')} onChange={e => set('vehicle', e.target.value)} /></Field>
          <Field label={t('c_language')}><Select value={f.language} onChange={e => set('language', e.target.value)} options={['ar', 'en', 'fr', 'tr'].map(l => ({ value: l, label: t(`lang_${l}` as 'lang_en') }))} /></Field>
        </div>
        <Field label={t('c_member')} hint={t('c_member_hint')}>
          <Select value={f.member_user_id} onChange={e => set('member_user_id', e.target.value)}
            options={[{ value: '', label: t('c_member_none') }, ...data.members.filter(m => !takenMembers.has(m.id)).map(m => ({ value: m.id, label: m.owner ? `${m.name} ${t('c_owner')}` : m.name }))]} />
        </Field>
        <Field label={t('c_zones')} hint={data.zones.length ? t('c_zones_hint') : undefined}>
          {data.zones.length === 0 ? <p className="text-sm text-muted">{t('c_no_zones')}</p> : (
            <div className="grid gap-2 sm:grid-cols-2">
              {data.zones.map(z => (
                <Checkbox key={z.id} label={z.name} checked={f.zone_ids.includes(z.id)}
                  onChange={e => set('zone_ids', e.target.checked ? [...f.zone_ids, z.id] : f.zone_ids.filter(x => x !== z.id))} />
              ))}
            </div>
          )}
        </Field>
      </form>
    </Modal>
  )
}

function LinkModal({ courier, onClose }: { courier: Courier | null; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useDeliveryError()
  const qc = useQueryClient()
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { setUrl(null) }, [courier])
  const make = useMutation((send: boolean) => axios.post(`/api/delivery/couriers/${courier!.id}/link`, { send }).then(r => r.data as { url: string; sent: { ok: boolean } | null }), {
    onSuccess: (r) => {
      setUrl(r.url); qc.invalidateQueries('delivery-couriers')
      if (r.sent) { if (r.sent.ok) toast.success(t('c_link_sent', { name: courier!.name })); else toast.error(t('c_link_send_failed')) } else toast.success(t('c_link_created'))
    },
    onError: (e) => { toast.error(errText(e)) },
  })
  return (
    <Modal open={!!courier} onClose={onClose} icon={LinkIcon} title={courier ? t('c_link_title', { name: courier.name }) : ''} description={t('c_link_desc')} size="md">
      <div className="flex flex-col gap-4">
        {url ? (
          <div className="flex gap-2">
            <Input readOnly value={url} dir="ltr" onFocus={e => e.currentTarget.select()} aria-label={t('c_link')} />
            <Button variant="secondary" icon={ClipboardDocumentIcon} onClick={() => navigator.clipboard?.writeText(url).then(() => toast.success(tc('saved')))}>{t('c_link_copy')}</Button>
          </div>
        ) : courier?.has_link ? <p className="text-sm text-muted">{t('c_link_set', { hint: courier.link_hint || '' })}</p> : <p className="text-sm text-muted">{t('c_link_none')}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" icon={LinkIcon} loading={make.isLoading && make.variables === false} onClick={() => make.mutate(false)}>{courier?.has_link || url ? t('c_link_rotate') : t('c_link_new')}</Button>
          <Button icon={ChatBubbleOvalLeftEllipsisIcon} loading={make.isLoading && make.variables === true} onClick={() => make.mutate(true)}>{t('c_link_send')}</Button>
        </div>
      </div>
    </Modal>
  )
}

function CouriersView({ s }: { s: SettingsResponse }) {
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useDeliveryError()
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('delivery', 'edit')
  const [editing, setEditing] = useState<Courier | 'new' | null>(null)
  const [linkFor, setLinkFor] = useState<Courier | null>(null)
  const [toDelete, setToDelete] = useState<Courier | null>(null)
  const q = useQuery<Data>('delivery-couriers', () => axios.get('/api/delivery/couriers').then(r => r.data))
  useEffect(() => { if (router.query.new === '1' && canEdit) setEditing('new') }, [router.query.new, canEdit])
  const toggle = useMutation((c: Courier) => axios.patch(`/api/delivery/couriers/${c.id}`, { is_active: !c.is_active }), {
    onSuccess: () => { qc.invalidateQueries('delivery-couriers'); toast.success(tc('saved')) }, onError: (e) => { toast.error(errText(e)) },
  })
  const del = useMutation((c: Courier) => axios.delete(`/api/delivery/couriers/${c.id}`).then(r => r.data), {
    onSuccess: (r: { deactivated?: boolean }) => { toast.success(r.deactivated ? t('c_deactivated') : t('c_deleted')); setToDelete(null); qc.invalidateQueries('delivery-couriers') },
    onError: (e) => { toast.error(errText(e)) },
  })
  const data = q.data
  const active = data?.couriers.filter(c => c.is_active).length || 0
  const max = s.access.maxCouriers
  const zoneName = (id: string) => data?.zones.find(z => z.id === id)?.name

  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('c_title')} description={t('c_desc')}
        actions={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')} disabled={max >= 0 && active >= max}>{t('c_new')}</Button> : undefined} />
      <DeliveryTabs />
      {q.isLoading ? <div className="grid gap-4 md:grid-cols-2">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={3} /></Card>)}</div>
        : q.isError || !data ? <Card><LoadError onRetry={() => q.refetch()} /></Card>
        : data.couriers.length === 0 ? (
          <EmptyState variant="card" icon={UserGroupIcon} title={t('c_empty')} description={t('c_empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('c_new')}</Button> : undefined} />
        ) : (
          <>
            <p className="text-sm text-muted">{max < 0 ? t('c_unlimited', { n: fmtNumber(active) }) : t('c_limit', { n: fmtNumber(active), max: fmtNumber(max) })}</p>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {data.couriers.map(c => (
                <Card key={c.id} padding="sm" className={c.is_active ? 'flex flex-col gap-3' : 'flex flex-col gap-3 opacity-60'}>
                  <div className="flex items-start gap-3">
                    <Avatar name={c.name} size="md" />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-semibold text-ink"><span dir="auto" className="truncate">{c.name}</span>{!c.is_active && <Badge size="sm">{t('c_inactive')}</Badge>}</p>
                      <p className="tabular text-sm text-muted" dir="ltr">+{c.phone}</p>
                      {c.vehicle && <p className="text-xs text-muted" dir="auto">{c.vehicle}</p>}
                    </div>
                    {canEdit && (
                      <Dropdown label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                        items={[
                          { label: t('c_edit'), icon: PencilSquareIcon, onClick: () => setEditing(c) },
                          { label: c.is_active ? t('c_deactivate') : t('c_activate'), onClick: () => toggle.mutate(c) },
                          { label: t('c_delete'), icon: TrashIcon, danger: true, onClick: () => setToDelete(c) },
                        ]} />
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {c.member_user_id && <Badge size="sm" tone="violet">{t('c_member_badge')}</Badge>}
                    {c.zone_ids.map(z => zoneName(z) && <Badge key={z} size="sm" icon={MapPinIcon}>{zoneName(z)}</Badge>)}
                  </div>
                  {c.last_seen_at && <p className="text-xs text-muted">{t('c_seen', { time: fmtDateTime(c.last_seen_at) })}</p>}
                  {canEdit && c.is_active && (
                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-line-soft pt-3">
                      <span className="truncate text-xs text-muted">{c.has_link ? t('c_link_set', { hint: c.link_hint || '' }) : t('c_link_none')}</span>
                      <Button size="sm" variant="secondary" icon={LinkIcon} onClick={() => setLinkFor(c)}>{t('c_link')}</Button>
                    </div>
                  )}
                </Card>
              ))}
            </div>
          </>
        )}
      {data && <CourierModal open={!!editing} courier={editing === 'new' ? null : editing} data={data} onClose={() => setEditing(null)} />}
      <LinkModal courier={linkFor} onClose={() => setLinkFor(null)} />
      <ConfirmDialog open={!!toDelete} onClose={() => setToDelete(null)} destructive title={toDelete ? t('c_delete_title', { name: toDelete.name }) : ''} description={t('c_delete_desc')}
        confirmLabel={t('c_delete')} cancelLabel={tc('cancel')} loading={del.isLoading} onConfirm={() => { if (toDelete) del.mutate(toDelete) }} />
    </div>
  )
}

export default function DeliveryCouriersPage() {
  return <DashboardLayout><DeliveryGate>{s => <CouriersView s={s} />}</DeliveryGate></DashboardLayout>
}
