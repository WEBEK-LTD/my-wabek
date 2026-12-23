// Website lead capture — shared types, data hook, plan gate and small UI pieces.
import React, { createContext, useContext, useEffect, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CheckIcon, ClipboardDocumentIcon, LockClosedIcon, PhoneIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card, cn, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/lead-capture/common'
import type { ButtonConfig, ChatConfig, FormField, FormStyle } from '@/lib/lead-capture/core'

export interface PlanInfo {
  features: { allow_lead_forms: boolean; allow_wa_button: boolean; allow_chat_widget: boolean } & Record<string, boolean>
  limits: { max_lead_forms: number } & Record<string, number>
}
export interface EmbedSettings {
  public_key: string
  allowed_domains: string[]
  instance_id: string | null
  wa_phone: string | null
  button_enabled: boolean
  button_config: ButtonConfig
  chat_enabled: boolean
  chat_config: ChatConfig
  updated_at: string
}
export interface InstanceOpt { id: string; display_name: string | null; phone_number: string | null; instance_type: string | null; status: string | null }
export interface PipelineOpt { id: string; name: string; is_default: boolean; stages: { id: string; name: string }[] }
export interface CrmFieldOpt { key: string; label: string; type: string; options: string[] }
export interface Overview {
  plan: PlanInfo
  migrated: boolean
  embed?: EmbedSettings
  script_url?: string
  instances?: InstanceOpt[]
  pipelines?: PipelineOpt[]
  crm_fields?: CrmFieldOpt[]
  forms_active?: number
  kb_allowed?: boolean
  stats?: { submissions: number; button_clicks: number; chat_opens: number; handoffs: number }
}
export interface LeadForm {
  id: string; public_id: string; name: string; fields: FormField[]; create_deal: boolean
  pipeline_id: string | null; stage_id: string | null; deal_title: string | null; tags: string[]
  welcome_enabled: boolean; welcome_text: string | null; instance_id: string | null; consent_text: string | null
  submit_label: string | null; success_message: string | null; redirect_url: string | null; style: FormStyle
  is_active: boolean; submissions_count: number; last_submission_at: string | null; created_at: string; updated_at: string
}

export const OVERVIEW_KEY = 'lead-capture-overview'
export function useLeadOverview() {
  return useQuery<Overview>(OVERVIEW_KEY, () => axios.get('/api/lead-capture/overview').then(r => r.data), { staleTime: 30_000, retry: 1 })
}

/** Message for an API error: our own code first (fields_* included), then the app-wide mapping. */
export function useErrText() {
  const { t } = useT(common)
  return (e: unknown, fallback?: string) => {
    const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
    const key = code ? (`err_${code}` as keyof typeof common.en) : null
    if (key && key in common.en) return t(key)
    return apiError(e, fallback)
  }
}

export const isConnected = (i: InstanceOpt) => ['connected', 'active', 'open', 'ready'].includes(String(i.status || ''))

export function useNumberLabel() {
  const { t } = useT(common)
  return (i: InstanceOpt) => {
    const name = i.display_name || i.phone_number || i.id.slice(0, 8)
    if (!isConnected(i)) return t('number_disconnected', { name })
    return i.phone_number && i.display_name ? t('number_label', { name: i.display_name, phone: i.phone_number }) : name
  }
}

export function snippetFor(scriptUrl: string, key: string) {
  return `<script src="${scriptUrl}" data-key="${key}" async></script>`
}
export const formCode = (publicId: string) => `<div data-wabek-form="${publicId}"></div>`

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

/** Monospace code with a copy button. */
export function CodeBlock({ code, copiedMessage, className }: { code: string; copiedMessage?: string; className?: string }) {
  const { t } = useT(common)
  const [done, setDone] = useState(false)
  return (
    <div className={cn('flex items-stretch overflow-hidden rounded-field border border-line bg-surface-2', className)}>
      <pre dir="ltr" className="min-w-0 flex-1 whitespace-pre-wrap break-all px-3.5 py-3 text-start font-mono text-[12.5px] leading-relaxed text-ink">{code}</pre>
      <button type="button" onClick={async () => {
        if (await copyText(code)) { setDone(true); toast.success(copiedMessage || t('copied')); setTimeout(() => setDone(false), 1800) } else toast.error(t('copy_failed'))
      }} className="flex shrink-0 items-center gap-1.5 border-s border-line px-3 text-xs font-semibold text-muted transition hover:bg-surface hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-teal">
        {done ? <CheckIcon className="h-4 w-4 text-success" aria-hidden="true" /> : <ClipboardDocumentIcon className="h-4 w-4" aria-hidden="true" />}
        <span>{done ? t('copied') : t('copy')}</span>
      </button>
    </div>
  )
}

function GateCard({ icon: Icon, title, desc, action }: { icon: React.ElementType; title: string; desc: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-[55vh] items-center justify-center py-8">
      <div className="relative mx-auto w-full max-w-lg overflow-hidden rounded-panel border border-line bg-surface p-8 text-center shadow-card sm:p-10">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-brand-gradient opacity-[0.12]" />
        <span className="relative mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow">
          <Icon className="h-8 w-8" aria-hidden="true" />
        </span>
        <h2 className="relative mb-2 text-2xl font-bold text-ink">{title}</h2>
        <p className="relative mb-7 text-sm leading-relaxed text-muted">{desc}</p>
        {action && <div className="relative">{action}</div>}
      </div>
    </div>
  )
}

/** Loading / error / upgrade / not-migrated states around the lead-capture screens. */
export function LeadCaptureGate({ children }: { children: (o: Overview & { embed: EmbedSettings }) => React.ReactNode }) {
  const { t } = useT(common)
  const q = useLeadOverview()
  if (q.isLoading) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <Skeleton className="h-10 w-72" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div>
        <Card><Skeleton lines={8} /></Card>
      </div>
    )
  }
  if (q.isError || !q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  const o = q.data
  const f = o.plan?.features
  if (!f || (!f.allow_lead_forms && !f.allow_wa_button && !f.allow_chat_widget)) {
    return <GateCard icon={LockClosedIcon} title={t('upgrade_title')} desc={t('upgrade_desc')}
      action={<Button href="/dashboard/billing" icon={SparklesIcon} size="lg">{t('upgrade_cta')}</Button>} />
  }
  if (!o.migrated || !o.embed) return <GateCard icon={WrenchScrewdriverIcon} title={t('not_ready_title')} desc={t('not_ready_desc')} />
  return <>{children(o as Overview & { embed: EmbedSettings })}</>
}

