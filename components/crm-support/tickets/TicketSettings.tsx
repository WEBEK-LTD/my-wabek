// Tickets › SLA & settings: business hours, SLA targets per priority,
// escalation manager, customer status messages, categories.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BellAlertIcon, ClockIcon, ShieldExclamationIcon, TagIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, Field, Input, ParsedInput, Select, Skeleton, Switch, Textarea, cn } from '@/components/ui'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { CATEGORY_DOT, useTicketText, type Category, type Person } from './shared'
import type { BusinessHours, SlaTarget, TicketPriority, TicketStatus } from '@/lib/crm-support/sla'

interface SettingsResponse {
  business_hours: BusinessHours
  notify_customer: boolean
  status_messages: Record<string, string>
  escalate_to: string | null
  sla: (SlaTarget & { escalate_to: string | null })[]
  people: Person[]
  categories: (Category & { sort_order: number })[]
}

const COLORS = ['teal', 'violet', 'amber', 'rose', 'sky', 'lime', 'slate']
const NOTIFY_STATUSES: TicketStatus[] = ['open', 'pending', 'on_hold', 'resolved', 'closed']

function zones(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone')
    if (list?.length) return ['UTC', ...list.filter(z => z !== 'UTC')]
  } catch { /* old browsers */ }
  return ['UTC', 'Europe/Istanbul', 'Asia/Riyadh', 'Asia/Dubai', 'Africa/Cairo', 'Europe/Paris', 'Europe/London', 'America/New_York']
}

/** Minutes ⇄ "hours" input (keeps minute precision under one hour). */
const toHours = (m: number | null) => (m === null ? '' : m % 60 === 0 ? String(m / 60) : (m / 60).toFixed(2).replace(/\.?0+$/, ''))
const fromHours = (s: string) => {
  const n = Number(s.replace(',', '.'))
  return s.trim() === '' || !Number.isFinite(n) || n <= 0 ? null : Math.round(n * 60)
}

