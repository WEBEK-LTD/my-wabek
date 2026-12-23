// Warranties & maintenance — shared types, badges and form modals (#80).
import { useEffect, useState } from 'react'
import axios from 'axios'
import { useQuery } from 'react-query'
import { MagnifyingGlassIcon, ShieldCheckIcon, UserIcon, WrenchScrewdriverIcon, QrCodeIcon } from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, Checkbox, Field, Input, Modal, Select, Switch, Textarea, Tabs, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/warranties'
import commonA from '@/locales/dashboard/common-a'
import { addDays, daysBetween, expiryFromMonths, type MaintenanceState, type WarrantyState } from '@/lib/crm-support/warranty-dates'
import type { Tone } from '@/components/ui/utils'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'
import { useCustomerSearch } from '../useCustomerSearch'

export interface ContactRef { id: string; name: string | null; phone: string }
export interface Warranty {
  id: string
  contact_id: string
  product_name: string
  serial_number: string | null
  purchase_date: string | null
  starts_on: string
  expires_on: string
  status: 'active' | 'void'
  source: 'dashboard' | 'qr' | 'api'
  remind_days_before: number
  reminder_sent_at: string | null
  reminder_error?: string | null
  /** Empty after a failure: it is not tried again by itself. */
  reminder_retry_at?: string | null
  notes: string | null
  state: WarrantyState
  contacts?: ContactRef | ContactRef[] | null
}
export interface MaintenancePlan {
  id: string
  contact_id: string
  warranty_id: string | null
  title: string
  interval_months: number
  next_due_on: string
  last_done_on: string | null
  ends_on: string | null
  remind_days_before: number
  reminder_sent_for?: string | null
  reminder_error?: string | null
  reminder_retry_at?: string | null
  is_active: boolean
  notes: string | null
  state: MaintenanceState
  contacts?: ContactRef | ContactRef[] | null
}
export interface RegPage {
  id: string
  slug: string
  title: string
  product_name: string
  warranty_months: number
  ask_serial: boolean
  /** 'validated': only the printed serials register, so the page always asks for one. */
  serial_mode?: string
  /** Printed labels that open this page. */
  labels: number
  welcome_message: string | null
  instance_id: string | null
  tag: string | null
  is_active: boolean
  registrations: number
}

export const contactOf = (r: { contacts?: ContactRef | ContactRef[] | null }): ContactRef | null =>
  (Array.isArray(r.contacts) ? r.contacts[0] : r.contacts) || null

const W_TONE: Record<WarrantyState, Tone> = { active: 'success', expiring: 'warning', expired: 'danger', void: 'neutral' }
const M_TONE: Record<MaintenanceState, Tone> = { scheduled: 'brand', due_soon: 'warning', overdue: 'danger', ended: 'neutral', paused: 'neutral' }

/** "2026-12-10" → Date at local noon (no time-zone day shift when formatting). */
export const dateOnly = (iso: string) => new Date(`${iso}T12:00:00`)

export function WarrantyBadge({ state }: { state: WarrantyState }) {
  const { t } = useT(messages)
  return <Badge size="sm" tone={W_TONE[state]} dot>{t(`st_${state}` as 'st_active')}</Badge>
}
export function MaintenanceBadge({ state }: { state: MaintenanceState }) {
  const { t } = useT(messages)
  return <Badge size="sm" tone={M_TONE[state]} dot>{t(`ms_${state}` as 'ms_scheduled')}</Badge>
}

/** "45 days left" / "Ends today" / "Ended 3 Jan 2027". */
export function useCoverageText() {
  const { t, fmtNumber, fmtDate } = useT(messages)
  return (w: Pick<Warranty, 'expires_on' | 'state'>, today: string) => {
    const left = daysBetween(today, w.expires_on)
    if (w.state === 'void') return t('until', { date: fmtDate(dateOnly(w.expires_on)) })
    if (left < 0) return t('expired_ago', { date: fmtDate(dateOnly(w.expires_on)) })
    if (left === 0) return t('expires_today')
    return t('days_left', { n: fmtNumber(left) })
  }
}

