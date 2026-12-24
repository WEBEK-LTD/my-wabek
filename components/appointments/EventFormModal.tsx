// Create / edit form for a CRM event (dashboard events pages).
import { useEffect, useState } from 'react'
import { CalendarDaysIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Switch, Textarea } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/events'
import common from '@/locales/dashboard/appointments/common'
import { isCurrencyCode } from '@/lib/currencies'
import { fromZoneInput, toZoneInput } from './time'

export interface EventRecord {
  id: string; slug: string; title: string; description: string | null; venue: string | null; cover_url: string | null
  starts_at: string; ends_at: string | null; capacity: number | null; price: number; currency: string
  is_published: boolean; registration_open: boolean; url: string
}

interface Form {
  title: string; description: string; venue: string; starts_at: string; ends_at: string; capacity: string
  price: string; currency: string; cover_url: string; is_published: boolean; registration_open: boolean
}

function initial(ev: EventRecord | null, currency: string, tz: string): Form {
  return {
    title: ev?.title || '', description: ev?.description || '', venue: ev?.venue || '',
    starts_at: toZoneInput(ev?.starts_at, tz), ends_at: toZoneInput(ev?.ends_at, tz),
    capacity: ev?.capacity ? String(ev.capacity) : '', price: ev ? String(ev.price || 0) : '0',
    currency: ev?.currency || currency || 'USD', cover_url: ev?.cover_url || '',
    is_published: ev ? ev.is_published : true, registration_open: ev ? ev.registration_open : true,
  }
}

/** `tz` = the business's time zone: what is typed here is what guests read on the page, the ticket and WhatsApp. */
export function EventFormModal({ open, onClose, event, defaultCurrency, tz, saving, onSave }: {
  open: boolean; onClose: () => void; event: EventRecord | null; defaultCurrency: string; tz: string; saving: boolean
  onSave: (body: Record<string, unknown>) => void
}) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [f, setF] = useState<Form>(() => initial(event, defaultCurrency, tz))
  // The page reloads its data by itself: only opening the dialog fills the form.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setF(initial(event, defaultCurrency, tz)) }, [open])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(x => ({ ...x, [k]: v }))

  const startOk = !!fromZoneInput(f.starts_at, tz)
  const endOk = !f.ends_at || (startOk && f.ends_at > f.starts_at)
  const capOk = !f.capacity || (/^\d+$/.test(f.capacity) && +f.capacity >= 1)
  const priceOk = f.price === '' || (Number.isFinite(Number(f.price)) && Number(f.price) >= 0)
  const curOk = isCurrencyCode(f.currency)
  const coverOk = !f.cover_url || /^https:\/\/\S+$/i.test(f.cover_url)
  const valid = f.title.trim() && startOk && endOk && capOk && priceOk && curOk && coverOk

  // A time nobody touched keeps its exact moment.
  const moment = (v: string, old: string | null | undefined) => (old && v === toZoneInput(old, tz) ? old : fromZoneInput(v, tz))
  const submit = () => onSave({
    title: f.title.trim(), description: f.description, venue: f.venue, starts_at: moment(f.starts_at, event?.starts_at),
    ends_at: moment(f.ends_at, event?.ends_at), capacity: f.capacity ? +f.capacity : null, price: Number(f.price || 0),
    currency: f.currency.toUpperCase(), cover_url: f.cover_url, is_published: f.is_published, registration_open: f.registration_open,
  })

  return (
    <Modal open={open} onClose={onClose} size="lg" icon={CalendarDaysIcon} title={event ? t('edit_event') : t('new_event')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="event-form" loading={saving} disabled={!valid}>{tc('save')}</Button></>}>
      <form id="event-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); if (valid) submit() }}>
        <Field label={t('f_title')} required className="sm:col-span-2">
          <Input value={f.title} maxLength={160} placeholder={t('f_title_ph')} autoFocus onChange={e => set('title', e.target.value)} />
        </Field>
        <Field label={t('f_description')} className="sm:col-span-2">
          <Textarea rows={4} maxLength={5000} value={f.description} onChange={e => set('description', e.target.value)} />
        </Field>
        <Field label={t('f_venue')} className="sm:col-span-2">
          <Input value={f.venue} maxLength={300} placeholder={t('f_venue_ph')} onChange={e => set('venue', e.target.value)} />
        </Field>
        <Field label={t('f_starts')} hint={t('f_tz', { tz })} required>
          <Input type="datetime-local" dir="ltr" value={f.starts_at} onChange={e => set('starts_at', e.target.value)} />
        </Field>
        <Field label={t('f_ends')} hint={t('f_tz', { tz })} error={!endOk ? tc('err_invalid_time') : undefined}>
          <Input type="datetime-local" dir="ltr" value={f.ends_at} min={f.starts_at || undefined} onChange={e => set('ends_at', e.target.value)} />
        </Field>
        <Field label={t('f_capacity')} hint={t('f_capacity_hint')} error={!capOk ? tc('err_invalid_fields') : undefined}>
          <Input type="number" inputMode="numeric" min={1} value={f.capacity} onChange={e => set('capacity', e.target.value)} />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
          <Field label={t('f_price')} error={!priceOk ? tc('err_invalid_fields') : undefined}>
            <Input type="number" inputMode="decimal" min={0} step="0.01" value={f.price} onChange={e => set('price', e.target.value)} />
          </Field>
          <Field label={t('f_currency')} error={!curOk ? tc('err_field') : undefined}>
            <Input value={f.currency} maxLength={3} dir="ltr" className="font-mono uppercase" onChange={e => set('currency', e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} />
          </Field>
        </div>
        <p className="-mt-2 text-xs text-muted sm:col-span-2">{t('f_price_hint')}</p>
        <Field label={t('f_cover')} hint={t('f_cover_hint')} error={!coverOk ? tc('err_invalid_fields') : undefined} className="sm:col-span-2">
          <Input type="url" dir="ltr" value={f.cover_url} placeholder="https://" onChange={e => set('cover_url', e.target.value.trim())} />
        </Field>
        <div className="flex flex-col gap-3 rounded-card bg-surface-2 p-4 sm:col-span-2">
          <Switch checked={f.is_published} onChange={v => set('is_published', v)} label={t('f_published')} description={t('f_published_desc')} />
          <Switch checked={f.registration_open} onChange={v => set('registration_open', v)} label={t('f_reg_open')} description={t('f_reg_open_desc')} />
        </div>
      </form>
    </Modal>
  )
}

export default EventFormModal
