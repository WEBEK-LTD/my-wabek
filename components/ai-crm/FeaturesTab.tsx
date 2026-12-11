// AI page → Features: account switch, provider status, every CRM AI feature
// with its plan status, monthly usage and settings.
import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AcademicCapIcon, BoltIcon, ChatBubbleBottomCenterTextIcon, CheckCircleIcon, CpuChipIcon, DocumentTextIcon, ExclamationTriangleIcon,
  FaceSmileIcon, LanguageIcon, MicrophoneIcon, PencilSquareIcon, SparklesIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, Field, Input, ProgressBar, Select, Switch, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/ai-crm/agent'
import common from '@/locales/dashboard/ai-crm/common'
import type { AiFeature, AiSettings, AiSettingsResp } from './shared'

type Key = keyof typeof messages.en

const FEATURES: { id: AiFeature; icon: React.ElementType }[] = [
  { id: 'agent', icon: BoltIcon }, { id: 'summary', icon: DocumentTextIcon }, { id: 'extraction', icon: PencilSquareIcon },
  { id: 'sentiment', icon: FaceSmileIcon }, { id: 'transcription', icon: MicrophoneIcon }, { id: 'translation', icon: LanguageIcon },
  { id: 'tone', icon: ChatBubbleBottomCenterTextIcon }, { id: 'coaching', icon: AcademicCapIcon },
]

