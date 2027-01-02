// Shared bits of the CRM AI screens (agent page, coaching, contact card, inbox layer).
import { useQuery } from 'react-query'
import axios from 'axios'
import { ClockIcon, FaceFrownIcon, FaceSmileIcon, FireIcon, LockClosedIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { useTranslation } from '@/hooks/useTranslation'
import common from '@/locales/dashboard/ai-crm/common'
import agentText from '@/locales/dashboard/ai-crm/agent'

export type AiFeature = 'agent' | 'summary' | 'extraction' | 'sentiment' | 'transcription' | 'translation' | 'tone' | 'coaching'
export type CommonKey = keyof typeof common.en

export interface AiAccess { features: Record<AiFeature, boolean>; limits: Record<AiFeature, number>; autoSummary: boolean }
export interface AiSettings {
  enabled: boolean; summary_auto: boolean; extract_mode: 'off' | 'suggest' | 'auto'; extract_threshold: number; extract_fields: string[]
  sentiment_enabled: boolean; sentiment_routing: boolean; transcription_enabled: boolean; translation_enabled: boolean
  tone_enabled: boolean; coaching_enabled: boolean; coaching_daily_cap: number
}
export interface UsageRow { feature: AiFeature; used: number; limit: number; input_tokens: number; output_tokens: number }
export interface AiSettingsResp {
  access: AiAccess; settings: AiSettings; usage: UsageRow[]; configured: { text: boolean; speech: boolean }
  fields: { key: string; label: string; type: string }[]
}

/** Account AI access + settings (shared cache key; the inbox, contact card and AI page all read it). */
export function useAiSettings(enabled = true) {
  return useQuery<AiSettingsResp>('ai-crm-settings', () => axios.get('/api/ai-crm/settings').then(r => r.data), { enabled, staleTime: 60_000, retry: false })
}

/** Whether a feature is usable now (plan + account switch + its own toggle). */
export function aiOn(d: AiSettingsResp | undefined, f: AiFeature): boolean {
  if (!d || !d.access.features[f] || !d.settings.enabled) return false
  const s = d.settings
  switch (f) {
    case 'extraction': return s.extract_mode !== 'off'
    case 'sentiment': return s.sentiment_enabled
    case 'transcription': return s.transcription_enabled
    case 'translation': return s.translation_enabled
    case 'tone': return s.tone_enabled
    case 'coaching': return s.coaching_enabled
    default: return true
  }
}

export function aiErrorCode(e: unknown): string {
  const r = (e as { response?: { status?: number; data?: { code?: string } } })?.response
  return r?.data?.code || (r?.status === 429 ? 'quota_exceeded' : 'failed')
}

/** Translated text for an AI API error. */
export function useAiErrorText() {
  const { t } = useT(common)
  return (e: unknown) => {
    const code = aiErrorCode(e)
    if (code === 'quota_exceeded') return t('quota')
    if (code === 'ai_not_configured' || code === 'stt_not_configured') return t('not_configured')
    if (code === 'no_messages') return t('no_messages')
    if (code === 'feature_off') return t('off_note')
    if (code === 'plan_feature') return t('lock_desc')
    return t('failed')
  }
}

/** Why the AI is paused for a customer (reasons of lib/ai-crm/pause.ts); empty when unknown. */
/** "30 minutes", "1 hour" in the reader's language. */
export function useWaitLabel() {
  const { lang } = useTranslation()
  return (minutes: number): string => {
    const [n, unit] = minutes % 60 ? [minutes, 'minute'] : [minutes / 60, 'hour']
    try { return new Intl.NumberFormat(lang === 'ar' ? 'ar-u-nu-latn' : lang, { style: 'unit', unit, unitDisplay: 'long' }).format(n) } catch { return `${n} ${unit}` }
  }
}

export function usePauseReason() {
  const { t } = useT(common)
  const { t: ta } = useT(agentText)
  return (reason: string | null | undefined): string =>
    reason === 'manual' ? t('paused_manual') : `r_${reason}` in agentText.en ? ta(`r_${reason}` as keyof typeof agentText.en) : ''
}

const S_TONE: Record<string, 'success' | 'neutral' | 'warning' | 'danger'> = { positive: 'success', neutral: 'neutral', negative: 'warning', angry: 'danger' }

export function SentimentBadge({ value, size = 'sm', className }: { value: string | null | undefined; size?: 'sm' | 'md'; className?: string }) {
  const { t } = useT(common)
  if (!value || !(value in S_TONE)) return null
  const Icon = value === 'positive' || value === 'neutral' ? FaceSmileIcon : FaceFrownIcon
  return <Badge tone={S_TONE[value]} size={size} icon={Icon} className={className}>{t(`s_${value}` as CommonKey)}</Badge>
}

export function IntentBadge({ value, short, size = 'sm', className }: { value: string | null | undefined; short?: boolean; size?: 'sm' | 'md'; className?: string }) {
  const { t } = useT(common)
  if (!value || value === 'none' || (short && value === 'low')) return null
  const label = short && (value === 'high' || value === 'medium') ? t(`i_short_${value}` as CommonKey) : t(`i_${value}` as CommonKey)
  return <Badge tone={value === 'high' ? 'violet' : value === 'medium' ? 'brand' : 'neutral'} size={size} icon={value === 'high' ? FireIcon : undefined} className={className}>{label}</Badge>
}

/** Upgrade card / strip when the plan does not include a feature. */
export function AiPlanLock({ title, compact, className }: { title: string; compact?: boolean; className?: string }) {
  const { t } = useT(common)
  if (compact) {
    return (
      <div className={cn('flex flex-wrap items-center gap-3 rounded-card border border-dashed border-line-strong bg-surface-2 px-4 py-3', className)}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><LockClosedIcon className="h-4 w-4" aria-hidden="true" /></span>
        <p className="min-w-0 flex-1 text-sm text-body">{title}</p>
        <Button size="sm" variant="secondary" href="/dashboard/billing">{t('lock_cta')}</Button>
      </div>
    )
  }
  return (
    <Card padding="lg" className={cn('relative overflow-hidden text-center', className)}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-brand-gradient opacity-[0.12]" />
      <span className="relative mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow">
        <LockClosedIcon className="h-7 w-7" aria-hidden="true" />
      </span>
      <h2 className="relative text-xl font-bold text-ink">{title}</h2>
      <p className="relative mx-auto mt-2 max-w-md text-sm text-muted">{t('lock_desc')}</p>
      <Button href="/dashboard/billing" icon={SparklesIcon} className="relative mt-6">{t('lock_cta')}</Button>
    </Card>
  )
}

export function AiNotMigrated() {
  const { t } = useT(common)
  return (
    <Card className="flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning-bg text-warning"><ClockIcon className="h-5 w-5" aria-hidden="true" /></span>
      <div>
        <h2 className="font-semibold text-ink">{t('not_migrated_title')}</h2>
        <p className="mt-0.5 text-sm text-muted">{t('not_migrated_desc')}</p>
      </div>
    </Card>
  )
}

/** Circular 0–100 score. */
export function ScoreDial({ value, size = 44, label }: { value: number | null; size?: number; label?: string }) {
  const v = value ?? 0
  const r = (size - 6) / 2
  const c = 2 * Math.PI * r
  const color = value === null ? 'rgb(var(--line-strong))' : v >= 75 ? 'rgb(var(--success))' : v >= 50 ? 'rgb(var(--warning))' : 'rgb(var(--danger))'
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} role="img" aria-label={label ? `${label}: ${value ?? '—'}` : String(value ?? '—')}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--track))" strokeWidth={5} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={5} strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c - (c * v) / 100} />
      </svg>
      <span className="absolute text-[12px] font-bold tabular text-ink">{value ?? '—'}</span>
    </span>
  )
}
