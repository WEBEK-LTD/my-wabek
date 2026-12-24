// Weekly report / morning brief opt-in form (one subscription of the signed-in person).
import React, { useEffect, useMemo, useState } from 'react'
import { useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { Button, Checkbox, Field, Input, Select, Switch } from '@/components/ui'
import { errorCode } from '@/components/reports/shared'
import { useT } from '@/lib/i18n-local'
import { deviceTimeZone, timeZones } from '@/lib/timezones'
import messages from '@/locales/dashboard/reports/settings'

export type Kind = 'weekly' | 'brief'
export interface Sub { kind: Kind; enabled: boolean; channels: string[]; day_of_week: number; hour: number; timezone: string | null; language: string | null; phone: string | null; last_sent_at: string | null; last_error: string | null }


export function SubscriptionForm({ kind, sub, profile, onSaved }: { kind: Kind; sub: Sub; profile: { phone: string | null }; onSaved: () => void }) {
  const { t, fmtDateTime } = useT(messages)
  const [f, setF] = useState(sub)
  useEffect(() => { setF({ ...sub, phone: sub.phone || profile.phone }) }, [sub, profile.phone])
  const here = deviceTimeZone()
  const tz = f.timezone || here || 'UTC'
  const zones = useMemo(() => { const all = timeZones(); return (all.includes(tz) ? all : [tz, ...all]).map(z => ({ value: z, label: z.replace(/_/g, ' ') })) }, [tz])
  const save = useMutation(() => axios.put('/api/reports/subscriptions', { ...f, kind, timezone: tz }), {
    onSuccess: () => { toast.success(t('saved')); onSaved() },
    onError: (e: unknown) => void toast.error(errorCode(e) === 'invalid_phone' ? t('err_phone') : t('err_other')),
  })
  const channels = kind === 'weekly' ? ['in_app', 'email', 'whatsapp', 'push'] : ['in_app', 'push', 'whatsapp']
  const toggle = (c: string, on: boolean) => setF(s => ({ ...s, channels: on ? Array.from(new Set([...s.channels, c])) : s.channels.filter(x => x !== c) }))
  const errText = (e: string) => {
    const [first, last] = e.split(':'), code = last || first
    const why = code === 'no_template' ? t('err_no_template') : code === 'no_instance' ? t('err_no_instance') : code === 'no_phone' ? t('err_no_phone') : code === 'no_device' ? t('err_no_device') : code === 'no_email' ? t('err_no_email') : code === 'not_allowed' ? t('err_not_allowed') : t('err_other')
    return last && channels.includes(first) ? t('channel_error', { channel: t(`ch_${first}` as 'ch_push'), error: why }) : why
  }
  return (
    <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
      <Switch checked={f.enabled} onChange={v => setF(s => ({ ...s, enabled: v }))} label={t('enabled')} />
      <fieldset disabled={!f.enabled} className="flex flex-col gap-4 disabled:opacity-60">
        <div className="grid grid-cols-2 gap-3">
          {kind === 'weekly' && (
            <Field label={t('day')}><Select value={String(f.day_of_week)} onChange={e => setF(s => ({ ...s, day_of_week: Number(e.target.value) }))} options={[1, 2, 3, 4, 5, 6, 0].map(d => ({ value: String(d), label: t(`days_${d}` as 'days_0') }))} /></Field>
          )}
          <Field label={t('hour')}><Select value={String(f.hour)} onChange={e => setF(s => ({ ...s, hour: Number(e.target.value) }))} options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: t('hour_value', { h: String(h).padStart(2, '0') }) }))} /></Field>
          <Field label={t('language')} className={kind === 'brief' ? '' : 'col-span-2 sm:col-span-1'}>
            <Select value={f.language || ''} onChange={e => setF(s => ({ ...s, language: e.target.value || null }))}
              options={[{ value: '', label: t('lang_auto') }, { value: 'en', label: t('lang_en') }, { value: 'ar', label: t('lang_ar') }, { value: 'fr', label: t('lang_fr') }, { value: 'tr', label: t('lang_tr') }]} />
          </Field>
        </div>
        <Field label={t('tz')} labelAction={here && here !== tz ? <button type="button" className="font-medium text-link" onClick={() => setF(s => ({ ...s, timezone: here }))}>{t('tz_here', { tz: here.replace(/_/g, ' ') })}</button> : undefined}>
          <Select value={tz} onChange={e => setF(s => ({ ...s, timezone: e.target.value }))} options={zones} />
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('channels')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {channels.map(c => <Checkbox key={c} label={t(`ch_${c}` as 'ch_push')} checked={f.channels.includes(c)} onChange={e => toggle(c, e.target.checked)} />)}
          </div>
        </fieldset>
        {f.channels.includes('whatsapp') && (
          <Field label={t('phone')} hint={t('phone_hint')}><Input dir="ltr" inputMode="tel" startAdornment="+" value={f.phone || ''} maxLength={15} onChange={e => setF(s => ({ ...s, phone: e.target.value.replace(/[^0-9]/g, '') }))} /></Field>
        )}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
        <div className="text-xs text-muted">
          {sub.last_sent_at && <p>{t('last_sent', { when: fmtDateTime(sub.last_sent_at) })}</p>}
          {sub.last_error && sub.last_error.split(',').map(e => <p key={e} className="text-warning">{t('last_error', { error: errText(e) })}</p>)}
        </div>
        <Button type="submit" size="sm" loading={save.isLoading}>{t('save')}</Button>
      </div>
    </form>
  )
}

