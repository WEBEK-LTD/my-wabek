// Shared CRM building blocks: badges, people, permissions, error text, dates.
import React from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { Avatar, Badge, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { useAuthStore } from '@/lib/store'
import { levelAllows, type PermLevel } from '@/lib/team-permissions'
import { friendlyError, errorBody } from '@/components/campaigns/shared'
import { scoreBand, type LifecycleStage, type TaskPriority } from '@/lib/crm/core'
import dict from '@/locales/dashboard/crm/common'
import { contactLabel } from '@/lib/channels/phone-display'
import { useLifecycleLabels } from '@/components/onboarding/useLifecycleLabels'

export type CrmKey = keyof typeof dict.en
export const useCrmT = () => useT(dict)

/* ── Data ─────────────────────────────────────────────────── */

export interface Person { id: string; name: string; email: string; avatar_url: string | null; role: string }
export interface CrmPlan { allow_crm_customers: boolean; allow_crm_dedupe: boolean; allow_lead_scoring: boolean; max_crm_custom_fields: number; max_crm_saved_views: number }

/** Owner + active team members (assignees, contact owners, mentions). */
export function usePeople(enabled = true) {
  const q = useQuery<{ people: Person[]; me: string; plan: CrmPlan }>('crm-people',
    () => axios.get('/api/crm/people').then(r => r.data), { staleTime: 60_000, retry: false, enabled })
  return { people: q.data?.people || [], me: q.data?.me || '', plan: q.data?.plan, isLoading: q.isLoading, error: q.error }
}

/** Extra option of a list of people: whoever the record belongs to, when that person left the team. */
export const formerMember = (people: { id: string }[], id: string | null | undefined, label: string) =>
  id && people.length && !people.some(p => p.id === id) ? [{ value: id, label }] : []

/** CRM section level of the signed-in person (owners / team admins: edit). */
export function useCrmAccess() {
  const u = useAuthStore(s => s.user)
  const perms = (u?.member_permissions || null) as Record<string, PermLevel> | null
  const isMember = !!u?.sub_account_of
  const admin = !isMember || u?.member_role === 'admin'
  const level: PermLevel = admin ? 'edit' : perms?.crm || (u?.member_role === 'agent' ? 'edit' : 'view')
  return {
    canView: levelAllows(level, 'view'),
    canEdit: levelAllows(level, 'edit'),
    canInbox: admin || levelAllows(perms?.inbox, 'view') || (!perms && u?.member_role === 'agent'),
  }
}

/** Plan features (shared query with the layout). */
export function usePlanFeatures() {
  const q = useQuery('plan-features', () => axios.get('/api/billing/plan-features').then(r => r.data), { staleTime: 60_000, retry: false })
  const f = (q.data?.features || {}) as Record<string, unknown>
  return {
    loaded: !!q.data,
    allowCrm: f.allow_crm !== false && f.allow_crm_customers !== false,
    allowQuotes: f.allow_quotes !== false,
    allowDedupe: f.allow_crm_dedupe !== false,
    allowScoring: f.allow_lead_scoring !== false,
    maxFields: typeof f.max_crm_custom_fields === 'number' ? (f.max_crm_custom_fields as number) : -1,
    maxViews: typeof f.max_crm_saved_views === 'number' ? (f.max_crm_saved_views as number) : -1,
  }
}

/* ── Errors ───────────────────────────────────────────────── */

export function crmErrorText(e: unknown, t: (k: CrmKey, v?: Record<string, string | number>) => string): string {
  const d = errorBody(e) as (ReturnType<typeof errorBody> & { limit?: number; code?: string }) | undefined
  switch (d?.code) {
    case 'crm_not_migrated': return t('err_not_migrated')
    case 'plan_feature': return t('err_plan')
    case 'plan_limit': return t('err_plan_limit', { limit: d.limit ?? 0 })
    case 'member_forbidden': return t('err_forbidden')
    case 'invalid_fields': case 'not_a_number': case 'not_a_date': case 'not_an_option': case 'not_a_url': return t('err_invalid_value')
  }
  return friendlyError(e, t('err_generic'))
}

/* ── Badges ───────────────────────────────────────────────── */

export const STAGE_TONE: Record<LifecycleStage, Tone> = {
  lead: 'neutral', qualified: 'info', customer: 'success', repeat: 'success', vip: 'violet', at_risk: 'warning',
}

export function StageBadge({ stage, size }: { stage: string | null | undefined; size?: 'sm' | 'md' }) {
  const { t } = useCrmT()
  const s = (stage || 'lead') as LifecycleStage
  const { label } = useLifecycleLabels()
  return <Badge tone={STAGE_TONE[s] || 'neutral'} dot size={size}>{label(s, t(`stage_${s}` as CrmKey))}</Badge>
}

export function SourceLabel({ source }: { source: string | null | undefined }) {
  const { t } = useCrmT()
  return <>{source ? t(`src_${source}` as CrmKey) : t('src_unknown')}</>
}

const PRIO_TONE: Record<TaskPriority, Tone> = { low: 'neutral', normal: 'info', high: 'warning', urgent: 'danger' }
export function PriorityBadge({ priority }: { priority: string }) {
  const { t } = useCrmT()
  const p = (priority || 'normal') as TaskPriority
  if (p === 'normal') return null
  return <Badge tone={PRIO_TONE[p]} size="sm">{t(`prio_${p}` as CrmKey)}</Badge>
}

/** Ring gauge 0–100 with the band colour. */
export function ScoreRing({ score, size = 40, className }: { score: number; size?: number; className?: string }) {
  const { t, fmtNumber } = useCrmT()
  const band = scoreBand(score)
  const r = (size - 6) / 2
  const c = 2 * Math.PI * r
  const color = band === 'hot' ? 'text-danger' : band === 'warm' ? 'text-warning' : 'text-brand-teal'
  return (
    <span className={cn('relative inline-flex shrink-0 items-center justify-center', className)} style={{ width: size, height: size }} role="img" aria-label={t('score_aria', { n: score })}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={4} className="stroke-surface-3" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={4} strokeLinecap="round"
          className={cn('stroke-current transition-[stroke-dashoffset] duration-500', color)}
          strokeDasharray={c} strokeDashoffset={c - (c * Math.max(0, Math.min(100, score))) / 100} />
      </svg>
      <span className="absolute text-[11px] font-bold tabular text-ink">{fmtNumber(score)}</span>
    </span>
  )
}

export function ScorePill({ score }: { score: number }) {
  const { t, fmtNumber } = useCrmT()
  const band = scoreBand(score)
  const tone: Tone = band === 'hot' ? 'danger' : band === 'warm' ? 'warning' : 'neutral'
  return <Badge tone={tone} size="sm" aria-label={t('score_aria', { n: score })}><span className="tabular">{fmtNumber(score)}</span> · {t(`band_${band}` as CrmKey)}</Badge>
}

/** `former`: the record belongs to someone who left the team (`person` is empty). */
export function PersonChip({ person, former, me, size = 'xs' }: { person: (Pick<Person, 'id' | 'name' | 'avatar_url'> & { former?: boolean }) | null | undefined; former?: boolean; me?: string; size?: 'xs' | 'sm' }) {
  const { t } = useCrmT()
  if (!person) return <span className="text-xs text-muted">{t(former ? 'former_member' : 'unassigned')}</span>
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Avatar name={person.name} src={person.avatar_url} size={size} />
      <span className="truncate text-xs text-body" dir="auto">{person.id === me ? t('you') : person.former ? t('former_named', { name: person.name }) : person.name}</span>
    </span>
  )
}

/* ── Dates ────────────────────────────────────────────────── */

/** <input type="datetime-local"> value in the browser's time zone. */
export function toLocalInput(d: Date | string | null | undefined): string {
  if (!d) return ''
  const x = typeof d === 'string' ? new Date(d) : d
  if (Number.isNaN(x.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}T${p(x.getHours())}:${p(x.getMinutes())}`
}
export function fromLocalInput(v: string): string | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** Contact display name: name, else +phone ('' for a channel placeholder phone). */
export const contactName = (c: { name?: string | null; phone?: string | null } | null | undefined) =>
  contactLabel(c)
