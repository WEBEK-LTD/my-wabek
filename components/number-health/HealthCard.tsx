import Link from 'next/link'
import { useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, CloudIcon, DevicePhoneMobileIcon, ExclamationTriangleIcon, FireIcon, InformationCircleIcon, ShieldExclamationIcon, SignalSlashIcon,
} from '@heroicons/react/24/outline'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, Donut, ProgressBar, cn } from '@/components/ui'
import { isOffline } from '@/lib/number-state'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/health'
import common from '@/locales/dashboard/number-health/common'
import { QualityLabel, SeverityBadge, errCode, useTierLabel, type Severity } from './shared'

export interface HealthEvent {
  instance_id: string; source: string; event: string | null; quality_rating: string | null
  messaging_limit_tier: string | null; number_status: string | null; web_score: number | null; created_at: string
}
export interface WebStats { sent: number; failed: number; recipients: number; repliers: number; blocks: number; peakDay: number; ageDays: number | null; daily?: Array<{ day: string; sent: number; failed: number }> }
export interface NumberHealth {
  id: string; name: string | null; phone_number: string | null; status: string; /** lib/number-state.ts */ state?: string; type: 'cloud_api' | 'wa_web'; severity: Severity
  quality_rating: string | null; messaging_limit_tier: string | null; number_status: string | null; flagged: boolean
  restriction: Record<string, unknown> | null; last_checked_at: string | null; last_error: string | null
  usage: { recipients: number; pct: number | null } | null
  web: null | { score: number; severity: Severity; failureRate: number; replyRate: number | null; blockRate: number; reasons: string[]; stats: WebStats }
  warmup: null | { status: string; days: number; today: { cap: number | null; day: number }; sent_today: number }
  history: HealthEvent[]
}

const SCORE_COLOR = (s: number) => (s >= 80 ? '#16A34A' : s >= 60 ? '#D97706' : '#DC2626')

function useEventLabel() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const tier = useTierLabel()
  return (e: HealthEvent, prev?: HealthEvent) => {
    if (e.event && ['FLAGGED', 'UNFLAGGED', 'DOWNGRADE', 'UPGRADE', 'ONBOARDING'].includes(e.event)) return t(`ev_${e.event}` as never)
    if (e.web_score !== null && e.web_score !== undefined) return t('ev_score', { score: e.web_score })
    if (e.event) return t('ev_generic', { event: e.event.toLowerCase().replace(/_/g, ' ') })
    if (prev && prev.messaging_limit_tier !== e.messaging_limit_tier && e.messaging_limit_tier) return t('ev_tier', { tier: tier(e.messaging_limit_tier) })
    return t('ev_quality', { q: tc(`q_${['GREEN', 'YELLOW', 'RED'].includes(String(e.quality_rating)) ? e.quality_rating : 'UNKNOWN'}` as never) })
  }
}

const KNOWN_STATUS = ['CONNECTED', 'FLAGGED', 'RESTRICTED', 'BANNED', 'PENDING', 'DISCONNECTED', 'RATE_LIMITED', 'UNVERIFIED']