export default function TicketSettings() {
  const { t, status: statusLabel, priority: prLabel } = useTicketText()
  const qc = useQueryClient()
  const { data, isLoading, isError, error, refetch } = useQuery<SettingsResponse>('crm-ticket-settings', () => axios.get('/api/crm/tickets/settings').then(r => r.data))
  const [form, setForm] = useState<SettingsResponse | null>(null)
  // Filled once, and again after a save: a category that was added must not undo what was typed here.
  const filled = useRef(false)
  useEffect(() => { if (data && !filled.current) { filled.current = true; setForm(JSON.parse(JSON.stringify(data))) } }, [data])
  const tzs = useMemo(zones, [])
  const dirty = !!form && !!data && JSON.stringify({ ...form, categories: [], people: [] }) !== JSON.stringify({ ...data, categories: [], people: [] })

  const save = useMutation(() => axios.put('/api/crm/tickets/settings', {
    business_hours: form!.business_hours, notify_customer: form!.notify_customer, status_messages: form!.status_messages,
    escalate_to: form!.escalate_to, sla: form!.sla,
  }), {
    onSuccess: async () => { const r = await refetch(); if (r.data) setForm(JSON.parse(JSON.stringify(r.data))); toast.success(t('settings_saved')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })

  const [catName, setCatName] = useState('')
  const [catColor, setCatColor] = useState('teal')
  const addCat = useMutation(() => axios.post('/api/crm/tickets/categories', { name: catName.trim(), color: catColor }), {
    onSuccess: () => { setCatName(''); qc.invalidateQueries('crm-ticket-settings'); qc.invalidateQueries('crm-tickets'); toast.success(t('category_added')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })
  const delCat = useMutation((id: string) => axios.delete('/api/crm/tickets/categories', { params: { id } }), {
    onSuccess: () => { qc.invalidateQueries('crm-ticket-settings'); qc.invalidateQueries('crm-tickets'); toast.success(t('category_deleted')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })

  if (isError) return <Card><CrmErrorState error={error} onRetry={() => refetch()} /></Card>
  if (isLoading || !form) return <div className="grid gap-5 lg:grid-cols-2">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={5} /></Card>)}</div>

  const people = data?.people || form.people
  const setSla = (p: TicketPriority, patch: Partial<SlaTarget & { escalate_to: string | null }>) =>
    setForm(f => f && ({ ...f, sla: f.sla.map(r => (r.priority === p ? { ...r, ...patch } : r)) }))
  const setDay = (i: number, patch: Partial<BusinessHours['days'][number]>) =>
    setForm(f => f && ({ ...f, business_hours: { ...f.business_hours, days: f.business_hours.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) } }))
  const personOptions = [{ value: '', label: t('nobody') }, ...people.map(p => ({ value: p.id, label: p.name }))]
  // Monday first in the editor (index = JS weekday).
  const dayOrder = [1, 2, 3, 4, 5, 6, 0]

  return (
    <div className="flex flex-col gap-5 pb-20">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {/* SLA targets */}
        <Card padding="none">
          <CardHeader className="px-5 pt-5 sm:px-6" icon={ShieldExclamationIcon} title={t('sla_policy_title')} subtitle={t('sla_policy_desc')} />
          <div className="mt-4 flex flex-col divide-y divide-line-soft border-t border-line-soft">
            {form.sla.map(r => (
              <div key={r.priority} className="grid grid-cols-2 gap-3 px-5 py-4 sm:grid-cols-[120px_repeat(2,minmax(0,0.8fr))_minmax(0,1.5fr)] sm:items-end sm:px-6">
                <div className="col-span-2 flex items-center justify-between gap-3 sm:col-span-1 sm:flex-col sm:items-start sm:justify-end sm:gap-2 sm:pb-1">
                  <Badge tone={r.priority === 'urgent' ? 'danger' : r.priority === 'high' ? 'warning' : r.priority === 'normal' ? 'info' : 'neutral'}>{prLabel(r.priority)}</Badge>
                  <label className="inline-flex items-center gap-2 text-xs text-muted">
                    <Switch size="sm" checked={r.business_hours} onChange={v => setSla(r.priority, { business_hours: v })} aria-label={`${prLabel(r.priority)} · ${t('business_hours_only')}`} />
                    {t('business_hours_only')}
                  </label>
                </div>
                <Field label={t('first_response')}>
                  <ParsedInput size="sm" inputMode="decimal" value={r.first_response_minutes} format={toHours} parse={fromHours} onChange={v => setSla(r.priority, { first_response_minutes: v })}
                    endAdornment={<span className="text-xs text-muted">{t('hours_short')}</span>} />
                </Field>
                <Field label={t('resolution')}>
                  <ParsedInput size="sm" inputMode="decimal" value={r.resolution_minutes} format={toHours} parse={fromHours} onChange={v => setSla(r.priority, { resolution_minutes: v })}
                    endAdornment={<span className="text-xs text-muted">{t('hours_short')}</span>} />
                </Field>
                <div className="col-span-2 flex flex-col gap-2 sm:col-span-1">
                  <Field label={t('escalate_to')}>
                    <Select size="sm" value={r.escalate_to || ''} onChange={e => setSla(r.priority, { escalate_to: e.target.value || null })}
                      options={[{ value: '', label: t('default_manager') }, ...people.map(p => ({ value: p.id, label: p.name }))]} />
                  </Field>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Business hours */}
        <Card padding="none">
          <CardHeader className="px-5 pt-5 sm:px-6" icon={ClockIcon} title={t('hours_title')} subtitle={t('hours_desc')} />
          <div className="flex flex-col gap-4 px-5 py-4 sm:px-6">
            <Field label={t('timezone')}>
              <Select size="sm" value={form.business_hours.timezone} onChange={e => setForm(f => f && ({ ...f, business_hours: { ...f.business_hours, timezone: e.target.value } }))}
                options={tzs.map(z => ({ value: z, label: z.replace(/_/g, ' ') }))} />
            </Field>
            <ul className="flex flex-col gap-2">
              {dayOrder.map(i => {
                const d = form.business_hours.days[i]
                return (
                  <li key={i} className="flex flex-wrap items-center gap-3 rounded-card bg-surface-2 px-3 py-2">
                    <Switch size="sm" checked={d.open} onChange={v => setDay(i, { open: v })} aria-label={t(`day_${i}` as 'day_0')} />
                    <span className="min-w-[84px] text-sm font-medium text-ink">{t(`day_${i}` as 'day_0')}</span>
                    {d.open ? (
                      <span className="ms-auto flex items-center gap-2" dir="ltr">
                        <input type="time" aria-label={`${t(`day_${i}` as 'day_0')} ${t('from')}`} value={d.start} onChange={e => setDay(i, { start: e.target.value })}
                          className="h-8 rounded-[10px] border border-line bg-surface px-2 text-sm text-ink" />
                        <span className="text-muted">–</span>
                        <input type="time" aria-label={`${t(`day_${i}` as 'day_0')} ${t('to')}`} value={d.end} onChange={e => setDay(i, { end: e.target.value })}
                          className="h-8 rounded-[10px] border border-line bg-surface px-2 text-sm text-ink" />
                      </span>
                    ) : <span className="ms-auto text-xs text-muted">{t('closed')}</span>}
                    {d.open && d.end > '00:00' && d.end <= d.start && <span className="w-full text-end text-xs text-muted">{t('next_day')}</span>}
                  </li>
                )
              })}
            </ul>
          </div>
        </Card>
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* Escalation + customer updates */}
        <Card padding="none">
          <CardHeader className="px-5 pt-5 sm:px-6" icon={BellAlertIcon} title={t('escalation_title')} subtitle={t('escalation_desc')} />
          <div className="flex flex-col gap-5 px-5 py-4 sm:px-6">
            <Field label={t('default_manager')}>
              <Select size="sm" value={form.escalate_to || ''} onChange={e => setForm(f => f && ({ ...f, escalate_to: e.target.value || null }))} options={personOptions} />
            </Field>
            <div className="border-t border-line-soft pt-4">
              <Switch checked={form.notify_customer} onChange={v => setForm(f => f && ({ ...f, notify_customer: v }))} label={t('customer_updates')} description={t('customer_updates_desc')} />
            </div>
            {form.notify_customer && (
              <div className="flex flex-col gap-3">
                {NOTIFY_STATUSES.map(s => (
                  <Field key={s} label={t('status_message', { status: statusLabel(s) })} hint={s === 'open' ? t('status_message_hint') : undefined}>
                    <Textarea rows={2} maxLength={1000} value={form.status_messages[s] || ''}
                      onChange={e => setForm(f => f && ({ ...f, status_messages: { ...f.status_messages, [s]: e.target.value } }))} />
                  </Field>
                ))}
              </div>
            )}
          </div>
        </Card>

        {/* Categories */}
        <Card padding="none">
          <CardHeader className="px-5 pt-5 sm:px-6" icon={TagIcon} title={t('categories_title')} subtitle={t('categories_desc')} />
          <div className="flex flex-col gap-4 px-5 py-4 sm:px-6">
            <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); if (catName.trim()) addCat.mutate() }}>
              <div className="min-w-0 basis-full sm:flex-1 sm:basis-40"><Input size="sm" maxLength={80} value={catName} onChange={e => setCatName(e.target.value)} placeholder={t('category_name_ph')} aria-label={t('category_name_ph')} /></div>
              <div className="flex items-center gap-1" role="radiogroup" aria-label={t('f_category')}>
                {COLORS.map(c => (
                  <button key={c} type="button" role="radio" aria-checked={catColor === c} aria-label={c} onClick={() => setCatColor(c)}
                    className={cn('h-6 w-6 rounded-full ring-offset-2 ring-offset-surface transition', CATEGORY_DOT[c], catColor === c ? 'ring-2 ring-brand-teal' : 'opacity-70 hover:opacity-100')} />
                ))}
              </div>
              <Button size="sm" type="submit" loading={addCat.isLoading} disabled={!catName.trim()}>{t('add')}</Button>
            </form>
            {(data?.categories || []).length === 0 ? <p className="text-sm text-muted">{t('no_categories')}</p> : (
              <ul className="flex flex-col divide-y divide-line-soft rounded-card border border-line-soft">
                {(data?.categories || []).map(c => (
                  <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                    <span className={cn('h-2.5 w-2.5 rounded-full', CATEGORY_DOT[c.color] || CATEGORY_DOT.teal)} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">{c.name}</span>
                    <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={`${t('delete')} ${c.name}`} className="hover:text-danger" onClick={() => delCat.mutate(c.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>

      <OfficialTemplates area="helpdesk" />

      {/* Sticky save bar */}
      <div className={cn('sticky bottom-4 z-10 flex justify-end transition', dirty ? 'opacity-100' : 'pointer-events-none invisible opacity-0')}>
        <div className="flex items-center gap-2 rounded-panel border border-line bg-surface/95 p-2 shadow-lg backdrop-blur">
          <Button variant="ghost" size="sm" aria-label={t('undo_changes')} title={t('undo_changes')} onClick={() => data && setForm(JSON.parse(JSON.stringify(data)))}>{'↺'}</Button>
          <Button size="sm" loading={save.isLoading} onClick={() => save.mutate()}>{t('save_settings')}</Button>
        </div>
      </div>
    </div>
  )
}