/** A tab whose feature is not in the plan. */
export function LockedPanel({ title }: { title: string }) {
  const { t } = useT(common)
  return (
    <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><LockClosedIcon className="h-6 w-6" aria-hidden="true" /></span>
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="max-w-md text-sm text-muted">{t('locked_desc')}</p>
      <Button href="/dashboard/billing" icon={SparklesIcon} className="mt-2">{t('upgrade_cta')}</Button>
    </Card>
  )
}

/** Shown on the button / chat tabs while the account has no WhatsApp number set. */
export function NoNumberNotice({ onGo }: { onGo: () => void }) {
  const { t } = useT(common)
  return (
    <div role="status" className="flex flex-col gap-3 rounded-panel border border-warning/30 bg-warning-bg px-4 py-3.5 sm:flex-row sm:items-center">
      <PhoneIcon className="hidden h-5 w-5 shrink-0 text-warning sm:block" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-ink">{t('no_number_title')}</p>
        <p className="text-[13px] text-muted">{t('no_number_desc')}</p>
      </div>
      <Button size="sm" variant="secondary" onClick={onGo}>{t('go_install')}</Button>
    </div>
  )
}

export function ViewOnlyNotice() {
  const { t } = useT(common)
  return <p role="note" className="rounded-panel border border-line bg-surface-2 px-4 py-3 text-[13px] text-muted">{t('view_only')}</p>
}

/** Sticky save / discard bar for settings forms. */
/** The page asks before it leaves a tab whose changes are not saved. */
export const UnsavedContext = createContext<((dirty: boolean) => void) | null>(null)

export function SaveBar({ dirty, saving, onSave, onDiscard, label }: { dirty: boolean; saving: boolean; onSave: () => void; onDiscard: () => void; label?: string }) {
  const { t } = useT(common)
  const tell = useContext(UnsavedContext)
  useEffect(() => {
    if (!tell) return
    tell(dirty)
    return () => tell(false)
  }, [tell, dirty])
  if (!dirty) return null
  return (
    <div className="sticky bottom-3 z-20 mt-2 flex flex-col gap-3 rounded-panel border border-line bg-surface/95 px-4 py-3 shadow-dropdown backdrop-blur sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm font-medium text-ink">{t('unsaved')}</p>
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" onClick={onDiscard} disabled={saving}>{t('discard')}</Button>
        <Button size="sm" onClick={onSave} loading={saving}>{label || t('save')}</Button>
      </div>
    </div>
  )
}

