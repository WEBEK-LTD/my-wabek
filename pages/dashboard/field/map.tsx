// Field team → Customer map, route planning and visits (roadmap #120).
import { useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AdjustmentsHorizontalIcon, ArrowTopRightOnSquareIcon, CalendarDaysIcon, CheckCircleIcon, ClockIcon, MapIcon, MapPinIcon, PhotoIcon, PlusIcon, SparklesIcon,
  TrashIcon, ExclamationTriangleIcon, ArrowsUpDownIcon, ChevronUpIcon, ChevronDownIcon, MagnifyingGlassIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, SearchInput, Select, Skeleton, Switch, Tabs, Textarea, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { FieldGate, useFieldErrorText, type Person } from '@/components/field-team/FieldGate'
import type { MapPin } from '@/components/field-team/LeafletMap'
import { chunkRoute, mapsDirectionsUrl, planRoute } from '@/lib/field-team/core/route'
import { isOpenVisit, matchesLastVisit, type LastVisitFilter } from '@/lib/field-team/core/visits'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/field-team/map'
import common from '@/locales/dashboard/field-team/common'
import crmCommon from '@/locales/dashboard/crm/common'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'

const LeafletMap = dynamic(() => import('@/components/field-team/LeafletMap'), { ssr: false, loading: () => <div className="h-full w-full animate-pulse rounded-card bg-surface-3" /> })

type Status = 'planned' | 'in_progress' | 'done' | 'skipped' | 'cancelled'
const STATUS_TONE: Record<Status, 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = { planned: 'neutral', in_progress: 'brand', done: 'success', skipped: 'warning', cancelled: 'danger' }
const PIN_COLOR: Record<Status, string> = { planned: '#F5C26B', in_progress: '#12B5BE', done: '#8BE07A', skipped: '#C0C7CF', cancelled: '#C0C7CF' }
const STAGE_COLOR: Record<string, string> = { lead: '#5FD6D0', qualified: '#12B5BE', customer: '#8BE07A', repeat: '#4CAF50', vip: '#F5C26B', at_risk: '#F28B9B' }
const OUTCOMES = ['order', 'follow_up', 'no_answer', 'not_interested', 'other'] as const

interface Point {
  contact_id: string; name: string | null; phone: string; lat: number; lng: number; address: string | null; source: string; lifecycle_stage: string | null
  tags: string[]; owner_id: string | null; last_visit_at: string | null; open_visit: { id: string; planned_date: string | null; status: string } | null
}
interface Settings {
  geocoder: 'nominatim' | 'locationiq' | 'opencage' | 'off'; has_key: boolean; key_last4: string | null; auto_geocode: boolean; address_field: string | null; default_country: string | null
  start_lat: number | null; start_lng: number | null; start_label: string | null; checkin_radius_m: number
}
interface MapData {
  points: Point[]; pending: number; not_found: number; total_contacts: number; stages: string[]; tags: string[]; people: Person[]; settings: Settings
  tiles: { url: string; attribution: string }; plan: { geocodes_limit: number; geocodes_used: number }; me: string; is_manager: boolean
}
/** Customers shown in the list beside the map (and picked by "Select all shown"), and visits planned per request. */
const LIST = 500, PLAN_GROUP = 200

interface Visit {
  id: string; contact_id: string | null; rep_id: string | null; planned_date: string | null; route_position: number | null; status: Status; purpose: string | null; outcome: string | null
  checkin_at: string | null; checkin_distance_m: number | null; checkout_at: string | null; notes: string | null; photos: { path: string }[]; version: number
  contact: { id: string; name: string | null; phone: string } | null; location: { lat: number; lng: number; address: string | null } | null
  can_edit?: boolean
}
const errOf = (e: unknown) => (e as { response?: { data?: { code?: string; field?: string } } })?.response?.data
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

function SettingsModal({ open, onClose, data }: { open: boolean; onClose: () => void; data: MapData }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const qc = useQueryClient()
  const s = data.settings
  const [f, setF] = useState({ geocoder: s.geocoder, key: '', auto: s.auto_geocode, field: s.address_field || '', country: s.default_country || '', lat: s.start_lat?.toString() || '', lng: s.start_lng?.toString() || '', label: s.start_label || '', radius: String(s.checkin_radius_m) })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<Record<string, string>>({})
  useEffect(() => { if (open) setErr({}) }, [open])
  useEffect(() => { if (open) setF({ geocoder: s.geocoder, key: '', auto: s.auto_geocode, field: s.address_field || '', country: s.default_country || '', lat: s.start_lat?.toString() || '', lng: s.start_lng?.toString() || '', label: s.start_label || '', radius: String(s.checkin_radius_m) }) }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const here = () => navigator.geolocation?.getCurrentPosition(p => setF(v => ({ ...v, lat: p.coords.latitude.toFixed(6), lng: p.coords.longitude.toFixed(6) })), () => toast.error(t('geo_denied')), { enableHighAccuracy: true, timeout: 10000 })
  const save = async () => {
    setBusy(true); setErr({})
    try {
      await axios.put('/api/field/map/settings', {
        geocoder: f.geocoder, ...(f.key ? { geocoder_key: f.key } : {}), auto_geocode: f.auto, address_field: f.field, default_country: f.country,
        start_lat: f.lat, start_lng: f.lng, start_label: f.label, checkin_radius_m: f.radius,
      })
      qc.invalidateQueries('field-map'); toast.success(tc('saved')); onClose()
    } catch (e) {
      const d = errOf(e)
      const msg = d?.code && `err_${d.code}` in messages.en ? t(`err_${d.code}` as 'err_invalid_key') : errText(e)
      if (d?.field) setErr({ [d.field]: msg })
      toast.error(msg)
    } finally { setBusy(false) }
  }
  const lim = data.plan.geocodes_limit
  return (
    <Modal open={open} onClose={onClose} title={t('settings')} icon={AdjustmentsHorizontalIcon} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={save} loading={busy}>{tc('save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('s_geocoder')} className="sm:col-span-2" hint={lim < 0 ? t('s_usage_unlimited', { used: fmtNumber(data.plan.geocodes_used) }) : t('s_usage', { used: fmtNumber(data.plan.geocodes_used), limit: fmtNumber(lim) })}>
          <Select value={f.geocoder} onChange={e => setF({ ...f, geocoder: e.target.value as Settings['geocoder'] })}
            options={(['nominatim', 'locationiq', 'opencage', 'off'] as const).map(g => ({ value: g, label: t(`s_geocoder_${g}`) }))} />
        </Field>
        {(f.geocoder === 'locationiq' || f.geocoder === 'opencage') && (
          <Field label={t('s_key')} className="sm:col-span-2" error={err.geocoder_key} hint={s.has_key && f.geocoder === s.geocoder && !f.key ? t('s_key_set', { last4: s.key_last4 || '' }) : undefined}>
            <Input dir="ltr" type="password" autoComplete="off" value={f.key} onChange={e => setF({ ...f, key: e.target.value })} />
          </Field>
        )}
        <Switch className="sm:col-span-2" checked={f.auto} onChange={v => setF({ ...f, auto: v })} label={t('s_auto')} />
        <Field label={t('s_field')} hint={t('s_field_hint')}><Input dir="ltr" value={f.field} maxLength={60} placeholder="address" onChange={e => setF({ ...f, field: e.target.value })} /></Field>
        <Field label={t('s_country')} hint={t('s_country_hint')} error={err.default_country}><Input dir="ltr" maxLength={2} className="uppercase" value={f.country} onChange={e => setF({ ...f, country: e.target.value.toUpperCase().replace(/[^A-Z]/g, '') })} /></Field>
        <div className="sm:col-span-2">
          <p className="text-sm font-medium text-ink">{t('s_start')}</p>
          <p className="mb-2 text-xs text-muted">{t('s_start_hint')}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t('s_start_label')}><Input value={f.label} maxLength={120} onChange={e => setF({ ...f, label: e.target.value })} /></Field>
            <Field label={t('s_lat')} error={err.start_lat}><Input dir="ltr" inputMode="decimal" value={f.lat} onChange={e => setF({ ...f, lat: e.target.value })} /></Field>
            <Field label={t('s_lng')}><Input dir="ltr" inputMode="decimal" value={f.lng} onChange={e => setF({ ...f, lng: e.target.value })} /></Field>
          </div>
          <Button size="sm" variant="ghost" icon={MapPinIcon} className="mt-2" onClick={here}>{t('s_use_location')}</Button>
        </div>
        <Field label={t('s_radius')} error={err.checkin_radius_m}><Input type="number" inputMode="numeric" min={25} max={50000} value={f.radius} onChange={e => setF({ ...f, radius: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

function PlaceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, lang } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [contact, setContact] = useState('')
  const [address, setAddress] = useState('')
  const [typed, setTyped] = useState(false)
  const [err, setErr] = useState<Record<string, string>>({})
  const [lat, setLat] = useState('')
  const [lng, setLng] = useState('')
  const [busy, setBusy] = useState(false)
  const q = useQuery<{ contacts: { id: string; name: string | null; phone: string; geo_status: string | null; address: string | null }[] }>(['field-contacts', search],
    () => axios.get('/api/field/contacts', { params: { q: search } }).then(r => r.data), { enabled: open, keepPreviousData: true })
  useEffect(() => { if (open) { setSearch(''); setContact(''); setAddress(''); setTyped(false); setErr({}); setLat(''); setLng('') } }, [open])
  const go = async () => {
    setBusy(true); setErr({})
    try {
      const r = await axios.post('/api/field/map/locate', { contact_id: contact, lat: lat.trim(), lng: lng.trim(), address, lang })
      qc.invalidateQueries('field-map'); qc.invalidateQueries('field-visits')
      if (r.data.ok) { toast.success(t('placed')); onClose(); return }
      const msg = `${r.data.status === 'not_found' ? t('place_not_found') : t('place_failed')}${r.data.kept ? ` ${t('place_kept')}` : ''}`
      setErr({ address: msg }); toast.error(msg)
    } catch (e) {
      const d = errOf(e)
      const msg = d?.code === 'geocoder_busy' ? t('place_busy') : d?.code && `err_${d.code}` in messages.en ? t(`err_${d.code}` as 'err_invalid_address') : errText(e)
      if (d?.field) setErr({ [d.field]: msg })
      toast.error(msg)
    } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={t('place_title')} icon={MapPinIcon} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={go} loading={busy} disabled={!contact || !(address.trim() || lat.trim() || lng.trim())}>{t('place_go')}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label={t('place_search')}>
          <SearchInput value={search} onChange={setSearch} placeholder={t('place_search_ph')} />
        </Field>
        <div className="max-h-48 overflow-y-auto rounded-card border border-line" role="listbox" aria-label={t('place_search')}>
          {(q.data?.contacts || []).map(c => (
            <button key={c.id} type="button" role="option" aria-selected={contact === c.id} onClick={() => { setContact(c.id); if (!typed) setAddress(c.address || '') }}
              className={cn('flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-surface-2', contact === c.id && 'bg-chip/60')}>
              <span className="min-w-0 flex-1 truncate" dir="auto">{contactLabel(c, '—')}</span>
              <span className="shrink-0 text-xs text-muted" dir="ltr">{phoneText(c.phone)}</span>
              {c.geo_status === 'ok' && <MapPinIcon className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />}
            </button>
          ))}
        </div>
        <Field label={t('place_address')} error={err.address}><Input value={address} maxLength={300} placeholder={t('place_address_ph')} onChange={e => { setAddress(e.target.value); setTyped(!!e.target.value.trim()) }} dir="auto" /></Field>
        <p className="text-xs text-muted">{t('place_or')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('s_lat')} error={err.lat}><Input dir="ltr" inputMode="decimal" value={lat} onChange={e => setLat(e.target.value)} /></Field>
          <Field label={t('s_lng')}><Input dir="ltr" inputMode="decimal" value={lng} onChange={e => setLng(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  )
}

function VisitModal({ visitId, onClose, radius }: { visitId: string | null; onClose: () => void; radius: number }) {
  const { t, fmtDateTime, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const qc = useQueryClient()
  const q = useQuery<{ visit: Visit; photos: { path: string; url: string | null }[]; can_edit: boolean; can_delete: boolean; next_statuses: Status[] }>(['field-visit', visitId], () => axios.get(`/api/field/visits/${visitId}`).then(r => r.data), { enabled: !!visitId })
  // Notes typed here and not saved yet, with the text they started from (null: as stored).
  const [draft, setDraft] = useState<{ text: string; from: string } | null>(null)
  const [confirmDel, setConfirmDel] = useState(false)
  useEffect(() => { setDraft(null); setConfirmDel(false) }, [visitId])
  const v = q.data?.visit
  const changed = () => { qc.invalidateQueries(['field-visit', visitId]); qc.invalidateQueries('field-visits'); qc.invalidateQueries('field-map') }
  const save = useMutation((body: Record<string, unknown>) => axios.patch(`/api/field/visits/${visitId}`, { ...body, base_version: v?.version }), {
    onSuccess: (_, body) => {
      if ('notes' in body) setDraft(d => (d && d.text === body.notes ? null : d))
      changed(); toast.success(tc('saved'))
    },
    onError: e => {
      const code = errOf(e)?.code
      if (code === 'version_conflict') qc.invalidateQueries(['field-visit', visitId])
      toast.error(code && `err_${code}` in messages.en ? t(`err_${code}` as 'err_version_conflict') : errText(e))
    },
  })
  const del = useMutation(() => axios.delete(`/api/field/visits/${visitId}`), { onSuccess: () => { changed(); onClose() }, onError: e => { toast.error(errText(e)) } })
  const canEdit = !!q.data?.can_edit
  const notes = draft?.text ?? v?.notes ?? ''
  return (
    <Modal open={!!visitId} onClose={onClose} size="lg" icon={MapPinIcon}
      title={v ? t('visit_title', { name: contactLabel(v.contact, '—') }) : ''}
      footer={<>{q.data?.can_delete && <Button variant="ghost" icon={TrashIcon} className="me-auto text-danger" onClick={() => setConfirmDel(true)}>{t('delete_visit')}</Button>}<Button variant="secondary" onClick={onClose}>{tc('close')}</Button>{canEdit && <Button loading={save.isLoading} disabled={!draft} onClick={() => save.mutate({ notes, base: { notes: draft?.from ?? '' } })}>{tc('save')}</Button>}</>}>
      {q.isLoading ? <Skeleton lines={6} /> : q.isError || !v ? <LoadError onRetry={() => q.refetch()} /> : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={STATUS_TONE[v.status]} dot>{t(`status_${v.status}`)}</Badge>
            {v.location?.address && <span className="text-sm text-muted" dir="auto">{v.location.address}</span>}
          </div>
          {canEdit && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('mark')} hint={v.status === 'done' && q.data!.next_statuses.length > 1 ? t('reopen_hint') : undefined}>
                <Select value={v.status} disabled={save.isLoading || q.data!.next_statuses.length < 2} onChange={e => save.mutate({ status: e.target.value })}
                  options={q.data!.next_statuses.map(s => ({ value: s, label: t(`status_${s}`) }))} />
              </Field>
              <Field label={t('outcome')}>
                <Select value={v.outcome || ''} disabled={save.isLoading} onChange={e => save.mutate({ outcome: e.target.value || null })}
                  options={[{ value: '', label: t('outcome_none') }, ...OUTCOMES.map(o => ({ value: o, label: t(`outcome_${o}`) }))]} />
              </Field>
            </div>
          )}
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-card bg-surface-2 p-3">
              <dt className="text-xs text-muted">{t('checkin')}</dt>
              <dd className="text-sm font-medium text-ink">{fmtDateTime(v.checkin_at)}</dd>
              {v.checkin_distance_m !== null && (
                <dd className={cn('mt-1 flex items-center gap-1 text-xs', v.checkin_distance_m > radius ? 'text-warning' : 'text-success')}>
                  {v.checkin_distance_m > radius ? <ExclamationTriangleIcon className="h-3.5 w-3.5" aria-hidden="true" /> : <CheckCircleIcon className="h-3.5 w-3.5" aria-hidden="true" />}
                  {v.checkin_distance_m > radius ? t('far', { m: fmtNumber(v.checkin_distance_m) }) : t('near', { m: fmtNumber(v.checkin_distance_m) })}
                </dd>
              )}
            </div>
            <div className="rounded-card bg-surface-2 p-3"><dt className="text-xs text-muted">{t('checkout')}</dt><dd className="text-sm font-medium text-ink">{fmtDateTime(v.checkout_at)}</dd></div>
          </dl>
          <Field label={t('notes')}>
            <Textarea rows={4} maxLength={8000} value={notes} readOnly={!canEdit} onChange={e => setDraft(d => ({ text: e.target.value, from: d ? d.from : v.notes || '' }))} dir="auto" />
          </Field>
          <div>
            <p className="mb-2 text-sm font-medium text-ink">{t('photos')}</p>
            {!q.data!.photos.length ? <p className="text-sm text-muted">{t('no_photos')}</p> : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {q.data!.photos.map(p => p.url ? (
                  <a key={p.path} href={p.url} target="_blank" rel="noopener noreferrer" className="block aspect-square overflow-hidden rounded-lg bg-surface-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={t('photos')} className="h-full w-full object-cover" loading="lazy" />
                  </a>
                ) : <span key={p.path} className="flex aspect-square items-center justify-center rounded-lg bg-surface-3"><PhotoIcon className="h-6 w-6 text-muted" aria-hidden="true" /></span>)}
              </div>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog open={confirmDel} onClose={() => setConfirmDel(false)} destructive title={t('delete_visit')} description={t('delete_visit_confirm')} confirmLabel={tc('delete')} onConfirm={() => { setConfirmDel(false); del.mutate() }} />
    </Modal>
  )
}

function MapTab({ data, canEdit }: { data: MapData; canEdit: boolean }) {
  const { t, fmtNumber, fmtRelative, fmtDate, dir } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tcrm } = useT(crmCommon)
  const errText = useFieldErrorText()
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [stage, setStage] = useState('')
  const [tag, setTag] = useState('')
  const [last, setLast] = useState<LastVisitFilter>('any')
  const [owner, setOwner] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [date, setDate] = useState(today())
  const [rep, setRep] = useState(data.me)
  const stageLabel = (s: string) => (`stage_${s}` in crmCommon.en ? tcrm(`stage_${s}` as 'stage_lead') : s)
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return data.points.filter(p => (!stage || p.lifecycle_stage === stage) && (!tag || p.tags.includes(tag)) && (!owner || p.owner_id === owner)
      && matchesLastVisit(p.last_visit_at, last) && (!q || `${p.name || ''} ${p.phone} ${p.address || ''}`.toLowerCase().includes(q)))
  }, [data.points, search, stage, tag, owner, last])
  const pins: MapPin[] = useMemo(() => shown.map(p => ({ id: p.contact_id, lat: p.lat, lng: p.lng, color: STAGE_COLOR[p.lifecycle_stage || ''] || '#12B5BE', label: contactLabel(p, '—'), selected: selected.has(p.contact_id) })), [shown, selected])
  const toggle = (id: string) => setSelected(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const plan = useMutation(async () => {
    const ids = Array.from(selected)
    let created = 0
    for (let i = 0; i < ids.length; i += PLAN_GROUP) created += (await axios.post('/api/field/visits', { contact_ids: ids.slice(i, i + PLAN_GROUP), planned_date: date, rep_id: rep })).data.created
    return { created }
  }, {
    onSuccess: d => { toast.success(d.created ? t('planned', { n: fmtNumber(d.created) }) : t('planned_none')); setSelected(new Set()) },
    onError: e => { toast.error(errText(e)) },
    onSettled: () => { qc.invalidateQueries('field-map'); qc.invalidateQueries('field-visits') },
  })
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
        <span className="font-medium text-ink">{t('on_map', { n: fmtNumber(data.points.length) })}</span>
        <span>{t('of_contacts', { n: fmtNumber(data.total_contacts) })}</span>
        {data.pending > 0 && <span className="flex items-center gap-1"><ClockIcon className="h-4 w-4" aria-hidden="true" />{t('pending', { n: fmtNumber(data.pending) })}</span>}
        {data.not_found > 0 && <span className="flex items-center gap-1 text-warning"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{t('not_found', { n: fmtNumber(data.not_found) })}</span>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <SearchInput value={search} onChange={setSearch} placeholder={t('search')} className="lg:col-span-1" />
        <Select aria-label={t('f_stage')} value={stage} onChange={e => setStage(e.target.value)} options={[{ value: '', label: `${t('f_stage')}: ${t('all')}` }, ...data.stages.map(s => ({ value: s, label: stageLabel(s) }))]} />
        <Select aria-label={t('f_tag')} value={tag} onChange={e => setTag(e.target.value)} options={[{ value: '', label: `${t('f_tag')}: ${t('all')}` }, ...data.tags.map(s => ({ value: s, label: s }))]} />
        <Select aria-label={t('f_last')} value={last} onChange={e => setLast(e.target.value as LastVisitFilter)} options={(['any', 'never', '30', '60', '90'] as const).map(k => ({ value: k, label: k === 'any' ? `${t('f_last')}: ${t('last_any')}` : t(`last_${k}`) }))} />
        <Select aria-label={t('f_owner')} value={owner} onChange={e => setOwner(e.target.value)} options={[{ value: '', label: `${t('f_owner')}: ${t('all')}` }, ...data.people.map(p => ({ value: p.id, label: p.name }))]} />
      </div>
      {!data.points.length ? (
        <Card padding="lg"><EmptyState icon={MapIcon} title={t('empty_title')} description={t('empty_desc')} /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Card padding="none" className="overflow-hidden">
            <LeafletMap className="h-[420px] w-full lg:h-[620px]" pins={pins} tiles={data.tiles} ariaLabel={t('tab_map')} dir={dir}
              fitKey={`${stage}|${tag}|${last}|${owner}|${data.points.length}`} onPinClick={id => canEdit && toggle(id)} />
          </Card>
          <Card padding="none" className="flex max-h-[620px] flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3 text-sm">
              <span className="font-medium text-ink">{selected.size ? t('selected', { n: fmtNumber(selected.size) }) : t('on_map', { n: fmtNumber(shown.length) })}</span>
              {canEdit && (selected.size
                ? <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>{t('clear')}</Button>
                : shown.length > 0 && <Button size="xs" variant="ghost" onClick={() => setSelected(new Set(shown.slice(0, LIST).map(p => p.contact_id)))}>{t('select_all')}</Button>)}
            </div>
            {!shown.length ? <p className="px-4 py-8 text-center text-sm text-muted">{t('no_match')}</p> : (
              <ul className="flex-1 divide-y divide-line-soft overflow-y-auto">
                {shown.slice(0, LIST).map(p => (
                  <li key={p.contact_id} className="flex items-start gap-3 px-4 py-3">
                    {canEdit && <Checkbox aria-label={contactLabel(p, '—')} checked={selected.has(p.contact_id)} onChange={() => toggle(p.contact_id)} className="mt-0.5" />}
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STAGE_COLOR[p.lifecycle_stage || ''] || '#12B5BE' }} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink" dir="auto">{contactLabel(p, '—')}</p>
                      {p.address && <p className="truncate text-xs text-muted" dir="auto">{p.address}</p>}
                      <p className="mt-0.5 text-xs text-muted">
                        {p.open_visit ? t('open_visit', { date: fmtDate(`${p.open_visit.planned_date}T12:00:00`) }) : p.last_visit_at ? t('last_visit', { when: fmtRelative(p.last_visit_at) }) : t('never_visited')}
                        {' · '}{t(`source_${p.source}` as 'source_manual')}
                      </p>
                    </div>
                  </li>
                ))}
                {shown.length > LIST && <li className="px-4 py-3 text-xs text-muted">{t('list_first', { n: fmtNumber(LIST) })}</li>}
              </ul>
            )}
            {canEdit && selected.size > 0 && (
              <div className="flex flex-col gap-2 border-t border-line-soft bg-surface-2 p-4">
                <div className="grid grid-cols-2 gap-2">
                  <Field label={t('plan_for')}><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
                  {data.is_manager
                    ? <Field label={t('plan_rep')}><Select value={rep} onChange={e => setRep(e.target.value)} options={data.people.map(p => ({ value: p.id, label: p.id === data.me ? `${p.name} (${tc('you')})` : p.name }))} /></Field>
                    : <span />}
                </div>
                <Button icon={CalendarDaysIcon} loading={plan.isLoading} onClick={() => plan.mutate()} disabled={!date}>{t('plan', { n: fmtNumber(selected.size) })}</Button>
              </div>
            )}
          </Card>
        </div>
      )}
      <p className="text-xs text-muted">{data.tiles.attribution}</p>
    </div>
  )
}

function RouteTab({ data, canEdit }: { data: MapData; canEdit: boolean }) {
  const { t, fmtNumber, fmtTime, dir } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFieldErrorText()
  const qc = useQueryClient()
  const [date, setDate] = useState(today())
  const [rep, setRep] = useState('me')
  const [order, setOrder] = useState<string[] | null>(null)
  const [startMode, setStartMode] = useState<'settings' | 'here' | 'first'>(data.settings.start_lat !== null ? 'settings' : 'first')
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const q = useQuery<{ visits: Visit[] }>(['field-visits', date, rep], () => axios.get('/api/field/visits', { params: { date, rep } }).then(r => r.data), { refetchInterval: 60_000 })
  useEffect(() => setOrder(null), [date, rep])
  // Only the visits still to be made are on the route; the others are listed below it.
  const all = useMemo(() => q.data?.visits || [], [q.data])
  const rest = useMemo(() => all.filter(v => !isOpenVisit(v.status)), [all])
  const visits = useMemo(() => {
    const list = all.filter(v => isOpenVisit(v.status))
    if (!order) return list
    const byId = new Map(list.map(v => [v.id, v]))
    return [...order.map(id => byId.get(id)).filter((v): v is Visit => !!v), ...list.filter(v => !order.includes(v.id))]
  }, [all, order])
  const start = startMode === 'settings' && data.settings.start_lat !== null && data.settings.start_lng !== null ? { lat: data.settings.start_lat, lng: data.settings.start_lng } : startMode === 'here' ? here : null
  const located = visits.filter(v => v.location)
  const pins: MapPin[] = [...rest.filter(v => v.location), ...located].map(v => ({
    id: v.id, lat: v.location!.lat, lng: v.location!.lng, color: PIN_COLOR[v.status], label: contactLabel(v.contact, '—'), number: isOpenVisit(v.status) ? visits.indexOf(v) + 1 : undefined,
  }))
  const line: [number, number][] = [...(start ? [[start.lat, start.lng] as [number, number]] : []), ...located.map(v => [v.location!.lat, v.location!.lng] as [number, number])]
  const currentKm = useMemo(() => {
    let km = 0
    for (let i = 1; i < line.length; i++) { const r = planRoute(null, [{ id: 'a', lat: line[i - 1][0], lng: line[i - 1][1] }, { id: 'b', lat: line[i][0], lng: line[i][1] }]); km += r.km }
    return Math.round(km * 10) / 10
  }, [line])
  const optimize = () => {
    const r = planRoute(start, located.map(v => ({ id: v.id, lat: v.location!.lat, lng: v.location!.lng })))
    setOrder([...r.order, ...visits.filter(v => !v.location).map(v => v.id)])
    toast.success(t('optimized', { km: fmtNumber(Math.round(r.km * 10) / 10) }))
  }
  const useHere = () => navigator.geolocation?.getCurrentPosition(p => { setHere({ lat: p.coords.latitude, lng: p.coords.longitude }); setStartMode('here') }, () => toast.error(t('geo_denied')), { enableHighAccuracy: true, timeout: 10000 })
  const move = (i: number, d: -1 | 1) => { const ids = visits.map(v => v.id); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; setOrder(ids) }
  const saveOrder = useMutation(() => axios.post('/api/field/visits/route', { order: visits.map(v => v.id) }), {
    onSuccess: () => { toast.success(t('order_saved')); setOrder(null); qc.invalidateQueries('field-visits') }, onError: e => { toast.error(errText(e)) },
  })
  const summary = (v: Visit) => (
    <button type="button" className="min-w-0 flex-1 text-start" onClick={() => setOpen(v.id)}>
      <p className="truncate text-sm font-medium text-ink" dir="auto">{contactLabel(v.contact, '—')}</p>
      <p className="truncate text-xs text-muted" dir="auto">{v.location?.address || (!v.location ? t('no_point') : '')}</p>
      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
        <Badge size="sm" tone={STATUS_TONE[v.status]}>{t(`status_${v.status}`)}</Badge>
        {v.checkin_at && <span>{fmtTime(v.checkin_at)}{v.checkout_at ? `–${fmtTime(v.checkout_at)}` : ''}</span>}
        {v.checkin_distance_m !== null && v.checkin_distance_m > data.settings.checkin_radius_m && <ExclamationTriangleIcon className="h-3.5 w-3.5 text-warning" aria-label={t('far', { m: fmtNumber(v.checkin_distance_m) })} />}
        {v.photos.length > 0 && <span className="flex items-center gap-0.5"><PhotoIcon className="h-3.5 w-3.5" aria-hidden="true" />{fmtNumber(v.photos.length)}</span>}
      </p>
    </button>
  )
  const legs = chunkRoute(located.map(v => v.location!))
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('route_date')}><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
        {data.is_manager && (
          <Field label={t('route_rep')}>
            <Select value={rep} onChange={e => setRep(e.target.value)} options={[{ value: 'me', label: tc('you') }, { value: 'all', label: tc('everyone') }, ...data.people.filter(p => p.id !== data.me).map(p => ({ value: p.id, label: p.name }))]} />
          </Field>
        )}
        <Field label={t('start_from')}>
          <Select value={startMode} onChange={e => { const v = e.target.value as typeof startMode; if (v === 'here') useHere(); else setStartMode(v) }}
            options={[...(data.settings.start_lat !== null ? [{ value: 'settings', label: data.settings.start_label || t('start_settings') }] : []), { value: 'here', label: t('start_here') }, { value: 'first', label: t('start_first') }]} />
        </Field>
        <div className="flex flex-wrap gap-2 sm:ms-auto">
          {canEdit && <Button variant="secondary" icon={SparklesIcon} disabled={located.length < 2} onClick={optimize}>{t('optimize')}</Button>}
          {canEdit && order && <Button icon={ArrowsUpDownIcon} loading={saveOrder.isLoading} onClick={() => saveOrder.mutate()}>{t('save_order')}</Button>}
        </div>
      </div>
      {q.isLoading ? <Card><Skeleton lines={6} /></Card> : q.isError ? <Card><LoadError onRetry={() => q.refetch()} /></Card> : !all.length ? (
        <Card padding="lg"><EmptyState icon={CalendarDaysIcon} title={t('visits_empty')} description={t('visits_empty_desc')} /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[400px_minmax(0,1fr)]">
          <Card padding="none" className="flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3 text-sm">
              <span className="text-muted">{visits.length ? t('total_km', { km: fmtNumber(currentKm) }) : t('route_done')}</span>
              {legs.length > 0 && located.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {legs.map((leg, i) => (
                    <Button key={i} size="xs" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={mapsDirectionsUrl(i === 0 ? start : null, leg)} target="_blank" rel="noopener">
                      {legs.length > 1 ? t('open_maps_part', { n: fmtNumber(i + 1) }) : t('open_maps')}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            <ol className="divide-y divide-line-soft">
              {visits.map((v, i) => (
                <li key={v.id} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-chip text-xs font-bold text-brand-ink">{fmtNumber(i + 1)}</span>
                  {summary(v)}
                  {canEdit && v.can_edit && <div className="flex flex-col">
                    <button type="button" aria-label="↑" className="rounded p-1 text-muted hover:bg-surface-3 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)}><ChevronUpIcon className="h-4 w-4" aria-hidden="true" /></button>
                    <button type="button" aria-label="↓" className="rounded p-1 text-muted hover:bg-surface-3 disabled:opacity-30" disabled={i === visits.length - 1} onClick={() => move(i, 1)}><ChevronDownIcon className="h-4 w-4" aria-hidden="true" /></button>
                  </div>}
                </li>
              ))}
            </ol>
            {rest.length > 0 && (
              <>
                <p className="border-t border-line-soft bg-surface-2 px-4 py-2 text-xs font-medium text-muted">{t('route_rest')}</p>
                <ul className="divide-y divide-line-soft">{rest.map(v => <li key={v.id} className="flex items-start gap-3 px-4 py-3">{summary(v)}</li>)}</ul>
              </>
            )}
          </Card>
          <Card padding="none" className="overflow-hidden">
            <LeafletMap className="h-[420px] w-full lg:h-[600px]" pins={pins} tiles={data.tiles} route={line} start={start} ariaLabel={t('tab_route')} dir={dir}
              fitKey={`${date}|${rep}|${all.length}`} onPinClick={id => setOpen(id)} />
          </Card>
        </div>
      )}
      <VisitModal visitId={open} onClose={() => setOpen(null)} radius={data.settings.checkin_radius_m} />
    </div>
  )
}

function MapScreen() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const canEdit = usePermissions().can('field_team', 'edit')
  const tab = router.query.tab === 'route' ? 'route' : 'map'
  const [settings, setSettings] = useState(false)
  const [place, setPlace] = useState(false)
  const q = useQuery<MapData>('field-map', () => axios.get('/api/field/map').then(r => r.data), { staleTime: 30_000 })
  const data = q.data
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
        actions={data ? (
          <div className="flex flex-wrap gap-2">
            {canEdit && <Button variant="secondary" icon={PlusIcon} onClick={() => setPlace(true)}>{t('place')}</Button>}
            {data.is_manager && <Button variant="secondary" icon={AdjustmentsHorizontalIcon} onClick={() => setSettings(true)}>{t('settings')}</Button>}
          </div>
        ) : null}>
        <Tabs idPrefix="field-map" aria-label={t('title')} value={tab} onChange={id => router.replace({ query: { ...router.query, tab: id } }, undefined, { shallow: true })}
          tabs={[{ id: 'map', label: t('tab_map'), icon: MapIcon }, { id: 'route', label: t('tab_route'), icon: CalendarDaysIcon }]} />
      </PageHeader>
      {q.isLoading ? <Card><Skeleton className="h-[480px]" /></Card> : q.isError || !data ? <Card><LoadError onRetry={() => q.refetch()} /></Card>
        : tab === 'map' ? <MapTab data={data} canEdit={canEdit} /> : <RouteTab data={data} canEdit={canEdit} />}
      {data && <SettingsModal open={settings} onClose={() => setSettings(false)} data={data} />}
      <PlaceModal open={place} onClose={() => setPlace(false)} />
    </div>
  )
}

export default function FieldMapPage() {
  const { t } = useT(messages)
  return (
    <DashboardLayout title={t('page_title')}>
      <FieldGate feature="map">{() => <MapScreen />}</FieldGate>
    </DashboardLayout>
  )
}
