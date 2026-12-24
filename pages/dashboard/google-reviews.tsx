// Google reviews monitoring (crm/channels, roadmap #110).
import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useInfiniteQuery, useMutation, useQueryClient } from 'react-query'
import {
  ArrowPathIcon, ChatBubbleLeftRightIcon, EllipsisHorizontalIcon, ExclamationTriangleIcon, MapPinIcon, StarIcon, SparklesIcon,
  ArrowTopRightOnSquareIcon, LinkSlashIcon, ArrowsRightLeftIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, ConfirmDialog, Dropdown, EmptyState, PageHeader, Skeleton, StatCard, Tabs } from '@/components/ui'
import UpgradeWall from '@/components/UpgradeWall'
import { LoadError } from '@/components/analytics/LoadError'
import { isPlanError, SectionHeader, ViewOnlyNote } from '@/components/growth/shared'
import {
  ConnectCard, Distribution, LocationPicker, QK, RequestsCard, ReviewItem, ReviewListSkeleton, SettingsCard, TemplatesCard,
  type GConnection, type GReview, type GStats, type GSummary, type GTemplate, needsGoogle } from '@/components/google-reviews/parts'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/reviews'

type Filter = 'all' | 'unanswered' | 'negative'
interface Data {
  configured: boolean; connection: GConnection | null; stats: GStats | null; summary: GSummary | null
  reviews: GReview[]; has_more: boolean; total?: number; templates: GTemplate[]
}

const RESULTS = ['connected', 'pick', 'denied', 'failed', 'invalid', 'plan'] as const