export function FeaturesTab({ data, canEdit, onOpenTab }: { data: AiSettingsResp; canEdit: boolean; onOpenTab: (tab: string) => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [s, setS] = useState<AiSettings>(data.settings)
  useEffect(() => { setS(data.settings) }, [data.settings])
  const dirty = JSON.stringify(s) !== JSON.stringify(data.settings)
  const set = (p: Partial<AiSettings>) => setS(prev => ({ ...prev, ...p }))

  const save = useMutation(() => axios.put('/api/ai-crm/settings', s), {
    onSuccess: r => { qc.setQueryData('ai-crm-settings', r.data); toast.success(t('saved')) },
    onError: () => { toast.error(t('save_failed')) },
  })

  const usage = (f: AiFeature) => data.usage.find(u => u.feature === f)
  const disabled = !canEdit || !s.enabled
  const fieldOptions = [{ key: 'email', label: tc('field_email') }, { key: 'name', label: tc('field_name') }, ...data.fields.map(f => ({ key: f.key, label: f.label }))]

  const controls = (f: AiFeature, on: boolean) => {
    const off = disabled || !on
    switch (f) {
      case 'agent':
        return <Button size="sm" variant="secondary" icon={BoltIcon} onClick={() => onOpenTab('agent')} disabled={!on}>{t('setup_agent')}</Button>
      case 'summary':
        return <Switch size="sm" checked={s.summary_auto && data.access.autoSummary} disabled={off || !data.access.autoSummary} onChange={v => set({ summary_auto: v })} label={t('summary_auto')} description={t('summary_auto_desc')} />
      case 'extraction':
        return (
          <div className="space-y-3">
            <Field label={t('extract_mode')}>
              <Select size="sm" disabled={off} value={s.extract_mode} onChange={e => set({ extract_mode: e.target.value as AiSettings['extract_mode'] })}
                options={[{ value: 'suggest', label: t('extract_suggest') }, { value: 'auto', label: t('extract_auto') }, { value: 'off', label: t('extract_off') }]} />
            </Field>
            {s.extract_mode === 'auto' && (
              <Field label={t('extract_threshold', { n: Math.round(s.extract_threshold * 100) })} hint={t('extract_threshold_hint')}>
                <input type="range" min={50} max={100} step={5} disabled={off} value={Math.round(s.extract_threshold * 100)} onChange={e => set({ extract_threshold: Number(e.target.value) / 100 })}
                  className="w-full accent-[rgb(var(--brand-teal))]" aria-label={t('extract_threshold', { n: Math.round(s.extract_threshold * 100) })} />
              </Field>
            )}
            {s.extract_mode !== 'off' && (
              <div>
                <p className="text-sm font-medium text-ink">{t('extract_fields')}</p>
                <p className="text-xs text-muted">{t('extract_fields_hint')}</p>
                <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label={t('extract_fields')}>
                  {fieldOptions.map(o => {
                    const sel = s.extract_fields.includes(o.key)
                    return (
                      <button key={o.key} type="button" aria-pressed={sel} disabled={off}
                        onClick={() => set({ extract_fields: sel ? s.extract_fields.filter(k => k !== o.key) : [...s.extract_fields, o.key] })}
                        className={cn('rounded-full border px-2.5 py-1 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-60', sel ? 'border-brand-teal bg-chip font-semibold text-chip-ink' : 'border-line bg-surface text-body hover:border-line-strong')}>
                        <bdi>{o.label}</bdi>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        )
      case 'sentiment':
        return (
          <div className="space-y-3">
            <Switch size="sm" checked={s.sentiment_enabled} disabled={disabled || !data.access.features.sentiment} onChange={v => set({ sentiment_enabled: v })} label={t('feature_on')} />
            <Switch size="sm" checked={s.sentiment_routing} disabled={off} onChange={v => set({ sentiment_routing: v })} label={t('sentiment_routing')} description={t('sentiment_routing_desc')} />
          </div>
        )
      case 'transcription':
        return (
          <div className="space-y-2">
            <Switch size="sm" checked={s.transcription_enabled} disabled={disabled || !data.access.features.transcription} onChange={v => set({ transcription_enabled: v })} label={t('feature_on')} />
            {!data.configured.speech && <p className="flex items-center gap-1.5 text-xs text-warning"><ExclamationTriangleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('speech_ai')}: {t('missing')}</p>}
          </div>
        )
      case 'translation':
        return (
          <div className="space-y-2">
            <Switch size="sm" checked={s.translation_enabled} disabled={disabled || !data.access.features.translation} onChange={v => set({ translation_enabled: v })} label={t('feature_on')} />
            <p className="text-xs text-muted">{t('translation_note')}</p>
          </div>
        )
      case 'tone':
        return (
          <div className="flex flex-wrap items-center gap-3">
            <Switch size="sm" checked={s.tone_enabled} disabled={disabled || !data.access.features.tone} onChange={v => set({ tone_enabled: v })} label={t('feature_on')} />
            <Button size="xs" variant="ghost" onClick={() => onOpenTab('tone')} disabled={!data.access.features.tone}>{t('open_tone')}</Button>
          </div>
        )
      case 'coaching':
        return (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <Switch size="sm" checked={s.coaching_enabled} disabled={disabled || !data.access.features.coaching} onChange={v => set({ coaching_enabled: v })} label={t('feature_on')} />
              <Button size="xs" variant="ghost" href="/dashboard/ai-coaching" disabled={!data.access.features.coaching}>{t('open_coaching')}</Button>
            </div>
            <Field label={t('coaching_cap')}>
              <Input size="sm" type="number" dir="ltr" min={0} max={5000} disabled={off} value={s.coaching_daily_cap} onChange={e => set({ coaching_daily_cap: Math.max(0, Math.min(5000, parseInt(e.target.value) || 0)) })} />
            </Field>
          </div>
        )
    }
  }

  return (
    <div className="space-y-5">
      <Card variant="deep" padding="lg" className="relative overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute -end-10 -top-16 h-48 w-48 rounded-full bg-brand-green/25 blur-3xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><SparklesIcon className="h-6 w-6" aria-hidden="true" /></span>
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-deep-ink">{t('master')}</h2>
              <p className="mt-0.5 max-w-xl text-sm text-deep-muted">{t('master_desc')}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {([['text_ai', data.configured.text, CpuChipIcon], ['speech_ai', data.configured.speech, MicrophoneIcon]] as const).map(([k, ok, Icon]) => (
              <span key={k} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs text-deep-ink">
                <Icon className="h-4 w-4" aria-hidden="true" />{t(k)}
                <span className={cn('h-1.5 w-1.5 rounded-full', ok ? 'bg-brand-green' : 'bg-warning')} aria-hidden="true" />
                <span className="text-deep-muted">{ok ? t('connected') : t('missing')}</span>
              </span>
            ))}
            <span className="rounded-full bg-white/10 px-3 py-1.5">
              <Switch checked={s.enabled} disabled={!canEdit} onChange={v => set({ enabled: v })} aria-label={t('master')} />
            </span>
          </div>
        </div>
      </Card>

      {!canEdit && <p className="rounded-xl bg-surface-2 px-4 py-2.5 text-sm text-muted">{t('view_only')}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        {FEATURES.map(({ id, icon: Icon }) => {
          const inPlan = data.access.features[id]
          const u = usage(id)
          const limit = data.access.limits[id]
          return (
            <Card key={id} className={cn('flex flex-col gap-4', !inPlan && 'bg-surface-2')}>
              <div className="flex items-start gap-3">
                <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', inPlan ? 'bg-chip text-brand-ink' : 'bg-surface-3 text-muted')}><Icon className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold text-ink">{t(`f_${id}` as Key)}</h3>
                    {inPlan ? <Badge size="sm" tone="success" icon={CheckCircleIcon}>{t('included')}</Badge> : <Badge size="sm" tone="neutral">{t('not_included')}</Badge>}
                  </div>
                  <p className="mt-0.5 text-sm text-muted">{t(`f_${id}_desc` as Key)}</p>
                </div>
              </div>
              {inPlan ? (
                <>
                  {limit === -1 ? (
                    <p className="text-xs text-muted tabular">{t('usage_unlimited', { used: fmtNumber(u?.used || 0) })}</p>
                  ) : limit > 0 ? (
                    <ProgressBar size="xs" value={u?.used || 0} max={limit} tone={(u?.used || 0) >= limit ? 'danger' : 'gradient'}
                      label={t('usage', { used: fmtNumber(u?.used || 0), limit: fmtNumber(limit) })} />
                  ) : null}
                  <div className="mt-auto">{controls(id, inPlan)}</div>
                </>
              ) : (
                <div className="mt-auto"><Button size="sm" variant="secondary" href="/dashboard/billing" icon={SparklesIcon}>{t('upgrade')}</Button></div>
              )}
            </Card>
          )
        })}
      </div>

      {canEdit && (
        <div className={cn('sticky bottom-3 z-[2] flex justify-end transition-opacity', dirty ? 'opacity-100' : 'pointer-events-none opacity-0')} aria-hidden={!dirty}>
          <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface/95 p-2 shadow-dropdown backdrop-blur">
            <Button variant="ghost" size="sm" onClick={() => setS(data.settings)} tabIndex={dirty ? 0 : -1}>{tc('cancel')}</Button>
            <Button size="sm" icon={CheckCircleIcon} loading={save.isLoading} onClick={() => save.mutate()} tabIndex={dirty ? 0 : -1}>{t('save')}</Button>
          </div>
        </div>
      )}
    </div>
  )
}
