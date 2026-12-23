import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BanknotesIcon, BellAlertIcon, ChatBubbleLeftRightIcon, ClipboardDocumentIcon, ClockIcon, GlobeAltIcon, QueueListIcon, ShieldCheckIcon, XMarkIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, Field, Input, PageHeader, Select, Skeleton, Switch, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/settings'
import cal from '@/locales/dashboard/appointments/calendar'
import common from '@/locales/dashboard/appointments/common'
import { splitKeywords } from '@/lib/appointments/core'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { apiFields, SchedulingGate, TimeZoneHint, useApiErrorText, type SchedulingOverview } from '@/components/appointments/SchedulingGate'
import { AppointmentsTabs } from '@/components/appointments/AppointmentsTabs'
import { ColorPicker } from '@/components/appointments/ColorPicker'

type S = Record<string, any>
const CURRENCIES = ['USD', 'EUR', 'GBP', 'SAR', 'AED', 'QAR', 'KWD', 'BHD', 'OMR', 'EGP', 'JOD', 'MAD', 'DZD', 'TND', 'TRY', 'IQD', 'LBP']
// What the Stripe buttons change: the rest of the form keeps its unsaved values.
const STRIPE_FIELDS = ['stripe_configured', 'stripe_key_last4', 'stripe_webhook_configured', 'payments_ready']
const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone } catch { return undefined } }
const OFFSET_CHOICES = [15, 30, 60, 120, 180, 360, 720, 1440, 2880, 4320]

function timeZones(): string[] {
  try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') || [] } catch { return [] }
}

function Section({ id, icon, title, desc, children, aside }: { id?: string; icon: React.ElementType; title: string; desc?: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <Card padding="none" id={id} className="scroll-mt-24">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={icon} title={title} subtitle={desc} action={aside} />
      <div className="flex flex-col gap-4 px-5 pb-6 pt-4 sm:px-6">{children}</div>
    </Card>
  )
}

