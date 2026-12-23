// WhatsApp Flows dashboard — shared types, data hooks and the plan / Cloud API gate.
import React from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { DevicePhoneMobileIcon, LockClosedIcon, SparklesIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Card, Skeleton, type Tone } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/wa-flows/common'

export type FlowKind = 'booking' | 'quote'
export type FlowStatus = 'draft' | 'uploaded' | 'published' | 'deprecated' | 'error'
export type FieldMode = 'off' | 'optional' | 'required'

export interface FlowsOverview {
  allowed: boolean
  limit: number
  used: number
  instances?: { id: string; display_name: string | null; phone_number: string | null; status: string | null; provider: 'wa_web' | 'cloud_api'; cloud: boolean }[]
  has_cloud?: boolean
  appointments?: boolean
  crm?: boolean
  services?: { id: string; name: string; duration_min: number; is_public: boolean }[]
  pipelines?: { id: string; name: string; currency: string; is_default: boolean; stages: { id: string; name: string }[] }[]
  custom_fields?: { key: string; label: string; type: string; options: string[] }[]
  products?: { id: string; name: string; price: number; currency: string }[]
}

export interface FlowItem {
  id: string; instance_id: string | null; kind: FlowKind; name: string; language: 'en' | 'ar' | 'fr' | 'tr'
  settings: Record<string, any>; flow_json: Record<string, any> | null; meta_flow_id: string | null; status: FlowStatus
  validation_errors: { error?: string; message?: string; line?: number }[]
  header_text: string | null; body_text: string | null; cta_text: string | null
  sends_count: number; responses_count: number; published_at: string | null; created_at: string; updated_at: string
  endpoint_ready: boolean
  /** Live, and the saved screens differ from the ones customers open. */
  pending_changes?: boolean
}

export interface FlowSend {
  id: string; flow_id: string; contact_id: string | null; phone: string; status: 'sent' | 'failed' | 'responded'
  error: string | null; response: Record<string, any> | null; result: { appointment_id?: string; deal_id?: string; error?: string; alternatives?: string[] }
  responded_at: string | null; created_at: string
  flow?: { id: string; name: string; kind: FlowKind } | null
  contact?: { id: string; name: string | null; phone: string } | null
}

export const STATUS_TONE: Record<FlowStatus, Tone> = { draft: 'neutral', uploaded: 'info', published: 'success', deprecated: 'neutral', error: 'danger' }
export const SEND_TONE: Record<FlowSend['status'], Tone> = { sent: 'info', responded: 'success', failed: 'danger' }

export { FLOW_LANG_NAMES as LANG_NAMES } from '@/lib/wa-flows/texts'

export function useFlowsOverview() {
  return useQuery<FlowsOverview>('wa-flows-overview', () => axios.get('/api/wa-flows/overview').then(r => r.data), { staleTime: 30_000, retry: 1 })
}

/** API error → our own text for known codes, else the app-wide mapping. */
export function useFlowErrText() {
  const { t } = useT(messages)
  return (e: unknown, fallback?: string) => {
    const data = (e as { response?: { data?: { code?: string; limit?: number } } })?.response?.data
    const code = data?.code
    if (code === 'plan_limit' && typeof data?.limit === 'number') return t('limit_reached', { limit: data.limit })
    const key = code ? (`err_${code}` as keyof typeof messages.en) : null
    if (key && key in messages.en) return t(key)
    return apiError(e, fallback)
  }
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

/** Plan lock → "Cloud API number required" → children. Loading and errors included. */
export function FlowsGate({ children }: { children: (o: FlowsOverview) => React.ReactNode }) {
  const { t } = useT(messages)
  const q = useFlowsOverview()
  if (q.isLoading) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <Skeleton className="h-10 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div>
        <Card><Skeleton lines={6} /></Card>
      </div>
    )
  }
  const code = (q.error as { response?: { data?: { code?: string } } } | null)?.response?.data?.code
  if (code === 'not_migrated') return <GateCard icon={WrenchScrewdriverIcon} title={t('not_ready_title')} desc={t('not_ready_desc')} />
  if (q.isError || !q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  const o = q.data
  if (!o.allowed) {
    return <GateCard icon={LockClosedIcon} title={t('lock_title')} desc={t('lock_desc')} action={<Button href="/dashboard/billing" icon={SparklesIcon} size="lg">{t('upgrade_cta')}</Button>} />
  }
  if (!o.has_cloud) {
    return <GateCard icon={DevicePhoneMobileIcon} title={t('cloud_title')} desc={t('cloud_desc')} action={<Button href="/dashboard/instances" icon={DevicePhoneMobileIcon} size="lg">{t('cloud_cta')}</Button>} />
  }
  return <>{children(o)}</>
}