export function HealthCard({ n, onChanged }: { n: NumberHealth; onChanged: () => void }) {
  const { t, fmtNumber, fmtRelative, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const tierLabel = useTierLabel()
  const eventLabel = useEventLabel()
  const canConnect = usePermissions().can('numbers', 'edit')
  const web = n.type === 'wa_web'
  const title = n.name || n.phone_number || '—'

  const refresh = useMutation(() => axios.post('/api/number-health/refresh', { instance_id: n.id }), {
    onSuccess: () => { toast.success(t('refreshed')); onChanged() },
    onError: (e: unknown) => {
      const c = errCode(e)
      toast.error(c === 'rate_limited' ? t('refresh_rate') : c === 'not_cloud' ? t('not_cloud') : t('refresh_failed'))
    },
  })

  const usagePct = n.usage?.pct ?? null
  return (
    <Card as="article" padding="none" className="flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 p-5">
        <div className="flex min-w-0 max-w-full items-center gap-3">
          <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl', web ? 'bg-violet-bg text-violet' : 'bg-chip text-brand-ink')}>
            {web ? <DevicePhoneMobileIcon className="h-5 w-5" aria-hidden="true" /> : <CloudIcon className="h-5 w-5" aria-hidden="true" />}
          </span>
          <div className="min-w-0">
            <h3 className="truncate font-semibold text-ink" dir="auto">{title}</h3>
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
              {n.phone_number && n.name && <span dir="ltr" className="tabular">{n.phone_number}</span>}
              <span>{web ? 'WhatsApp Web' : 'Cloud API'}</span>
            </p>
          </div>
        </div>
        <SeverityBadge severity={n.severity} />
      </div>

      {isOffline(n.state) && n.state !== 'unregistered' && (
        <p className="mx-5 -mt-1 mb-4 flex items-start gap-2 rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger"><SignalSlashIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('offline_note')}{canConnect && <> <Link href={`/dashboard/instances?reconnect=${n.id}`} className="font-semibold underline">{t('offline_cta')}</Link></>}</span></p>
      )}

      {n.warmup && n.warmup.status === 'active' && n.warmup.today.cap !== null && (
        <div className="mx-5 -mt-1 mb-3 inline-flex w-fit items-center gap-1.5 rounded-full bg-warning-bg px-2.5 py-1 text-xs font-medium text-warning">
          <FireIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {t('warmup_chip', { day: Math.max(1, n.warmup.today.day), days: n.warmup.days, cap: fmtNumber(n.warmup.today.cap) })}
        </div>
      )}

      {!web ? (
        <div className="flex flex-col gap-4 px-5 pb-5">
          {n.state === 'unregistered' && (
            <p className="flex items-start gap-2 rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger"><SignalSlashIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('unregistered_note')} <Link href={`/dashboard/instances?reconnect=${n.id}`} className="font-semibold underline">{t('unregistered_cta')}</Link></span></p>
          )}
          {n.flagged && (
            <p className="flex items-start gap-2 rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger"><ShieldExclamationIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('flagged_note')}</p>
          )}
          {n.restriction && (
            <p className="flex items-start gap-2 rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger"><ShieldExclamationIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {t('restricted_note', { detail: [n.restriction.violation_type, n.restriction.restriction_type, n.restriction.event].filter(Boolean).join(', ').toLowerCase().replace(/_/g, ' ') })}</p>
          )}
          <dl className="flex flex-wrap gap-2">
            {[
              { k: t('quality'), v: <QualityLabel quality={n.quality_rating} /> },
              { k: t('limit'), v: n.messaging_limit_tier ? tierLabel(n.messaging_limit_tier, true) : <span className="whitespace-normal font-normal text-muted">{t('limit_unknown')}</span> },
              { k: t('status'), v: n.number_status ? (KNOWN_STATUS.includes(n.number_status) ? tc(`st_${n.number_status}` as never) : n.number_status.toLowerCase().replace(/_/g, ' ')) : '—' },
            ].map((m, i) => (
              <div key={i} className="min-w-0 flex-1 basis-auto rounded-xl bg-surface-2 px-2.5 py-2.5">
                <dt className="text-2xs text-muted">{m.k}</dt>
                <dd className="mt-1 text-sm font-semibold text-ink first-letter:uppercase">{m.v}</dd>
              </div>
            ))}
          </dl>
          {n.usage && usagePct !== null && (
            <ProgressBar label={t('usage_24h')} value={Math.min(100, usagePct)} size="sm"
              tone={usagePct >= 90 ? 'danger' : usagePct >= 75 ? 'warning' : 'brand'}
              valueText={t('usage_of', { n: fmtNumber(n.usage.recipients), limit: tierLabel(n.messaging_limit_tier, true) })} />
          )}
          {n.last_error && (
            <p className="flex items-start gap-2 rounded-xl bg-warning-bg px-3 py-2 text-xs text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>{t('check_error', { error: n.last_error })}</span></p>
          )}
        </div>
      ) : (
        <WebBody n={n} />
      )}

      <div className="border-t border-line-soft px-5 py-4">
        <p className="mb-2 text-xs font-semibold text-muted">{t('history')}</p>
        {n.history.length === 0 ? (
          <p className="text-sm text-muted">{t('history_empty')}</p>
        ) : (
          <ol className="flex flex-col gap-1.5">
            {n.history.slice(0, 4).map((e, i) => (
              <li key={i} className="flex items-center justify-between gap-3 text-sm">
                <span className="flex min-w-0 items-center gap-2 text-body">
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', e.event === 'FLAGGED' || e.event === 'DOWNGRADE' ? 'bg-danger' : e.event === 'UPGRADE' || e.event === 'UNFLAGGED' ? 'bg-success' : 'bg-line-strong')} aria-hidden="true" />
                  <span className="truncate">{eventLabel(e, n.history[i + 1])}</span>
                </span>
                <time className="shrink-0 text-xs text-muted" dateTime={e.created_at}>{fmtDate(e.created_at)}</time>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-line-soft bg-surface-2 px-5 py-3">
        <p className="text-xs text-muted">{n.last_checked_at ? t('checked', { time: fmtRelative(n.last_checked_at) }) : t('never_checked')}</p>
        <Button size="sm" variant="ghost" icon={ArrowPathIcon} loading={refresh.isLoading} onClick={() => refresh.mutate()}>{t('check_now')}</Button>
      </div>
    </Card>
  )
}

function WebBody({ n }: { n: NumberHealth }) {
  const { t, fmtNumber } = useT(messages)
  const w = n.web
  if (!w) return <p className="px-5 pb-5 text-sm text-muted">{n.last_checked_at ? t('web_no_data') : t('web_not_checked')}</p>
  const s = w.stats
  const pct = (v: number | null) => (v === null ? '—' : `${fmtNumber(Math.round(v * 1000) / 10)}%`)
  const max = Math.max(1, ...(s.daily || []).map(d => d.sent))
  return (
    <div className="flex flex-col gap-4 px-5 pb-5">
      {s.sent === 0 ? (
        <p className="text-sm text-muted">{t('web_no_data')}</p>
      ) : (
        <>
          <div className="flex items-center gap-4">
            <Donut size={92} thickness={5} centerLabel={String(w.score)} centerSub="/100"
              segments={[{ label: t('web_score'), value: w.score, color: SCORE_COLOR(w.score) }, { label: '', value: 100 - w.score, color: 'transparent' }]}
              ariaLabel={`${t('web_score')}: ${t('web_score_of', { score: w.score })}`} />
            <dl className="grid flex-1 grid-cols-2 gap-x-3 gap-y-2 text-sm">
              <div><dt className="text-2xs text-muted">{t('m_sent_7d')}</dt><dd className="tabular font-semibold text-ink">{fmtNumber(s.sent)}</dd></div>
              <div><dt className="text-2xs text-muted">{t('m_failures')}</dt><dd className={cn('tabular font-semibold', w.failureRate >= 0.05 ? 'text-danger' : 'text-ink')}>{pct(w.failureRate)}</dd></div>
              <div><dt className="text-2xs text-muted">{t('m_replies')}</dt><dd className="tabular font-semibold text-ink">{pct(w.replyRate)}</dd></div>
              <div><dt className="text-2xs text-muted">{t('m_blocks')}</dt><dd className={cn('tabular font-semibold', w.blockRate >= 0.005 ? 'text-danger' : 'text-ink')}>{pct(w.blockRate)}</dd></div>
            </dl>
          </div>
          {s.daily && s.daily.length > 0 && (
            <div>
              <p className="mb-1.5 text-2xs text-muted">{t('daily_chart')}</p>
              <div className="flex h-14 items-end gap-1.5" role="img" aria-label={t('daily_chart')}>
                {s.daily.map(d => (
                  <div key={d.day} className="flex flex-1 flex-col justify-end overflow-hidden rounded-md bg-surface-3" style={{ height: '100%' }} title={`${d.day}: ${d.sent} / ${d.failed}`}>
                    <div className="bg-danger/70" style={{ height: `${(d.failed / max) * 100}%` }} />
                    <div className="bg-brand-teal" style={{ height: `${((d.sent - d.failed) / max) * 100}%` }} />
                  </div>
                ))}
              </div>
            </div>
          )}
          {w.reasons.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {w.reasons.map(r => (
                <li key={r} className="flex items-start gap-2 text-sm text-body"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />{t(`reason_${r}` as never)}</li>
              ))}
            </ul>
          )}
        </>
      )}
      <p className="flex items-start gap-1.5 text-2xs text-muted"><InformationCircleIcon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t('web_explainer')}</p>
    </div>
  )
}