export default function GoogleReviewsPage() {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('channels', 'edit')
  const [filter, setFilter] = useState<Filter>('all')
  const [picking, setPicking] = useState(false)
  const [confirmOff, setConfirmOff] = useState(false)
  const reviewParam = typeof router.query.review === 'string' ? router.query.review : null

  const list = useInfiniteQuery<Data>([QK, filter, reviewParam], ({ pageParam = 1 }) =>
    axios.get('/api/google-reviews', { params: { filter, page: pageParam, ...(reviewParam ? { review: reviewParam } : {}) } }).then(r => r.data), {
    keepPreviousData: true, getNextPageParam: (last, all) => (last.has_more ? all.length + 1 : undefined),
    // The import goes on in the background: show how far it is.
    refetchInterval: d => (d?.pages[0]?.connection?.importing && !d.pages[0].connection.last_sync_error ? 5000 : false),
  })
  const { isLoading, refetch } = list
  const data = list.data?.pages[0]
  const error = data ? null : list.error

  // OAuth result (?google=…) → one toast, then a clean URL.
  useEffect(() => {
    const g = router.query.google
    if (typeof g !== 'string' || !(RESULTS as readonly string[]).includes(g)) return
    const ok = g === 'connected' || g === 'pick'
    ;(ok ? toast.success : toast.error)(t(`r_${g}` as 'r_connected'))
    router.replace('/dashboard/google-reviews', undefined, { shallow: true })
  }, [router.query.google]) // eslint-disable-line react-hooks/exhaustive-deps

  const sync = useMutation(() => axios.post('/api/google-reviews/sync'), {
    onSuccess: () => { toast.success(t('synced')); qc.invalidateQueries(QK) },
    onError: (e: unknown) => {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      toast.error(code === 'too_soon' ? t('sync_too_soon') : needsGoogle(code) ? t('err_google_auth') : t('sync_failed'))
      qc.invalidateQueries(QK)
    },
  })
  const disconnect = useMutation(() => axios.post('/api/google-reviews/disconnect'), {
    onSuccess: () => { toast.success(t('disconnected')); setConfirmOff(false); setPicking(false); qc.removeQueries('google-reviews-locations'); qc.invalidateQueries(QK) },
    onError: () => void toast.error(t('save_failed')),
  })
  const reconnect = async () => {
    try {
      const { data: d } = await axios.post('/api/google-reviews/connect')
      if (d?.url) window.location.href = d.url
    } catch { toast.error(t('r_failed')) }
  }

  const conn = data?.connection || null
  const located = !!conn?.location_name
  const stats = data?.stats
  // A new review moves the others to the next page: listed once.
  const reviews = Array.from(new Map((list.data?.pages || []).flatMap(p => p.reviews).map(r => [r.id, r])).values())
  const authError = conn?.last_sync_error === 'google_auth'

  const actions = located && !error ? (
    <div className="flex items-center gap-2">
      {canEdit && <Button variant="secondary" icon={ArrowPathIcon} loading={sync.isLoading} onClick={() => sync.mutate()}>{sync.isLoading ? t('syncing') : t('sync_now')}</Button>}
      {canEdit && (
        <Dropdown label={t('more_actions')} trigger={<span className="flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:bg-surface-2"><EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" /></span>}
          items={[
            { label: t('change_location'), icon: ArrowsRightLeftIcon, onClick: () => setPicking(true) },
            { label: t('reconnect'), icon: ArrowPathIcon, onClick: reconnect },
            ...(conn?.maps_url ? [{ label: t('open_maps'), icon: ArrowTopRightOnSquareIcon, href: conn.maps_url }] : []),
            { label: t('disconnect'), icon: LinkSlashIcon, danger: true, divider: true, onClick: () => setConfirmOff(true) },
          ]} />
      )}
    </div>
  ) : undefined

  const emptyFor: Record<Filter, { title: string; desc: string }> = {
    all: { title: t('empty_all_title'), desc: t('empty_all_desc') },
    unanswered: { title: t('empty_unanswered_title'), desc: t('empty_unanswered_desc') },
    negative: { title: t('empty_negative_title'), desc: t('empty_negative_desc') },
  }

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')} actions={actions} />

        {error ? (
          isPlanError(error) ? <UpgradeWall feature="allow_google_reviews" requiredPlan="Pro" /> : <LoadError title={t('load_failed')} onRetry={() => refetch()} />
        ) : isLoading || !data ? (
          <div className="flex flex-col gap-6" aria-busy="true">
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-[104px] rounded-card" />)}</div>
            <Card padding="none"><ReviewListSkeleton /></Card>
          </div>
        ) : !conn ? (
          <>
            <ViewOnlyNote show={!canEdit} />
            <ConnectCard configured={data.configured} canEdit={canEdit} />
          </>
        ) : !located || picking ? (
          <>
            <ViewOnlyNote show={!canEdit} />
            <LocationPicker email={conn.google_email} current={conn.location_name} canEdit={canEdit} onCancel={located ? () => setPicking(false) : undefined}
              onReconnect={reconnect} onDisconnect={() => setConfirmOff(true)} />
          </>
        ) : (
          <>
            <ViewOnlyNote show={!canEdit} />

            {/* Location + sync state */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3 shadow-card">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><MapPinIcon className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink" dir="auto">{conn.location_title}</p>
                  <p className="truncate text-xs text-muted" dir="auto">{[conn.location_address, conn.google_email].filter(Boolean).join(' · ')}</p>
                </div>
              </div>
              <span className="text-xs text-muted">{conn.last_synced_at ? t('last_sync', { when: fmtRelative(conn.last_synced_at) }) : t('never_synced')}</span>
            </div>

            {conn.importing && !conn.last_sync_error && (
              <div role="status" className="flex items-start gap-2.5 rounded-card border border-line bg-chip px-4 py-3 text-sm text-chip-ink">
                <ArrowPathIcon className="mt-0.5 h-5 w-5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                <span><span className="font-semibold">{conn.total_review_count ? t('importing_of', { n: fmtNumber(stats?.total || 0), total: fmtNumber(conn.total_review_count) }) : t('importing', { n: fmtNumber(stats?.total || 0) })}</span><br />{t('importing_hint')}</span>
              </div>
            )}

            {conn.last_sync_error && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
                <span className="flex items-start gap-2"><ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{authError ? t('err_google_auth') : t('err_sync', { error: conn.last_sync_error })}</span>
                {canEdit && authError && <Button size="sm" variant="secondary" onClick={reconnect}>{t('reconnect')}</Button>}
              </div>
            )}

            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard icon={StarIcon} label={t('stat_average')}
                value={stats?.average != null || conn.average_rating != null ? <bdi dir="ltr">{(conn.average_rating ?? stats?.average ?? 0).toFixed(1)} / 5</bdi> : '—'}
                sub={t('stat_average_sub', { n: fmtNumber(conn.total_review_count ?? stats?.total ?? 0) })} />
              <StatCard icon={ChatBubbleLeftRightIcon} label={t('stat_response')} value={stats?.responseRate != null ? `${fmtNumber(stats.responseRate)}%` : '—'}
                sub={t('stat_response_sub', { n: fmtNumber(stats?.unanswered || 0) })} subTone={stats?.unanswered ? 'warning' : 'success'}
                progress={stats?.responseRate ?? 0} progressMax={100} />
              <StatCard icon={SparklesIcon} label={t('stat_new')} value={fmtNumber(stats?.newThisMonth || 0)} />
              <StatCard icon={ExclamationTriangleIcon} label={t('stat_negative', { n: conn.negative_threshold })} value={fmtNumber(stats?.negative || 0)}
                sub={t('stat_negative_sub')} subTone={stats?.negative ? 'danger' : 'muted'} />
            </div>

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
              <Card padding="none" className="min-w-0">
                <SectionHeader title={t('reviews')} icon={StarIcon} tone="warning" />
                <div className="border-b border-line-soft px-5 py-3 sm:px-6">
                  <Tabs size="sm" variant="segmented" value={reviewParam ? '' : filter}
                    onChange={id => { if (reviewParam) router.replace('/dashboard/google-reviews', undefined, { shallow: true }); setFilter(id as Filter) }}
                    tabs={[
                      { id: 'all', label: t('f_all'), count: stats ? fmtNumber(stats.total) : undefined },
                      { id: 'unanswered', label: t('f_unanswered'), count: stats ? fmtNumber(stats.unanswered) : undefined },
                      { id: 'negative', label: t('f_negative'), count: stats ? fmtNumber(stats.negative) : undefined },
                    ]} />
                </div>
                {reviews.length === 0 ? (
                  <EmptyState icon={StarIcon} title={reviewParam ? t('empty_one_title') : emptyFor[filter].title} description={reviewParam ? t('empty_one_desc') : emptyFor[filter].desc} className="py-12" />
                ) : (
                  <ul className="divide-y divide-line-soft">
                    {reviews.map(r => <ReviewItem key={r.id} r={r} conn={conn} templates={data.templates} canEdit={canEdit} />)}
                  </ul>
                )}
                {list.hasNextPage && !reviewParam && (
                  <div className="flex justify-center border-t border-line-soft p-4">
                    <Button variant="secondary" size="sm" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{t('load_more')}</Button>
                  </div>
                )}
              </Card>

              <div className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-20">
                <Distribution stats={stats} />
                <RequestsCard summary={data.summary} />
                <SettingsCard conn={conn} canEdit={canEdit} />
                <TemplatesCard templates={data.templates} canEdit={canEdit} />
              </div>
            </div>
          </>
        )}
      </div>

      <ConfirmDialog open={confirmOff} onClose={() => setConfirmOff(false)} onConfirm={() => disconnect.mutate()} loading={disconnect.isLoading}
        title={t('disconnect_title')} description={t('disconnect_desc')} confirmLabel={t('disconnect')} cancelLabel={t('cancel')} destructive />
    </DashboardLayout>
  )
}