/** Colour swatches + a free colour input. */
export function ColorField({ value, onChange, label, swatches, disabled }: { value: string; onChange: (c: string) => void; label: string; swatches: string[]; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={label}>
      {swatches.map(c => (
        <button key={c} type="button" role="radio" aria-checked={value.toUpperCase() === c.toUpperCase()} aria-label={c} disabled={disabled} onClick={() => onChange(c)}
          className={cn('h-8 w-8 rounded-full border border-black/10 ring-offset-2 dark:border-white/25 ring-offset-surface transition disabled:cursor-not-allowed', value.toUpperCase() === c.toUpperCase() ? 'ring-2 ring-ink' : 'hover:scale-110')} style={{ background: c }} />
      ))}
      <label className="relative flex h-8 items-center gap-2 rounded-full border border-line-strong ps-1 pe-3 text-xs font-medium text-muted">
        <input type="color" value={value} disabled={disabled} onChange={e => onChange(e.target.value.toUpperCase())} aria-label={label}
          className="h-6 w-6 cursor-pointer appearance-none rounded-full border-0 bg-transparent p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0" />
        <span dir="ltr" className="font-mono">{value.toUpperCase()}</span>
      </label>
    </div>
  )
}

/** Black or white text on a colour (same rule as the embed). */
export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '')
  if (!m) return '#fff'
  const n = parseInt(m[1], 16)
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 165 ? '#0b1f24' : '#fff'
}

/** WhatsApp glyph (same as the embed). */
export function WaGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.8 14.04c-.24.69-1.42 1.32-1.96 1.36-.5.05-.97.23-3.27-.68-2.77-1.09-4.52-3.92-4.66-4.1-.13-.18-1.11-1.48-1.11-2.82 0-1.34.7-2 .95-2.27.25-.27.54-.34.72-.34l.52.01c.17 0 .39-.06.61.47.23.55.78 1.89.85 2.03.07.14.11.3.02.48-.09.18-.14.3-.27.46-.14.16-.29.36-.41.48-.14.14-.28.29-.12.56.16.27.71 1.17 1.52 1.9 1.05.93 1.93 1.22 2.2 1.36.27.14.43.11.59-.07.16-.18.68-.79.86-1.07.18-.27.36-.23.61-.14.25.09 1.59.75 1.86.89.27.14.45.2.52.32.07.11.07.66-.17 1.35Z" />
    </svg>
  )
}

/** A browser-window frame for previews (skeleton page, no invented content). */
export function BrowserFrame({ label, children, className }: { label: string; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-hidden rounded-panel border border-line bg-surface shadow-card', className)} dir="ltr">
      <div className="flex items-center gap-2 border-b border-line bg-surface-2 px-3 py-2">
        <span className="flex gap-1.5" aria-hidden="true"><i className="h-2.5 w-2.5 rounded-full bg-[#F28B9B]" /><i className="h-2.5 w-2.5 rounded-full bg-[#F5C26B]" /><i className="h-2.5 w-2.5 rounded-full bg-[#8BE07A]" /></span>
        <span className="ms-2 flex-1 truncate rounded-md bg-surface px-2 py-0.5 text-center text-[11px] text-muted">{label}</span>
      </div>
      <div className="relative bg-[#F4F7F8] dark:bg-[#0E1A1D]">{children}</div>
    </div>
  )
}

/** Grey placeholder blocks standing for "your page content" in previews. */
export function PageSkeleton() {
  return (
    <div className="flex flex-col gap-3 p-5" aria-hidden="true">
      <div className="h-5 w-2/5 rounded bg-black/[0.07] dark:bg-white/[0.08]" />
      <div className="h-3 w-4/5 rounded bg-black/[0.05] dark:bg-white/[0.06]" />
      <div className="h-3 w-3/5 rounded bg-black/[0.05] dark:bg-white/[0.06]" />
      <div className="mt-2 grid grid-cols-3 gap-3">
        {[0, 1, 2].map(i => <div key={i} className="h-20 rounded-lg bg-black/[0.05] dark:bg-white/[0.06]" />)}
      </div>
      <div className="h-3 w-4/5 rounded bg-black/[0.05] dark:bg-white/[0.06]" />
      <div className="h-3 w-2/3 rounded bg-black/[0.05] dark:bg-white/[0.06]" />
    </div>
  )
}

/** Section heading inside a padded Card (title + wrapping description + action). */
export function SectionTitle({ title, subtitle, icon: Icon, action, as: H = 'h2' }: { title: React.ReactNode; subtitle?: React.ReactNode; icon?: React.ElementType; action?: React.ReactNode; as?: 'h2' | 'h3' }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 gap-3">
        {Icon && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink">
            <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
          </span>
        )}
        <div className="min-w-0">
          <H className="text-[16px] font-semibold leading-snug text-ink">{title}</H>
          {subtitle && <p className="mt-1 text-[13px] leading-relaxed text-muted">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  )
}