function SettingsForm({ o }: { o: SchedulingOverview }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useApiErrorText()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('appointments', 'edit')
  const q = useQuery<{ settings: S; stripe_webhook_url: string | null }>('appt-settings', () => axios.get('/api/appointments/settings', { params: { tz: browserTz() } }).then(r => r.data))
  const [f, setF] = useState<S | null>(null)
  const [keywords, setKeywords] = useState('')
  const [stripe, setStripe] = useState({ secret: '', webhook: '' })
  const [bad, setBad] = useState<string[]>([])
  const fill = (s: S) => { setF(s); setKeywords((s.wa_keywords || []).join(', ')); setBad([]) }
  // New data fills the form only while nobody has typed anything.
  const dirtyRef = useRef(false)
  useEffect(() => { if (q.data?.settings && !dirtyRef.current) fill(q.data.settings) }, [q.data])
  const loaded = !!f
  useEffect(() => { if (loaded && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView() }, [loaded])
  const tzs = useMemo(() => timeZones(), [])
  const set = (k: string, v: unknown) => { setF(x => ({ ...(x || {}), [k]: v })); setBad(l => l.filter(x => x !== k)) }
  const FIELD_TEXT = ['logo_url', 'slug', 'brand_color', 'wa_template_lang', 'wa_keywords']
  const wrong = (k: string) => (!bad.includes(k) ? undefined : k === 'slug' && taken ? tc('err_slug_taken') : FIELD_TEXT.includes(k) ? t(`field_${k}` as 'field_slug') : t('field_other'))
  const [taken, setTaken] = useState(false)

  const FIELDS = ['booking_enabled', 'slug', 'business_name', 'logo_url', 'brand_color', 'intro', 'address', 'timezone', 'currency', 'slot_interval_min', 'min_notice_min', 'max_advance_days',
    'instance_id', 'wa_booking_enabled', 'message_language', 'wa_template_name', 'wa_template_lang', 'reminder_offsets_min', 'reminder_ask_confirm', 'allow_customer_cancel', 'cancel_notice_min',
    'deposit_required', 'deposit_type', 'deposit_value', 'hold_minutes', 'no_show_protection', 'no_show_threshold', 'no_show_action', 'waitlist_enabled', 'waitlist_offer_minutes']
  const kwList = splitKeywords(keywords)
  const dirty = !!f && !!q.data && (FIELDS.some(k => JSON.stringify(f[k] ?? null) !== JSON.stringify(q.data!.settings[k] ?? null)) || JSON.stringify(kwList) !== JSON.stringify(splitKeywords(q.data.settings.wa_keywords || [])))
  dirtyRef.current = dirty

  const save = useMutation(() => {
    const body: S = {}
    for (const k of FIELDS) body[k] = f![k]
    body.wa_keywords = kwList
    body.deposit_value = Number(body.deposit_value) || 0
    for (const k of ['slot_interval_min', 'min_notice_min', 'max_advance_days', 'cancel_notice_min', 'hold_minutes', 'no_show_threshold', 'waitlist_offer_minutes']) body[k] = Number(body[k])
    if (!o.access.deposits) { delete body.deposit_required }
    return axios.put('/api/appointments/settings', body).then(r => r.data)
  }, {
    onSuccess: (d: { settings: S }) => {
      fill(d.settings)
      qc.setQueryData<{ settings: S; stripe_webhook_url: string | null }>('appt-settings', old => ({ stripe_webhook_url: null, ...old, settings: d.settings }))
      qc.invalidateQueries('appointments-overview'); toast.success(t('saved'))
    },
    onError: (e: unknown) => {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      setTaken(code === 'slug_taken')
      setBad(code === 'slug_taken' ? ['slug'] : apiFields(e))
      toast.error(errText(e, t('save_failed')))
      setTimeout(() => document.querySelector('main [aria-invalid="true"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50)
    },
  })
  const saveStripe = useMutation((body: S) => axios.post('/api/appointments/settings', body).then(r => r.data), {
    onSuccess: (d: { settings: S; stripe_webhook_url?: string | null }, body) => {
      const fresh: S = Object.fromEntries(STRIPE_FIELDS.map(k => [k, d.settings[k]]))
      if (body.action === 'stripe_remove') fresh.deposit_required = d.settings.deposit_required
      setF(x => ({ ...(x || {}), ...fresh }))
      qc.setQueryData<{ settings: S; stripe_webhook_url: string | null }>('appt-settings', old => ({ stripe_webhook_url: d.stripe_webhook_url ?? old?.stripe_webhook_url ?? null, settings: d.settings }))
      qc.invalidateQueries('appointments-overview'); setStripe({ secret: '', webhook: '' }); toast.success(body.action === 'stripe_remove' ? t('stripe_removed') : t('stripe_saved'))
    },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })

  if (q.isError && !q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  if (q.isLoading || !f) return <div className="flex flex-col gap-4">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={5} /></Card>)}</div>

  const copy = (v: string) => navigator.clipboard?.writeText(v).then(() => toast.success(t('copied')))
  const bookUrl = o.booking_url
  const ro = !canEdit
  const offsetLabel = (m: number) => m < 60 ? t('minutes_opt', { n: m }) : t('hours_opt', { n: m / 60 })
  const offsets: number[] = f.reminder_offsets_min || []

  return (
    <div className="flex flex-col gap-5">
      <Section icon={GlobeAltIcon} title={t('page')} desc={t('page_desc')}
        aside={bookUrl && <Button size="sm" variant="secondary" href={bookUrl} target="_blank" rel="noopener noreferrer">{t('preview')}</Button>}>
        <Switch checked={!!f.booking_enabled} onChange={v => set('booking_enabled', v)} label={t('booking_enabled')} disabled={ro} />
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('slug')} error={wrong('slug')} hint={<span>{t('slug_hint')} <span className="font-mono" dir="ltr">/book/{f.slug || '…'}</span></span>}>
            <Input value={f.slug || ''} dir="ltr" disabled={ro} maxLength={40} onChange={e => set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
          </Field>
          <Field label={t('business_name')}><Input value={f.business_name || ''} maxLength={120} disabled={ro} onChange={e => set('business_name', e.target.value)} /></Field>
          <Field label={t('logo_url')} error={wrong('logo_url')}><Input value={f.logo_url || ''} dir="ltr" disabled={ro} placeholder="https://" onChange={e => set('logo_url', e.target.value)} /></Field>
          <Field label={t('address')}><Input value={f.address || ''} maxLength={300} disabled={ro} onChange={e => set('address', e.target.value)} /></Field>
        </div>
        <Field label={t('intro')}><Textarea rows={2} maxLength={1000} value={f.intro || ''} disabled={ro} onChange={e => set('intro', e.target.value)} /></Field>
        <Field label={t('brand_color')} error={wrong('brand_color')}>
          <div className="flex flex-wrap items-center gap-3">
            <ColorPicker value={f.brand_color} onChange={c => !ro && set('brand_color', c)} label={t('brand_color')} />
            <Input value={f.brand_color} dir="ltr" disabled={ro} wrapperClassName="w-32" className="font-mono" maxLength={7} onChange={e => set('brand_color', e.target.value)} aria-label={t('brand_color')} />
          </div>
        </Field>
      </Section>

      <Section icon={ClockIcon} title={t('rules')} desc={t('rules_desc')}>
        {!ro && <TimeZoneHint timezone={f.timezone} onUse={z => set('timezone', z)} />}
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('timezone')} error={wrong('timezone')}>
            <Select value={f.timezone} disabled={ro} onChange={e => set('timezone', e.target.value)} options={Array.from(new Set([f.timezone, 'UTC', ...tzs])).map(z => ({ value: z, label: z }))} />
          </Field>
          <Field label={t('currency')}>
            <Select value={f.currency} disabled={ro} onChange={e => set('currency', e.target.value)} options={Array.from(new Set([f.currency, ...CURRENCIES])).map(c => ({ value: c, label: c }))} />
          </Field>
          <Field label={t('slot_interval')}>
            <Select value={String(f.slot_interval_min)} disabled={ro} onChange={e => set('slot_interval_min', Number(e.target.value))} options={Array.from(new Set([5, 10, 15, 20, 30, 45, 60, 90, 120, Number(f.slot_interval_min)])).sort((a, b) => a - b).map(n => ({ value: String(n), label: t('minutes_opt', { n }) }))} />
          </Field>
          <Field label={t('min_notice')}>
            <Select value={String(f.min_notice_min)} disabled={ro} onChange={e => set('min_notice_min', Number(e.target.value))}
              options={Array.from(new Set([0, 30, 60, 120, 240, 720, 1440, 2880, Number(f.min_notice_min)])).sort((a, b) => a - b).map(n => ({ value: String(n), label: n === 0 ? t('none_opt') : n < 60 ? t('minutes_opt', { n }) : t('hours_opt', { n: n / 60 }) }))} />
          </Field>
          <Field label={t('max_advance')}>
            <Select value={String(f.max_advance_days)} disabled={ro} onChange={e => set('max_advance_days', Number(e.target.value))}
              options={Array.from(new Set([7, 14, 30, 60, 90, 180, 365, Number(f.max_advance_days)])).sort((a, b) => a - b).map(n => ({ value: String(n), label: t('days_ahead', { n }) }))} />
          </Field>
        </div>
      </Section>

      <Section icon={ChatBubbleLeftRightIcon} title={t('wa')} desc={t('wa_desc')}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('instance')} error={wrong('instance_id')}>
            <Select value={f.instance_id || ''} disabled={ro} onChange={e => set('instance_id', e.target.value || null)}
              options={[{ value: '', label: t('instance_auto') }, ...(f.instance_id && !(o.instances || []).some(i => i.id === f.instance_id) ? [{ value: f.instance_id, label: t('number_gone') }] : []), ...(o.instances || []).map(i => ({ value: i.id, label: `${i.display_name || i.phone_number || i.id.slice(0, 8)}${i.instance_type === 'wa_web' ? ' · WhatsApp Web' : ''}` }))]} />
          </Field>
          <Field label={t('msg_lang')}>
            <Select value={f.message_language || ''} disabled={ro} onChange={e => set('message_language', e.target.value || null)}
              options={[{ value: '', label: t('msg_lang_auto') }, { value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }, { value: 'tr', label: 'Türkçe' }]} />
          </Field>
        </div>
        <Switch checked={!!f.wa_booking_enabled} onChange={v => set('wa_booking_enabled', v)} label={t('wa_booking')} disabled={ro} />
        {f.wa_booking_enabled && <Field label={t('keywords')} hint={t('keywords_hint')} error={wrong('wa_keywords')}><Input value={keywords} disabled={ro} onChange={e => { setKeywords(e.target.value); setBad(l => l.filter(x => x !== 'wa_keywords')) }} /></Field>}
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_160px]">
          <Field label={t('template')} hint={t('template_hint')}><Input value={f.wa_template_name || ''} dir="ltr" disabled={ro} placeholder="appointment_reminder" onChange={e => set('wa_template_name', e.target.value.trim())} /></Field>
          <Field label={t('template_lang')} error={wrong('wa_template_lang')}><Input value={f.wa_template_lang || ''} dir="ltr" disabled={ro} placeholder="en" maxLength={10} onChange={e => set('wa_template_lang', e.target.value.trim())} /></Field>
        </div>
      </Section>

      <OfficialTemplates area="appointments" />

      <Section icon={BellAlertIcon} title={t('reminders')} desc={t('reminders_desc')}>
        <div>
          <p className="mb-2 text-sm font-medium text-ink">{t('reminder_offsets')}</p>
          <div className="flex flex-wrap items-center gap-2">
            {offsets.map(m => (
              <span key={m} className="inline-flex items-center gap-1 rounded-full bg-chip px-3 py-1.5 text-sm font-medium text-chip-ink">
                {t('before', { v: offsetLabel(m) })}
                {!ro && <button type="button" aria-label={t('remove')} onClick={() => set('reminder_offsets_min', offsets.filter(x => x !== m))} className="rounded-full p-0.5 hover:bg-surface"><XMarkIcon className="h-3.5 w-3.5" aria-hidden="true" /></button>}
              </span>
            ))}
            {!ro && offsets.length < 4 && (
              <Select size="sm" value="" aria-label={t('add_reminder')} className="w-auto" onChange={e => { const v = Number(e.target.value); if (v) set('reminder_offsets_min', [...offsets, v].sort((a, b) => b - a)) }}
                options={[{ value: '', label: `+ ${t('add_reminder')}` }, ...OFFSET_CHOICES.filter(m => !offsets.includes(m)).map(m => ({ value: String(m), label: t('before', { v: offsetLabel(m) }) }))]} />
            )}
          </div>
        </div>
        <Switch checked={!!f.reminder_ask_confirm} onChange={v => set('reminder_ask_confirm', v)} label={t('ask_confirm')} disabled={ro} />
        <Switch checked={!!f.allow_customer_cancel} onChange={v => set('allow_customer_cancel', v)} label={t('allow_cancel')} disabled={ro} />
        {f.allow_customer_cancel && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-body">
            <span>{t('cancel_notice')}</span>
            <Select size="sm" className="w-auto" aria-label={t('cancel_notice')} value={String(f.cancel_notice_min)} disabled={ro} onChange={e => set('cancel_notice_min', Number(e.target.value))}
              options={Array.from(new Set([0, 60, 120, 240, 720, 1440, 2880, Number(f.cancel_notice_min)])).sort((a, b) => a - b).map(n => ({ value: String(n), label: n === 0 ? t('none_opt') : t('hours_opt', { n: n / 60 }) }))} />
            <span>{t('cancel_notice_hint')}</span>
          </div>
        )}
      </Section>

      <Section id="deposits" icon={BanknotesIcon} title={t('deposits')} desc={t('deposits_desc')} aside={!o.access.deposits && <Badge tone="warning">{t('deposits_plan')}</Badge>}>
        <div className={cn('flex flex-col gap-4', !o.access.deposits && 'pointer-events-none opacity-60')} aria-disabled={!o.access.deposits || undefined}>
          <div className="rounded-2xl border border-line-soft p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-ink">{t('stripe')}</p>
              <Badge tone={f.stripe_configured || f.payments_ready ? 'success' : 'neutral'} dot>{f.stripe_configured ? t('stripe_connected', { last4: f.stripe_key_last4 || '' }) : f.payments_ready ? t('stripe_from_commerce') : t('stripe_not_connected')}</Badge>
            </div>
            {canEdit && (
              <div className="grid gap-3 md:grid-cols-2">
                <Field label={t('stripe_secret')}><Input type="password" autoComplete="off" dir="ltr" value={stripe.secret} onChange={e => setStripe(x => ({ ...x, secret: e.target.value.trim() }))} placeholder={f.stripe_configured ? `••••${f.stripe_key_last4 || ''}` : 'sk_live_…'} /></Field>
                <Field label={t('stripe_webhook')} hint={f.stripe_webhook_configured ? t('stripe_webhook_ok') : undefined}><Input type="password" autoComplete="off" dir="ltr" value={stripe.webhook} onChange={e => setStripe(x => ({ ...x, webhook: e.target.value.trim() }))} placeholder="whsec_…" /></Field>
              </div>
            )}
            {q.data?.stripe_webhook_url && (
              <div className="mt-3 rounded-xl bg-surface-2 p-3">
                <p className="mb-1 text-xs font-semibold text-ink">{t('webhook_url')}</p>
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate font-mono text-xs text-body" dir="ltr">{q.data.stripe_webhook_url}</code>
                  <Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={t('copy')} onClick={() => copy(q.data!.stripe_webhook_url!)} />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted">{t('stripe_webhook_help')}</p>
              </div>
            )}
            {canEdit && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" disabled={!stripe.secret && !stripe.webhook} loading={saveStripe.isLoading} onClick={() => saveStripe.mutate({ action: 'stripe_keys', secret_key: stripe.secret, webhook_secret: stripe.webhook })}>{t('stripe_save')}</Button>
                {f.stripe_configured && <Button size="sm" variant="danger-soft" onClick={() => saveStripe.mutate({ action: 'stripe_remove' })}>{t('stripe_remove')}</Button>}
              </div>
            )}
          </div>
          <Switch checked={!!f.deposit_required} onChange={v => set('deposit_required', v)} label={t('deposit_required')} disabled={ro || !(f.stripe_configured || f.payments_ready)} />
          <div className="grid gap-4 md:grid-cols-3">
            <Field label={t('deposit_type')}>
              <Select value={f.deposit_type} disabled={ro} onChange={e => set('deposit_type', e.target.value)} options={[{ value: 'fixed', label: t('deposit_fixed') }, { value: 'percent', label: t('deposit_percent') }]} />
            </Field>
            <Field label={t('deposit_value')} error={wrong('deposit_value')}>
              <Input type="number" min={0} step="0.01" dir="ltr" value={f.deposit_value} disabled={ro} onChange={e => set('deposit_value', e.target.value)}
                endAdornment={<span className="text-xs text-muted">{f.deposit_type === 'percent' ? '%' : f.currency}</span>} />
            </Field>
            <Field label={t('hold_minutes')} hint={t('hold_hint')}>
              <Select value={String(f.hold_minutes)} disabled={ro} onChange={e => set('hold_minutes', Number(e.target.value))}
                options={Array.from(new Set([30, 60, 120, 240, 720, 1440, Number(f.hold_minutes)])).sort((a, b) => a - b).map(n => ({ value: String(n), label: n < 60 ? t('minutes_opt', { n }) : t('hours_opt', { n: n / 60 }) }))} />
            </Field>
          </div>
        </div>
      </Section>

      <Section icon={ShieldCheckIcon} title={t('noshow')} desc={t('noshow_desc')}>
        <Switch checked={!!f.no_show_protection} onChange={v => set('no_show_protection', v)} label={t('noshow_enabled')} disabled={ro} />
        {f.no_show_protection && (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label={t('noshow_threshold')}>
              <Select value={String(f.no_show_threshold)} disabled={ro} onChange={e => set('no_show_threshold', Number(e.target.value))} options={Array.from(new Set([40, 50, 60, 70, 80, Number(f.no_show_threshold)])).sort((a, b) => a - b).map(n => ({ value: String(n), label: `${n} / 100` }))} />
            </Field>
            <Field label={t('noshow_action')}>
              <Select value={f.no_show_action} disabled={ro} onChange={e => set('no_show_action', e.target.value)}
                options={[{ value: 'confirm', label: t('noshow_confirm') }, { value: 'deposit', label: t('noshow_deposit'), disabled: !o.access.deposits || !(f.stripe_configured || f.payments_ready) }]} />
            </Field>
          </div>
        )}
      </Section>

      <Section icon={QueueListIcon} title={t('waitlist')} desc={t('waitlist_desc')}>
        <Switch checked={!!f.waitlist_enabled} onChange={v => set('waitlist_enabled', v)} label={t('waitlist_enabled')} disabled={ro} />
        {f.waitlist_enabled && (
          <Field label={t('waitlist_minutes')} className="max-w-xs">
            <Select value={String(f.waitlist_offer_minutes)} disabled={ro} onChange={e => set('waitlist_offer_minutes', Number(e.target.value))}
              options={Array.from(new Set([10, 15, 30, 60, 120, 240, Number(f.waitlist_offer_minutes)])).sort((a, b) => a - b).map(n => ({ value: String(n), label: n < 60 ? t('minutes_opt', { n }) : t('hours_opt', { n: n / 60 }) }))} />
          </Field>
        )}
      </Section>

      {canEdit && (
        <div className={cn('sticky bottom-3 z-[5] flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-line bg-surface/95 p-3 shadow-dropdown backdrop-blur transition', dirty ? 'opacity-100' : 'pointer-events-none translate-y-2 opacity-0')} aria-hidden={!dirty}>
          <p className="me-auto text-sm text-muted">{t('unsaved')}</p>
          <Button variant="secondary" onClick={() => fill(q.data!.settings)}>{t('discard')}</Button>
          <Button onClick={() => save.mutate()} loading={save.isLoading}>{t('save')}</Button>
        </div>
      )}
    </div>
  )
}

export default function AppointmentSettingsPage() {
  const { t } = useT(messages)
  const { t: tcal } = useT(cal)
  return (
    <DashboardLayout title={t('title')}>
      <SchedulingGate feature="appointments">{o => (
        <div className="flex flex-col gap-6">
          <PageHeader eyebrow={tcal('title')} title={t('title')} description={t('desc')}><AppointmentsTabs /></PageHeader>
          <SettingsForm o={o} />
        </div>
      )}</SchedulingGate>
    </DashboardLayout>
  )
}
