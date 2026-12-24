// AI phone bot → Calls: this month's stats and the call log.
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useInfiniteQuery } from 'react-query'
import axios from 'axios'
import {
  ArrowRightIcon, ArrowsRightLeftIcon, ChatBubbleBottomCenterTextIcon, ClockIcon, MagnifyingGlassIcon, MicrophoneIcon, PhoneIcon,
  PhoneArrowDownLeftIcon, SparklesIcon,
} from '@heroicons/react/24/outline'
import { Badge, Card, EmptyState, SearchInput, Select, Skeleton, StatCard, Button, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/voice'
import common from '@/locales/dashboard/voice-video/common'
import { fmtDuration } from '@/lib/voice-video/texts'
import type { VvOverview } from '../shared'
import { OUTCOMES, outcomeTone } from './outcome'

type M = typeof messages.en
export interface CallListItem {
  id: string; number_id: string | null; from_number: string | null; status: string; outcome: string | null; started_at: string
  duration_seconds: number | null; summary: string | null; voicemail: boolean; has_recording: boolean; followup_status: string
  contact: { id: string; name: string | null; phone: string } | null; number: { id: string; label: string | null; phone_number: string } | null
}
interface CallsPage { calls: CallListItem[]; next_before: string | null; stats: { calls: number; minutes: number; resolved: number; booked: number; handed_off: number; avg_seconds: number } | null }

export function CallsTab({ o, numbers, onConnect }: { o: VvOverview; numbers: { id: string; label: string | null; phone_number: string }[]; onConnect: () => void }) {
  const { t, fmtNumber, fmtDateTime, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const [numberId, setNumberId] = useState('')
  const [outcome, setOutcome] = useState('')
  const [q, setQ] = useState('')
  const search = q.replace(/[^0-9+]/g, '')
  const query = useInfiniteQuery<CallsPage>(['voice-calls', numberId, outcome, search.length >= 3 ? search : ''], ({ pageParam }) => axios.get('/api/voice/calls', {
    params: { number_id: numberId || undefined, outcome: outcome || undefined, q: search.length >= 3 ? search : undefined, before: pageParam || undefined },
  }).then(r => r.data), { getNextPageParam: last => last.next_before || undefined, keepPreviousData: true, retry: false, refetchInterval: 20_000 })
  const calls = useMemo(() => (query.data?.pages || []).flatMap(p => p.calls), [query.data])
  const stats = query.data?.pages[0]?.stats
  const filtered = !!(numberId || outcome || search.length >= 3)
  const usage = o.usage!.minutes

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={t('stat_calls')} value={fmtNumber(stats?.calls ?? 0)} icon={PhoneArrowDownLeftIcon} loading={query.isLoading} sub={stats ? `${t('stat_avg')} ${fmtDuration(stats.avg_seconds)}` : undefined} />
        <StatCard label={t('stat_minutes')} value={fmtNumber(usage.used)} icon={ClockIcon} sub={usage.cap >= 0 ? t('of_cap', { cap: fmtNumber(usage.cap) }) : tc('unlimited')}
          progress={usage.cap > 0 ? Math.min(100, (usage.used / usage.cap) * 100) : undefined} subTone={usage.cap > 0 && usage.used / usage.cap >= 0.8 ? 'warning' : 'muted'} />
        <StatCard label={t('stat_resolved')} value={stats && stats.calls ? `${fmtNumber(Math.round((stats.resolved / stats.calls) * 100))}%` : '—'} icon={SparklesIcon} loading={query.isLoading}
          sub={stats ? `${fmtNumber(stats.booked)} · ${t('out_booked')} / ${t('out_order')}` : undefined} />
        <StatCard label={t('stat_handoff')} value={fmtNumber(stats?.handed_off ?? 0)} icon={ArrowsRightLeftIcon} loading={query.isLoading} />
      </div>

      <Card padding="none">
        <div className="flex flex-col gap-3 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="grid grid-cols-2 gap-2 lg:flex">
            <Select size="sm" aria-label={t('filter_all_numbers')} value={numberId} onChange={e => setNumberId(e.target.value)}
              options={[{ value: '', label: t('filter_all_numbers') }, ...numbers.map(n => ({ value: n.id, label: n.label || n.phone_number }))]} />
            <Select size="sm" aria-label={t('filter_all_outcomes')} value={outcome} onChange={e => setOutcome(e.target.value)}
              options={[{ value: '', label: t('filter_all_outcomes') }, ...OUTCOMES.map(x => ({ value: x, label: t(`out_${x}` as keyof M) }))]} />
          </div>
          <SearchInput value={q} onChange={setQ} placeholder={t('search_ph')} aria-label={t('search_aria')} size="sm" wrapperClassName="w-full lg:w-72" />
        </div>
        {query.isLoading ? (
          <div className="border-t border-line-soft p-5"><Skeleton lines={6} /></div>
        ) : query.isError ? (
          <div className="border-t border-line-soft"><LoadError onRetry={() => query.refetch()} /></div>
        ) : !calls.length ? (
          <div className="border-t border-line-soft">
            {filtered
              ? <EmptyState size="sm" icon={MagnifyingGlassIcon} title={t('no_results')} />
              : <EmptyState icon={PhoneIcon} title={t('calls_empty_title')} description={t('calls_empty_desc')} action={!numbers.length ? <Button onClick={onConnect}>{t('add_number')}</Button> : undefined} />}
          </div>
        ) : (
          <ul className="divide-y divide-line-soft border-t border-line-soft">
            {calls.map(c => {
              const caller = c.contact?.name || c.from_number || t('hidden_caller')
              const live = c.status === 'in_progress'
              return (
                <li key={c.id}>
                  <Link href={`/dashboard/voice-bot/calls/${c.id}`} className="group flex items-start gap-3 px-5 py-4 transition-colors hover:bg-surface-2 sm:px-6">
                    <span className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full', live ? 'bg-chip text-brand-ink' : 'bg-surface-3 text-muted')}>
                      <PhoneArrowDownLeftIcon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="truncate font-medium text-ink" dir={c.contact?.name || !c.from_number ? 'auto' : 'ltr'}>{caller}</span>
                        {c.contact?.name && c.from_number && <span className="text-xs text-muted" dir="ltr">{c.from_number}</span>}
                        {live ? <Badge tone="brand" size="sm" dot pulse>{t('live')}</Badge>
                          : c.outcome && <Badge tone={outcomeTone(c.outcome)} size="sm">{t(`out_${c.outcome}` as keyof M)}</Badge>}
                        {c.has_recording && <MicrophoneIcon className="h-3.5 w-3.5 text-muted" aria-label={t('has_recording')} />}
                        {c.followup_status === 'sent' && <ChatBubbleBottomCenterTextIcon className="h-3.5 w-3.5 text-success" aria-label={t('fu_sent')} />}
                        {c.followup_status === 'failed' && <ChatBubbleBottomCenterTextIcon className="h-3.5 w-3.5 text-danger" aria-label={t('fu_failed')} />}
                      </div>
                      {c.summary && <p className="mt-1 line-clamp-2 text-sm text-muted" dir="auto">{c.summary}</p>}
                      <p className="mt-1 text-xs text-muted">
                        <span title={fmtDateTime(c.started_at)}>{fmtRelative(c.started_at)}</span>
                        {c.duration_seconds !== null && <> · <span className="tabular">{fmtDuration(c.duration_seconds)}</span></>}
                        {c.number && <> · <span dir="auto">{c.number.label || c.number.phone_number}</span></>}
                      </p>
                    </div>
                    <ArrowRightIcon className="mt-2 h-4 w-4 shrink-0 text-muted opacity-0 transition-opacity group-hover:opacity-100 rtl:rotate-180" aria-hidden="true" />
                  </Link>
                </li>
              )
            })}
          </ul>
        )}
        {query.hasNextPage && (
          <div className="border-t border-line-soft px-5 py-3 text-center sm:px-6">
            <Button size="sm" variant="ghost" loading={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>{tc('load_more')}</Button>
          </div>
        )}
      </Card>
    </div>
  )
}
