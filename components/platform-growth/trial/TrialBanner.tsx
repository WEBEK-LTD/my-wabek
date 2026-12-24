// Full-plan trial banner (#129), rendered by DashboardLayout in its banner slot.
// While a trial runs: countdown + "Choose a plan" (owners). After it ended:
// "you are on Free", the records that became read-only, "Upgrade". Otherwise
// (no trial) the layout's own plan banner (`fallback`) is shown unchanged.
// Hidden for the rest of the browser session once dismissed.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useQuery } from 'react-query'
import axios from 'axios'
import { ExclamationTriangleIcon, SparklesIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { cn } from '@/components/ui'
import { usePermissions } from '@/components/layout/usePermissions'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/trial'
import type { TrialStatus } from '@/lib/platform-growth/trial/server'
import type { LimitedKind } from '@/lib/platform-growth/trial/core'

const KINDS: LimitedKind[] = ['contacts', 'instances', 'chatbot_flows', 'quick_replies', 'segments', 'links']
const DISMISS_KEY = 'wabek_trial_banner_dismissed'

function readDismissed(): string | null {
  try { return sessionStorage.getItem(DISMISS_KEY) } catch { return null }
}

export function TrialBanner({ fallback }: { fallback?: React.ReactNode }) {
  const { t, fmtNumber } = useT(messages)
  const { isOwner } = usePermissions()
  const { data, isLoading } = useQuery<TrialStatus>('pg-trial-status', () => axios.get('/api/platform-growth/trial/status').then(r => r.data), {
    retry: false, staleTime: 5 * 60000, refetchOnWindowFocus: false,
  })
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { setDismissed(readDismissed()) }, [])
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(id)
  }, [])

  const trial = data?.trial
  if (isLoading || !trial) return <>{fallback ?? null}</>
  const endsAt = Date.parse(trial.ends_at)
  const ended = trial.status === 'expired' || endsAt <= now
  const state = ended ? 'ended' : 'active'
  // The trial's own end date drives the layout's "plan expiring" banner: never show both.
  if (dismissed === state) return null
  const dismiss = () => {
    setDismissed(state)
    try { sessionStorage.setItem(DISMISS_KEY, state) } catch { /* private mode */ }
  }

  let text: string
  let title: string
  if (!ended) {
    const ms = endsAt - now
    const hours = Math.ceil(ms / 3600000)
    const days = Math.ceil(ms / 86400000)
    title = t('active_title', { plan: trial.plan_name })
    text = hours < 24 ? t('active_hours', { n: fmtNumber(Math.max(1, hours)), plan: trial.plan_name })
      : days === 1 ? t('active_day', { plan: trial.plan_name })
      : days === 2 ? t('active_two', { plan: trial.plan_name })
      : t('active_days', { n: fmtNumber(days), plan: trial.plan_name })
  } else {
    title = t('ended_title')
    const ro = data?.read_only || {}
    const parts = KINDS.filter(k => (ro[k] || 0) > 0).map(k => t(`kind_${k}`, { n: fmtNumber(ro[k] || 0) }))
    text = parts.length ? `${t('ended_body')} ${t('ended_readonly', { list: parts.join(t('list_sep')) })}` : t('ended_body')
  }

  const urgent = !ended && endsAt - now <= 2 * 86400000
  return (
    <div role="status"
      className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2.5 text-sm sm:px-6 lg:px-9',
        ended ? 'border-warning/25 bg-warning-bg text-warning'
          : urgent ? 'border-warning/25 bg-warning-bg text-warning'
            : 'border-brand-teal/20 bg-chip/70 text-chip-ink')}>
      <span className="flex min-w-0 flex-1 items-start gap-2.5">
        {ended ? <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" /> : <SparklesIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />}
        <span className="min-w-0 leading-relaxed">
          <b className="font-semibold">{title}</b>
          <span className="opacity-90"> · {text}</span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5 ms-auto">
        {isOwner && (
          <Link href="/dashboard/billing"
            className={cn('inline-flex h-8 items-center rounded-btn px-3 text-xs font-semibold shadow-sm transition',
              ended || urgent ? 'bg-warning text-surface hover:opacity-90' : 'bg-brand-gradient text-[#04282C] hover:opacity-90')}>
            {ended ? t('ended_cta') : t('active_cta')}
          </Link>
        )}
        <button type="button" onClick={dismiss} aria-label={t('dismiss')} title={t('dismiss')}
          className="flex h-8 w-8 items-center justify-center rounded-btn text-inherit opacity-70 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10">
          <XMarkIcon className="h-4 w-4" aria-hidden="true" />
        </button>
      </span>
    </div>
  )
}

export default TrialBanner
