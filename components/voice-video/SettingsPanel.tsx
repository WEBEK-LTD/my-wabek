// "Settings & costs" tab of the AI phone bot and AI videos pages:
// on/off switch behind a cost estimate + acknowledgement, monthly cap,
// usage alert, the account's provider keys and the real-time service status.
import React, { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BoltIcon, CheckCircleIcon, ExclamationTriangleIcon, KeyIcon, PowerIcon, ServerStackIcon, ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, Checkbox, ConfirmDialog, Field, Input, Modal, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/voice-video/common'
import { CRED_FIELDS, VOICE_PROVIDERS, VIDEO_PROVIDERS, type Provider } from '@/lib/voice-video/credentials-spec'
import { RATE_KEYS, type Rates } from '@/lib/voice-video/costs'
import { OVERVIEW_KEY, UsageMeter, useUsd, useVvErrorText, type Credential, type VvOverview } from './shared'

type Feature = 'voice' | 'video'
type C = typeof common.en

const VOICE_RATES: (keyof Rates)[] = ['telephony_per_min', 'speech_to_text_per_min', 'ai_per_min', 'tts_per_1k_chars', 'recording_per_min']
const VIDEO_RATES: (keyof Rates)[] = ['video_render_per_min', 'video_heygen_per_min', 'video_did_per_min', 'video_synthesia_per_min']

function useSaveSettings(onDone?: () => void) {
  const qc = useQueryClient()
  const { t } = useT(common)
  const err = useVvErrorText()
  return useMutation((body: Record<string, unknown>) => axios.put('/api/voice-video/settings', body).then(r => r.data as VvOverview), {
    onSuccess: data => { qc.setQueryData(OVERVIEW_KEY, data); onDone?.() },
    onError: (e: unknown) => { toast.error(err(e, t('save_failed'))) },
  })
}

/** Cost estimate + acknowledgement, then switches the feature on. */
function EnableModal({ open, onClose, feature, o }: { open: boolean; onClose: () => void; feature: Feature; o: VvOverview }) {
  const { t, fmtNumber } = useT(common)
  const usd = useUsd()
  const [ack, setAck] = useState(false)
  const [rates, setRates] = useState<Record<string, string>>({})
  const [showRates, setShowRates] = useState(false)
  useEffect(() => { if (open) { setAck(false); setShowRates(false); setRates(Object.fromEntries(RATE_KEYS.map(k => [k, String(o.settings?.rates[k] ?? '')]))) } }, [open, o.settings])
  const save = useSaveSettings(() => { toast.success(t('saved')); onClose() })
  const est = o.estimates!
  const keys = feature === 'voice' ? VOICE_RATES : VIDEO_RATES
  const changed = keys.filter(k => Number(rates[k]) !== Number(o.settings?.rates[k]) && rates[k] !== '')
  const submit = () => {
    const body: Record<string, unknown> = { [`${feature}_enabled`]: true, ack: true }
    if (changed.length) body.cost_rates = { ...Object.fromEntries(RATE_KEYS.map(k => [k, o.settings?.rates[k] === o.settings?.default_rates[k] ? null : o.settings?.rates[k]])), ...Object.fromEntries(changed.map(k => [k, Number(rates[k])])) }
    save.mutate(body)
  }
  return (
    <Modal open={open} onClose={onClose} size="lg" icon={ShieldCheckIcon} title={t('est_title')} description={t('est_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button icon={PowerIcon} disabled={!ack} loading={save.isLoading} onClick={submit}>{t('est_confirm')}</Button></>}>
      <div className="flex flex-col gap-5">
        {feature === 'voice' ? (
          <div className="rounded-xl border border-line-soft bg-surface-2 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-sm font-medium text-ink">{t('est_minutes', { n: fmtNumber(est.minutes) })}</span>
              <span className="tabular text-lg font-semibold text-ink">{t('est_total', { amount: usd(est.voice_full.total) })}</span>
            </div>
            <ul className="mt-3 divide-y divide-line-soft text-sm">
              {est.voice_full.lines.map(l => (
                <li key={l.key} className="flex items-center justify-between gap-3 py-2">
                  <span className="text-muted">{t(`est_line_${l.key}` as keyof C)}</span>
                  <span className="tabular text-ink">{usd(l.amount)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted">{t('est_per_minute', { amount: usd(est.voice_full.perMinute, true) })}</p>
          </div>
        ) : (
          <div className="rounded-xl border border-line-soft bg-surface-2 p-4">
            <span className="text-sm font-medium text-ink">{t('est_videos', { n: fmtNumber(est.video_count) })}</span>
            <ul className="mt-3 divide-y divide-line-soft text-sm">
              {(['render', 'heygen', 'did', 'synthesia'] as const).map(p => (
                <li key={p} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 py-2">
                  <span className="text-muted">{t(`est_${p}` as keyof C)}</span>
                  <span className="tabular text-ink">{p === 'render' && est.video.render.total === 0 ? t('est_render_note') : `${t('est_per_video', { amount: usd(est.video[p].perVideo, true) })} · ${t('est_total', { amount: usd(est.video[p].total) })}`}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex flex-col gap-3">
          <button type="button" onClick={() => setShowRates(v => !v)} aria-expanded={showRates} className="self-start text-sm font-medium text-link hover:text-link-hover">{t('est_rates')}</button>
          {showRates && (
            <div className="flex flex-col gap-3">
              <p className="text-xs text-muted">{t('est_rates_hint')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {keys.map(k => (
                  <Field key={k} label={t(`rate_${k}` as keyof C)}>
                    <Input type="number" min={0} step="0.0001" dir="ltr" startAdornment="$" value={rates[k] ?? ''} onChange={e => setRates(r => ({ ...r, [k]: e.target.value }))} size="sm" />
                  </Field>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="flex flex-col gap-3 rounded-xl border border-line p-4">
          <p className="flex items-start gap-2 text-sm text-body"><ShieldCheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />{t(feature === 'voice' ? 'est_ack_voice_law' : 'est_ack_video_law')}</p>
          <Checkbox checked={ack} onChange={e => setAck(e.target.checked)} label={t('est_ack')} />
        </div>
      </div>
    </Modal>
  )
}

export function EnableCard({ feature, o }: { feature: Feature; o: VvOverview }) {
  const { t, fmtDate } = useT(common)
  const [open, setOpen] = useState(false)
  const [confirmOff, setConfirmOff] = useState(false)
  const off = useSaveSettings(() => setConfirmOff(false))
  const on = feature === 'voice' ? o.settings?.voice_enabled : o.settings?.video_enabled
  const since = feature === 'voice' ? o.settings?.voice_enabled_at : o.settings?.video_enabled_at
  return (
    <Card>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', on ? 'bg-success-bg text-success' : 'bg-surface-3 text-muted')}>
            <PowerIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">{t(on ? (feature === 'voice' ? 'on_title_voice' : 'on_title_video') : (feature === 'voice' ? 'enable_title_voice' : 'enable_title_video'))}</h2>
              <Badge tone={on ? 'success' : 'neutral'} dot>{on ? t('status_on') : t('status_off')}</Badge>
            </div>
            <p className="max-w-2xl text-sm leading-relaxed text-muted">{on && since ? t('enable_on_since', { date: fmtDate(since) }) : t(feature === 'voice' ? 'enable_desc_voice' : 'enable_desc_video')}</p>
          </div>
        </div>
        {o.can_manage && (on
          ? <Button variant="secondary" onClick={() => setConfirmOff(true)}>{t('enable_switch_off')}</Button>
          : <Button icon={BoltIcon} onClick={() => setOpen(true)}>{t('enable_review')}</Button>)}
      </div>
      <EnableModal open={open} onClose={() => setOpen(false)} feature={feature} o={o} />
      <ConfirmDialog open={confirmOff} onClose={() => setConfirmOff(false)} onConfirm={() => off.mutate({ [`${feature}_enabled`]: false })} loading={off.isLoading}
        title={`${t('enable_switch_off')}?`} description={t(feature === 'voice' ? 'enable_desc_voice' : 'enable_desc_video')} confirmLabel={t('enable_switch_off')} destructive />
    </Card>
  )
}

function LimitsCard({ feature, o }: { feature: Feature; o: VvOverview }) {
  const { t, fmtNumber } = useT(common)
  const planMax = feature === 'voice' ? o.access.maxMinutesMonth : o.access.maxVideosMonth
  const current = feature === 'voice' ? o.settings?.voice_minutes_cap : o.settings?.videos_cap
  const [cap, setCap] = useState(current === null || current === undefined ? '' : String(current))
  const [alert, setAlert] = useState(String(o.settings?.alert_pct ?? 80))
  useEffect(() => { setCap(current === null || current === undefined ? '' : String(current)); setAlert(String(o.settings?.alert_pct ?? 80)) }, [current, o.settings?.alert_pct])
  const save = useSaveSettings(() => toast.success(t('saved')))
  const usage = feature === 'voice' ? o.usage!.minutes : o.usage!.videos
  return (
    <Card>
      <h2 className="text-base font-semibold text-ink">{t('limits_title')}</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">{t('limits_desc', { max: planMax < 0 ? t('unlimited') : fmtNumber(planMax) })}</p>
      <div className="mt-5 flex flex-col gap-5">
        <UsageMeter label={t(feature === 'voice' ? 'usage_minutes' : 'usage_videos')} used={usage.used} cap={usage.cap} cost={usage.cost} />
        <p className="text-xs text-muted">{t('usage_resets')}</p>
        {o.can_manage && (
          <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Field label={t(feature === 'voice' ? 'cap_minutes' : 'cap_videos')} hint={t('cap_hint')}>
              <Input type="number" min={0} max={planMax < 0 ? undefined : planMax} dir="ltr" inputMode="numeric" value={cap} onChange={e => setCap(e.target.value)} placeholder={planMax < 0 ? '∞' : String(planMax)} />
            </Field>
            <Field label={t('alert_pct')} hint={t('alert_hint')}>
              <Input type="number" min={10} max={100} dir="ltr" endAdornment="%" value={alert} onChange={e => setAlert(e.target.value)} />
            </Field>
            <Button className="sm:mb-6" loading={save.isLoading}
              onClick={() => save.mutate({ [feature === 'voice' ? 'voice_minutes_cap' : 'videos_cap']: cap.trim() === '' ? null : Math.max(0, parseInt(cap, 10) || 0), alert_pct: Math.max(10, Math.min(100, parseInt(alert, 10) || 80)) })}>
              {t('save')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  )
}

function CredentialModal({ provider, cred, onClose }: { provider: Provider | null; cred: Credential | null; onClose: () => void }) {
  const { t } = useT(common)
  const qc = useQueryClient()
  const err = useVvErrorText()
  const [vals, setVals] = useState<Record<string, string>>({})
  useEffect(() => { setVals({}) }, [provider])
  const save = useMutation(() => axios.put(`/api/voice-video/credentials/${provider}`, vals).then(r => r.data as { verified: boolean; error: string | null }), {
    onSuccess: r => {
      qc.invalidateQueries(OVERVIEW_KEY)
      if (r.verified) toast.success(t('cred_saved_ok')); else toast.error(t('cred_saved_err', { error: r.error || '' }))
      onClose()
    },
    onError: (e: unknown) => { toast.error(err(e, t('save_failed'))) },
  })
  if (!provider) return null
  const fields = CRED_FIELDS[provider]
  const ready = fields.every(f => (vals[f.key] || '').trim())
  return (
    <Modal open={!!provider} onClose={onClose} icon={KeyIcon} title={`${t(`p_${provider}` as keyof C)} — ${cred ? t('reconnect') : t('connect')}`} description={t(`pd_${provider}` as keyof C)}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button disabled={!ready} loading={save.isLoading} onClick={() => save.mutate()}>{t('save')}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (ready) save.mutate() }} autoComplete="off">
        {fields.map(f => (
          <Field key={f.key} label={t(`pf_${f.key}` as keyof C)}>
            {f.multiline
              ? <Textarea rows={5} dir="ltr" className="font-mono text-xs" value={vals[f.key] || ''} onChange={e => setVals(v => ({ ...v, [f.key]: e.target.value }))} spellCheck={false} />
              : <Input dir="ltr" type={f.public ? 'text' : 'password'} autoComplete="off" className="font-mono" value={vals[f.key] || ''}
                  placeholder={f.public && cred?.meta?.[f.key] ? cred.meta[f.key] : undefined} onChange={e => setVals(v => ({ ...v, [f.key]: e.target.value }))} />}
          </Field>
        ))}
      </form>
    </Modal>
  )
}

function ProvidersCard({ feature, o }: { feature: Feature; o: VvOverview }) {
  const { t, fmtRelative } = useT(common)
  const qc = useQueryClient()
  const err = useVvErrorText()
  const [edit, setEdit] = useState<Provider | null>(null)
  const [remove, setRemove] = useState<Provider | null>(null)
  const list = feature === 'voice' ? VOICE_PROVIDERS : VIDEO_PROVIDERS
  const creds = useMemo(() => new Map((o.credentials || []).map(c => [c.provider, c])), [o.credentials])
  const check = useMutation((p: Provider) => axios.post(`/api/voice-video/credentials/${p}`).then(r => r.data as { verified: boolean; error: string | null }), {
    onSuccess: r => { qc.invalidateQueries(OVERVIEW_KEY); if (r.verified) toast.success(t('cred_ok')); else toast.error(`${t('cred_error')}: ${r.error || ''}`) },
    onError: (e: unknown) => { toast.error(err(e)) },
  })
  const del = useMutation((p: Provider) => axios.delete(`/api/voice-video/credentials/${p}`), {
    onSuccess: () => { qc.invalidateQueries(OVERVIEW_KEY); setRemove(null) },
    onError: (e: unknown) => { toast.error(err(e)) },
  })
  return (
    <Card padding="none">
      <div className="px-5 pt-5 sm:px-6"><h2 className="text-base font-semibold text-ink">{t('providers_title')}</h2><p className="mt-1 text-sm leading-relaxed text-muted">{t('providers_desc')}</p></div>
      <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
        {list.map(p => {
          const c = creds.get(p)
          const tone = !c ? 'neutral' : c.status === 'ok' ? 'success' : c.status === 'error' ? 'danger' : 'warning'
          return (
            <li key={p} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center md:justify-between sm:px-6">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><KeyIcon className="h-4 w-4" aria-hidden="true" /></span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink">{t(`p_${p}` as keyof C)}</span>
                    <Badge tone={tone} size="sm" dot>{!c ? t('not_connected') : c.status === 'ok' ? t('cred_ok') : c.status === 'error' ? t('cred_error') : t('cred_unverified')}</Badge>
                  </div>
                  <p className="text-xs text-muted">{t(`pd_${p}` as keyof C)}</p>
                  {c && (
                    <p className="mt-0.5 truncate text-xs text-muted" dir="ltr">
                      {Object.entries(c.meta).filter(([k]) => k !== 'last4').map(([, v]) => v).join(' · ')}{c.meta.last4 ? ` ····${c.meta.last4}` : ''}
                      {c.last_checked_at ? ` · ${fmtRelative(c.last_checked_at)}` : ''}
                    </p>
                  )}
                  {c?.status === 'error' && c.last_error && <p className="mt-0.5 text-xs text-danger" dir="auto">{c.last_error}</p>}
                </div>
              </div>
              {o.can_manage && (
                <div className="flex shrink-0 flex-wrap gap-2">
                  {c && <Button size="sm" variant="ghost" loading={check.isLoading && check.variables === p} onClick={() => check.mutate(p)}>{t('test')}</Button>}
                  {c && <Button size="sm" variant="ghost" onClick={() => setRemove(p)}>{t('remove')}</Button>}
                  <Button size="sm" variant={c ? 'secondary' : 'primary'} onClick={() => setEdit(p)}>{c ? t('reconnect') : t('connect')}</Button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <CredentialModal provider={edit} cred={edit ? creds.get(edit) || null : null} onClose={() => setEdit(null)} />
      <ConfirmDialog open={!!remove} onClose={() => setRemove(null)} onConfirm={() => { if (remove) del.mutate(remove) }} loading={del.isLoading} destructive
        title={t('cred_remove_title')} description={remove ? t('cred_remove_desc', { provider: t(`p_${remove}` as keyof C) }) : ''} confirmLabel={t('remove')} />
    </Card>
  )
}

function ServiceCard({ o }: { o: VvOverview }) {
  const { t } = useT(common)
  const on = !!o.service?.configured
  return (
    <Card>
      <div className="flex items-start gap-3">
        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]', on ? 'bg-success-bg text-success' : 'bg-warning-bg text-warning')}>
          {on ? <CheckCircleIcon className="h-5 w-5" aria-hidden="true" /> : <ExclamationTriangleIcon className="h-5 w-5" aria-hidden="true" />}
        </span>
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><ServerStackIcon className="h-4 w-4 text-muted" aria-hidden="true" />{t('service_title')}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted">{t(on ? 'service_on' : 'service_off')}</p>
        </div>
      </div>
    </Card>
  )
}

export function SettingsPanel({ feature, o }: { feature: Feature; o: VvOverview }) {
  return (
    <div className="flex flex-col gap-4">
      <EnableCard feature={feature} o={o} />
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <LimitsCard feature={feature} o={o} />
        <ServiceCard o={o} />
      </div>
      <ProvidersCard feature={feature} o={o} />
    </div>
  )
}