// ── Contact picker ───────────────────────────────────────────────────────────
export function ContactPicker({ value, onChange }: { value: ContactRef | null; onChange: (c: ContactRef | null) => void }) {
  const { t } = useT(messages)
  const [q, setQ] = useState('')
  const { active, hits, isFetching, problem } = useCustomerSearch(value ? '' : q, 1)

  if (value) {
    return (
      <div className="flex items-center gap-3 rounded-btn border border-line bg-surface-2 px-3 py-2">
        <Avatar name={contactLabel(value)} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">{contactLabel(value, '—')}</span>
          <span className="block text-xs text-muted" dir="ltr">{phoneText(value.phone)}</span>
        </span>
        <Button type="button" size="xs" variant="ghost" onClick={() => onChange(null)}>{t('f_contact_change')}</Button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Input icon={MagnifyingGlassIcon} value={q} placeholder={t('f_contact_ph')} onChange={e => setQ(e.target.value)} autoFocus aria-label={t('f_contact')} />
      {active && (
        <ul className="max-h-52 overflow-y-auto rounded-btn border border-line bg-surface" role="listbox" aria-label={t('f_contact')}>
          {problem ? (
            <li className="px-3 py-3 text-sm text-danger" role="alert">{problem}</li>
          ) : hits.length === 0 && !isFetching ? (
            <li className="px-3 py-3 text-sm text-muted">{t('f_contact_none')}</li>
          ) : hits.map(c => (
            <li key={c.id}>
              <button type="button" role="option" aria-selected={false} onClick={() => onChange({ id: c.id, name: c.name, phone: c.phone })}
                className="flex w-full items-center gap-3 px-3 py-2 text-start transition hover:bg-surface-2">
                <Avatar name={contactLabel(c)} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{contactLabel(c, '—')}</span>
                  <span className="block text-xs text-muted" dir="ltr">{phoneText(c.phone)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const REMIND_DAYS = [0, 7, 14, 30, 60, 90]
const LENGTHS = [3, 6, 12, 18, 24, 36, 60]

// ── Warranty form ────────────────────────────────────────────────────────────
export interface WarrantyFormValue {
  contact: ContactRef | null
  product_name: string
  serial_number: string
  purchase_date: string
  starts_on: string
  mode: 'months' | 'date'
  months: number
  expires_on: string
  remind_days_before: number
  notes: string
  void: boolean
}

export function warrantyBody(v: WarrantyFormValue) {
  return {
    contact_id: v.contact?.id,
    product_name: v.product_name.trim(),
    serial_number: v.serial_number.trim() || null,
    purchase_date: v.purchase_date || null,
    starts_on: v.starts_on,
    ...(v.mode === 'months' ? { months: v.months } : { expires_on: v.expires_on }),
    remind_days_before: v.remind_days_before,
    notes: v.notes.trim() || null,
    status: v.void ? 'void' : 'active',
  }
}

export function WarrantyFormModal({ open, initial, fixedContact, today, saving, onClose, onSave, editing }: {
  open: boolean; initial?: Warranty | null; fixedContact?: ContactRef | null; today: string; saving: boolean; editing?: boolean
  onClose: () => void; onSave: (v: WarrantyFormValue) => void
}) {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const { t: ta } = useT(commonA)
  const make = (): WarrantyFormValue => ({
    contact: fixedContact || (initial ? contactOf(initial) : null),
    product_name: initial?.product_name || '',
    serial_number: initial?.serial_number || '',
    purchase_date: initial?.purchase_date || '',
    starts_on: initial?.starts_on || today,
    mode: initial ? 'date' : 'months',
    months: 12,
    expires_on: initial?.expires_on || expiryFromMonths(today, 12),
    remind_days_before: initial?.remind_days_before ?? 30,
    notes: initial?.notes || '',
    void: initial?.status === 'void',
  })
  const [v, setV] = useState<WarrantyFormValue>(make)
  useEffect(() => { if (open) setV(make()) }, [open, initial?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof WarrantyFormValue>(k: K, val: WarrantyFormValue[K]) => setV(s => ({ ...s, [k]: val }))
  const end = v.mode === 'months' && v.starts_on ? expiryFromMonths(v.starts_on, v.months) : v.expires_on
  const valid = !!v.contact && !!v.product_name.trim() && !!v.starts_on && !!end && end >= v.starts_on

  return (
    <Modal open={open} onClose={onClose} icon={ShieldCheckIcon} size="lg" title={editing ? t('edit_warranty') : t('new_warranty')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{ta('cancel')}</Button>
        <Button loading={saving} disabled={!valid} onClick={() => onSave({ ...v, expires_on: end })}>{ta('save')}</Button>
      </>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); if (valid) onSave({ ...v, expires_on: end }) }}>
        {!fixedContact && (
          <div className="sm:col-span-2">
            <Field label={t('f_contact')} required><ContactPicker value={v.contact} onChange={c => set('contact', c)} /></Field>
          </div>
        )}
        <Field label={t('f_product')} required>
          <Input value={v.product_name} maxLength={160} placeholder={t('f_product_ph')} onChange={e => set('product_name', e.target.value)} dir="auto" />
        </Field>
        <Field label={t('f_serial')}>
          <Input value={v.serial_number} maxLength={120} onChange={e => set('serial_number', e.target.value)} dir="ltr" />
        </Field>
        <Field label={t('f_purchase')}>
          <Input type="date" value={v.purchase_date} max={addDays(today, 1)}
            onChange={e => setV(s => ({ ...s, purchase_date: e.target.value, starts_on: !initial && e.target.value ? e.target.value : s.starts_on }))} />
        </Field>
        <Field label={t('f_starts')} required>
          <Input type="date" value={v.starts_on} onChange={e => set('starts_on', e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t('f_length')}>
            <div className="flex flex-col gap-2">
              <Tabs variant="segmented" size="sm" value={v.mode} onChange={id => set('mode', id as 'months' | 'date')} idPrefix="w-len" aria-label={t('f_length')}
                tabs={[{ id: 'months', label: t('f_preset') }, { id: 'date', label: t('f_custom_end') }]} />
              {v.mode === 'months' ? (
                <div className="flex flex-wrap gap-1.5">
                  {LENGTHS.map(m => (
                    <button key={m} type="button" onClick={() => set('months', m)} aria-pressed={v.months === m}
                      className={cn('rounded-full border px-3 py-1 text-xs font-medium transition', v.months === m ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line text-body hover:border-line-strong')}>
                      {t('f_months', { n: fmtNumber(m) })}
                    </button>
                  ))}
                </div>
              ) : (
                <Input type="date" value={v.expires_on} min={v.starts_on} onChange={e => set('expires_on', e.target.value)} aria-label={t('f_expires')} />
              )}
              {end && <p className="text-xs text-muted">{t('f_expires')}: <span className="font-medium text-ink">{fmtDate(dateOnly(end))}</span></p>}
            </div>
          </Field>
        </div>
        <Field label={t('f_remind')} hint={t('f_remind_hint')}>
          <Select value={v.remind_days_before} onChange={e => set('remind_days_before', Number(e.target.value))}
            options={REMIND_DAYS.map(n => ({ value: n, label: n ? t('f_remind_days', { n: fmtNumber(n) }) : t('f_remind_none') }))} />
        </Field>
        <Field label={t('f_notes')}>
          <Textarea rows={2} value={v.notes} maxLength={2000} onChange={e => set('notes', e.target.value)} dir="auto" />
        </Field>
        {editing && (
          <div className="sm:col-span-2">
            <Checkbox label={t('f_status_void')} checked={v.void} onChange={e => set('void', e.target.checked)} />
          </div>
        )}
      </form>
    </Modal>
  )
}

// ── Maintenance form ─────────────────────────────────────────────────────────
export interface MaintenanceFormValue {
  contact: ContactRef | null
  title: string
  interval_months: number
  next_due_on: string
  ends_on: string
  remind_days_before: number
  warranty_id: string
  notes: string
  is_active: boolean
}

export function maintenanceBody(v: MaintenanceFormValue) {
  return {
    contact_id: v.contact?.id, title: v.title.trim(), interval_months: v.interval_months, next_due_on: v.next_due_on,
    ends_on: v.ends_on || null, remind_days_before: v.remind_days_before, warranty_id: v.warranty_id || null,
    notes: v.notes.trim() || null, is_active: v.is_active,
  }
}

export function MaintenanceFormModal({ open, initial, fixedContact, today, saving, onClose, onSave }: {
  open: boolean; initial?: MaintenancePlan | null; fixedContact?: ContactRef | null; today: string; saving: boolean
  onClose: () => void; onSave: (v: MaintenanceFormValue) => void
}) {
  const { t, fmtNumber } = useT(messages)
  const { t: ta } = useT(commonA)
  const make = (): MaintenanceFormValue => ({
    contact: fixedContact || (initial ? contactOf(initial) : null),
    title: initial?.title || '',
    interval_months: initial?.interval_months || 6,
    next_due_on: initial?.next_due_on || addDays(today, 30),
    ends_on: initial?.ends_on || '',
    remind_days_before: initial?.remind_days_before ?? 7,
    warranty_id: initial?.warranty_id || '',
    notes: initial?.notes || '',
    is_active: initial?.is_active ?? true,
  })
  const [v, setV] = useState<MaintenanceFormValue>(make)
  useEffect(() => { if (open) setV(make()) }, [open, initial?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof MaintenanceFormValue>(k: K, val: MaintenanceFormValue[K]) => setV(s => ({ ...s, [k]: val }))
  const valid = !!v.contact && !!v.title.trim() && !!v.next_due_on
  const contactId = v.contact?.id
  const { data: linkable = [] } = useQuery(['crm-warranties', contactId], () => axios.get('/api/crm/warranties', { params: { contact_id: contactId } }).then(r => r.data), {
    enabled: open && !!contactId, retry: false, select: (d: { warranties: Warranty[] }) => d.warranties,
  })

  return (
    <Modal open={open} onClose={onClose} icon={WrenchScrewdriverIcon} size="lg" title={initial ? t('edit_plan') : t('new_plan')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{ta('cancel')}</Button>
        <Button loading={saving} disabled={!valid} onClick={() => onSave(v)}>{ta('save')}</Button>
      </>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); if (valid) onSave(v) }}>
        {!fixedContact && (
          <div className="sm:col-span-2">
            <Field label={t('f_contact')} required><ContactPicker value={v.contact} onChange={c => setV(s => ({ ...s, contact: c, warranty_id: '' }))} /></Field>
          </div>
        )}
        <div className="sm:col-span-2">
          <Field label={t('f_title')} required>
            <Input value={v.title} maxLength={160} placeholder={t('f_title_ph')} onChange={e => set('title', e.target.value)} dir="auto" />
          </Field>
        </div>
        <Field label={t('f_interval')}>
          <Select value={v.interval_months} onChange={e => set('interval_months', Number(e.target.value))}
            options={[1, 2, 3, 4, 6, 12, 24].map(n => ({ value: n, label: t('f_months', { n: fmtNumber(n) }) }))} />
        </Field>
        <Field label={t('f_next_due')} required>
          <Input type="date" value={v.next_due_on} onChange={e => set('next_due_on', e.target.value)} />
        </Field>
        <Field label={t('f_ends')}>
          <Input type="date" value={v.ends_on} min={v.next_due_on} onChange={e => set('ends_on', e.target.value)} />
        </Field>
        <Field label={t('f_remind')} hint={t('f_m_remind_hint')}>
          <Select value={v.remind_days_before} onChange={e => set('remind_days_before', Number(e.target.value))}
            options={[0, 1, 3, 7, 14, 30].map(n => ({ value: n, label: n ? t('f_remind_days', { n: fmtNumber(n) }) : t('f_remind_none') }))} />
        </Field>
        {linkable.length > 0 && (
          <div className="sm:col-span-2">
            <Field label={t('f_linked_warranty')}>
              <Select value={v.warranty_id} onChange={e => set('warranty_id', e.target.value)}
                options={[{ value: '', label: t('f_none') }, ...linkable.map(w => ({ value: w.id, label: w.product_name }))]} />
            </Field>
          </div>
        )}
        <div className="sm:col-span-2">
          <Field label={t('f_notes')}>
            <Textarea rows={2} value={v.notes} maxLength={2000} onChange={e => set('notes', e.target.value)} dir="auto" />
          </Field>
        </div>
        {initial && (
          <div className="sm:col-span-2">
            <Switch checked={v.is_active} onChange={c => set('is_active', c)} label={v.is_active ? t('active') : t('ms_paused')} />
          </div>
        )}
      </form>
    </Modal>
  )
}

// ── Registration page form ───────────────────────────────────────────────────
export interface PageFormValue {
  slug: string; title: string; product_name: string; warranty_months: number; ask_serial: boolean
  welcome_message: string; instance_id: string; tag: string; is_active: boolean
}

export function PageFormModal({ open, initial, instances, baseUrl, saving, slugError, onClose, onSave }: {
  open: boolean; initial?: RegPage | null; instances: { id: string; label: string }[]; baseUrl: string; saving: boolean; slugError?: string | null
  onClose: () => void; onSave: (v: PageFormValue) => void
}) {
  const { t, fmtNumber } = useT(messages)
  const { t: ta } = useT(commonA)
  const make = (): PageFormValue => ({
    slug: initial?.slug || '', title: initial?.title || '', product_name: initial?.product_name || '',
    warranty_months: initial?.warranty_months || 12, ask_serial: initial?.ask_serial ?? true,
    welcome_message: initial?.welcome_message || '', instance_id: initial?.instance_id || '', tag: initial?.tag || '',
    is_active: initial?.is_active ?? true,
  })
  const [v, setV] = useState<PageFormValue>(make)
  const [slugTouched, setSlugTouched] = useState(false)
  useEffect(() => { if (open) { setV(make()); setSlugTouched(!!initial) } }, [open, initial?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = <K extends keyof PageFormValue>(k: K, val: PageFormValue[K]) => setV(s => ({ ...s, [k]: val }))
  const autoSlug = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  const validated = initial?.serial_mode === 'validated'
  const slugOk = /^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/.test(v.slug)
  const valid = slugOk && !!v.title.trim() && !!v.product_name.trim()

  return (
    <Modal open={open} onClose={onClose} icon={QrCodeIcon} size="lg" title={initial ? t('edit_page') : t('new_page')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{ta('cancel')}</Button>
        <Button loading={saving} disabled={!valid} onClick={() => onSave(v)}>{ta('save')}</Button>
      </>}>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); if (valid) onSave(v) }}>
        <Field label={t('f_page_product')} required>
          <Input value={v.product_name} maxLength={160} placeholder={t('f_product_ph')} dir="auto"
            onChange={e => { const p = e.target.value; setV(s => ({ ...s, product_name: p, slug: slugTouched ? s.slug : autoSlug(p) })) }} />
        </Field>
        <Field label={t('f_page_title')} required>
          <Input value={v.title} maxLength={120} placeholder={t('f_page_title_ph')} onChange={e => set('title', e.target.value)} dir="auto" />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t('f_slug')} hint={initial && v.slug !== initial.slug ? t('f_slug_old') : t('f_slug_hint')} error={slugError || (v.slug && !slugOk ? t('f_slug_hint') : undefined)} required>
            <div dir="ltr">
              <Input value={v.slug} maxLength={60} className="font-mono" startAdornment={<span className="whitespace-nowrap text-xs text-muted">{baseUrl.replace(/^https?:\/\//, '')}</span>}
                onChange={e => { setSlugTouched(true); set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')) }} />
            </div>
          </Field>
        </div>
        <Field label={t('f_page_months')}>
          <Select value={v.warranty_months} onChange={e => set('warranty_months', Number(e.target.value))}
            options={LENGTHS.map(n => ({ value: n, label: t('f_months', { n: fmtNumber(n) }) }))} />
        </Field>
        <Field label={t('f_tag')}>
          <Input value={v.tag} maxLength={50} placeholder={t('f_tag_ph')} onChange={e => set('tag', e.target.value)} dir="auto" />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t('f_welcome')} hint={t('f_welcome_hint')}>
            <Textarea rows={3} value={v.welcome_message} maxLength={1000} placeholder={t('f_welcome_ph')} onChange={e => set('welcome_message', e.target.value)} dir="auto" />
          </Field>
        </div>
        {instances.length > 1 && (
          <div className="sm:col-span-2">
            <Field label={t('f_instance')}>
              <Select value={v.instance_id} onChange={e => set('instance_id', e.target.value)}
                options={[{ value: '', label: '—' }, ...instances.map(i => ({ value: i.id, label: i.label }))]} />
            </Field>
          </div>
        )}
        <div className="flex flex-col gap-3 sm:col-span-2">
          <Switch checked={v.ask_serial || validated} disabled={validated} onChange={c => set('ask_serial', c)} label={t('f_ask_serial')} description={validated ? t('f_ask_serial_on') : undefined} />
          {initial && <Switch checked={v.is_active} onChange={c => set('is_active', c)} label={t('f_page_active')} />}
        </div>
      </form>
    </Modal>
  )
}

export function ContactLine({ c }: { c: ContactRef | null }) {
  if (!c) return null
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted">
      <UserIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{contactLabel(c, '—')}</span>
    </span>
  )
}
