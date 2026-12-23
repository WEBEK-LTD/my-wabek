import React, { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import AdminLayout from '@/components/layout/AdminLayout'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, BanknotesIcon, BuildingStorefrontIcon, ClockIcon, CreditCardIcon, DevicePhoneMobileIcon,
  EllipsisHorizontalIcon, EyeIcon, FunnelIcon, ShieldCheckIcon, UserGroupIcon, XMarkIcon,
} from '@heroicons/react/24/outline'
import {
  Avatar, Badge, Button, Card, DataTable, Dropdown, EmptyState, PageHeader, SearchInput, Select, StatCard, StatusPill,
} from '@/components/ui'
import type { Column, Tone } from '@/components/ui'
import { useAuthStore } from '@/lib/store'
import { useApiError, useAdminT, usd } from '@/components/admin/i18n'
import { ErrorState, Pagination } from '@/components/admin/shared'
import { UserDrawer } from '@/components/admin/users/UserDrawer'
import type { AdminPlanRef, AdminUser, UserUpdateBody } from '@/components/admin/users/types'
import { useUserNoteText } from '@/components/admin/users/notes'
import messages from '@/locales/admin/subscriptions'

const PAGE = 20

// 'reseller' = billed on a reseller's own Stripe account (paid to the reseller).
type Source = 'stripe' | 'apple' | 'google' | 'reseller' | 'manual'
interface AdminSubscription {
  id: string
  user_id: string
  plan_id: string | null
  stripe_subscription_id: string | null
  status: string
  billing_cycle: 'monthly' | 'yearly' | string | null
  current_period_start: string | null
  current_period_end: string | null
  cancel_at_period_end: boolean | null
  created_at: string
  source: Source
  payment_method?: string | null
  /** Plan price for the billing cycle (null for plans assigned by an admin or billed by a reseller). */
  amount: number | null
  user: AdminUser | null
  plan: { id: string; name: string; price_monthly?: number | null; price_yearly?: number | null } | null
}
interface ListResponse { subscriptions: AdminSubscription[]; total: number; page: number; limit: number; stripe_dashboard: string }
interface Summary { paying: number; trialing: number; mrr: number; stripe: number; apple: number; google?: number; reseller?: number; manual: number; manual_paid?: number; cancelling: number }

function useDebounced<T>(value: T, delay = 400) {
  const [v, setV] = useState(value)
  useEffect(() => { const id = setTimeout(() => setV(value), delay); return () => clearTimeout(id) }, [value, delay])
  return v
}

const SOURCE_TONE: Record<Source, Tone> = { stripe: 'violet', apple: 'info', google: 'success', reseller: 'success', manual: 'neutral' }
const SOURCE_ICON: Record<Source, React.ElementType> = { stripe: CreditCardIcon, apple: DevicePhoneMobileIcon, google: DevicePhoneMobileIcon, reseller: BuildingStorefrontIcon, manual: ShieldCheckIcon }

export default function AdminSubscriptionsPage() {
  const { t, tn, fmtDate, fmtNumber } = useAdminT(messages)
  const apiError = useApiError()
  const noteText = useUserNoteText()
  const qc = useQueryClient()
  const router = useRouter()
  const me = useAuthStore(s => s.user)
  const [rawSearch, setRawSearch] = useState('')
  const search = useDebounced(rawSearch)
  const [page, setPage] = useState(1)
  const [statusF, setStatusF] = useState('all')
  const [sourceF, setSourceF] = useState('all')
  const [selected, setSelected] = useState<AdminUser | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  // /admin/subscriptions?q=<email> (links from other admin pages).
  useEffect(() => {
    if (!router.isReady) return
    const q = router.query.q
    if (typeof q === 'string' && q) setRawSearch(q)
  }, [router.isReady]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setPage(1) }, [search, statusF, sourceF])
  const filtering = statusF !== 'all' || sourceF !== 'all'

  const filterParams = () => {
    const params = new URLSearchParams()
    if (search) params.set('q', search)
    if (statusF !== 'all') params.set('status', statusF)
    if (sourceF !== 'all') params.set('source', sourceF)
    return params
  }

  // Search, filters and pagination run on the server.
  const { data, isLoading, isError, refetch, isFetching } = useQuery<ListResponse>(
    ['admin-subscriptions', search, statusF, sourceF, page],
    () => {
      const params = filterParams()
      params.set('page', String(page))
      params.set('limit', String(PAGE))
      return axios.get(`/api/admin/subscriptions?${params.toString()}`).then(r => r.data)
    },
    { keepPreviousData: true },
  )
  const { data: summaryData, isLoading: summaryLoading } = useQuery<{ summary: Summary }>(
    'admin-subscriptions-summary',
    () => axios.get('/api/admin/subscriptions?summary=1').then(r => r.data),
  )
  const { data: plansData } = useQuery<{ plans: AdminPlanRef[] }>('admin-plans-list', () => axios.get('/api/admin/plans').then(r => r.data))
  const plans = plansData?.plans || []
  const rows = useMemo(() => data?.subscriptions || [], [data])
  const sum = summaryData?.summary
  const billed = (sum?.stripe ?? 0) + (sum?.apple ?? 0) + (sum?.google ?? 0)
  const pct = (n: number) => (billed ? Math.round((n / billed) * 100) : 0)

  const updateMut = useMutation(
    ({ id, body }: { id: string; body: UserUpdateBody; label: string }) => axios.put(`/api/admin/users/${id}`, body).then(r => r.data as { user?: Partial<AdminUser>; notes?: string[] }),
    {
      onMutate: () => setSaveError(null),
      onSuccess: (res, vars) => {
        qc.invalidateQueries('admin-subscriptions')
        qc.invalidateQueries('admin-subscriptions-summary')
        qc.invalidateQueries('admin-users')
        qc.invalidateQueries(['admin-user-detail', vars.id])
        toast.success(vars.label)
        for (const n of res?.notes || []) toast(noteText(n))
        if (res?.user && selected?.id === vars.id) {
          const merged = { ...selected, ...res.user } as AdminUser
          merged.plans = merged.plan_id ? (plans.find(p => p.id === merged.plan_id) || selected.plans || null) : null
          setSelected(merged)
        }
      },
      onError: (e) => {
        const msg = apiError(e, t('updateFailed'))
        setSaveError(msg)
        toast.error(msg)
      },
    },
  )
  const save = (id: string, body: UserUpdateBody, label: string) => updateMut.mutateAsync({ id, body, label })
  const openUser = (s: AdminSubscription) => { if (s.user) { setSaveError(null); setSelected(s.user) } }

  const exportCsv = async () => {
    setExporting(true)
    try {
      const params = filterParams()
      params.set('export', 'csv')
      const res = await axios.get(`/api/admin/subscriptions?${params.toString()}`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data as Blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `subscribers-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      toast.error(apiError(e, t('exportFailed')))
    } finally {
      setExporting(false)
    }
  }

  const statusLabel: Record<string, string> = {
    active: t('statusActive'), trialing: t('statusTrialing'), past_due: t('statusPastDue'), cancelled: t('statusCancelled'), paused: t('statusPaused'),
  }
  const statusTone: Record<string, Tone> = { active: 'success', trialing: 'warning', past_due: 'danger', cancelled: 'neutral', paused: 'neutral' }
  const sourceLabel: Record<Source, string> = { stripe: t('sourceStripe'), apple: t('sourceApple'), google: t('sourceGoogle'), reseller: t('sourceReseller'), manual: t('sourceManual') }
  const stripeUrl = (s: AdminSubscription) => `${data?.stripe_dashboard || 'https://dashboard.stripe.com'}/subscriptions/${encodeURIComponent(s.stripe_subscription_id || '')}`

  const columns: Column<AdminSubscription>[] = [
    {
      key: 'user', header: t('user'),
      cell: s => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={s.user?.name || s.user?.email || '?'} size="sm" />
          <div className="min-w-0">
            <p className="max-w-[180px] truncate font-medium text-ink" dir="auto">{s.user?.name || '—'}</p>
            <p dir="ltr" className="max-w-[180px] truncate text-start text-xs text-muted">{s.user?.email || '—'}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'plan', header: t('plan'),
      cell: s => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone="brand">{s.plan?.name || '—'}</Badge>
          <span className="text-2xs text-muted">{s.billing_cycle === 'yearly' ? t('yearly') : t('monthly')}</span>
        </div>
      ),
    },
    {
      key: 'source', header: t('source'),
      cell: s => (
        <div className="flex flex-col items-start gap-1">
          <Badge tone={SOURCE_TONE[s.source]} icon={SOURCE_ICON[s.source]}>{sourceLabel[s.source]}</Badge>
          {s.source === 'apple' && <span className="text-2xs text-muted">{t('appStoreManaged')}</span>}
          {s.source === 'google' && <span className="text-2xs text-muted">{t('playManaged')}</span>}
          {s.source === 'manual' && s.payment_method && <span className="text-2xs text-muted">{t('paidToSupport')}</span>}
          {s.source === 'reseller' && <span className="text-2xs text-muted">{t('billedByReseller')}</span>}
        </div>
      ),
    },
    {
      key: 'status', header: t('status'),
      cell: s => <StatusPill status={s.status} tone={statusTone[s.status] || 'neutral'} pulse={false}>{statusLabel[s.status] || s.status}</StatusPill>,
    },
    {
      key: 'amount', header: t('amount'), hideBelow: 'md',
      cell: s => s.amount === null
        ? <span className="text-xs text-muted">{s.source === 'reseller' ? t('billedByReseller') : t('notBilled')}</span>
        : <span className="tabular whitespace-nowrap text-sm font-medium text-ink" dir="ltr">{usd(s.amount)}<span className="text-xs font-normal text-muted">{s.billing_cycle === 'yearly' ? t('perYear') : t('perMonth')}</span></span>,
    },
    { key: 'started', header: t('started'), hideBelow: 'lg', cell: s => <span className="tabular whitespace-nowrap text-xs text-muted">{fmtDate(s.created_at)}</span> },
    {
      key: 'period', header: t('renewsEnds'), hideBelow: 'sm',
      cell: s => {
        if (!s.current_period_end) return <span className="text-xs text-muted">—</span>
        const ending = !!s.cancel_at_period_end || s.status === 'cancelled'
        return (
          <div className="flex flex-col">
            <span className={`tabular whitespace-nowrap text-xs ${ending ? 'text-warning' : 'text-muted'}`}>
              {ending ? t('ends', { date: fmtDate(s.current_period_end) }) : t('renews', { date: fmtDate(s.current_period_end) })}
            </span>
            {s.cancel_at_period_end && s.status !== 'cancelled' && <span className="text-2xs text-muted">{t('cancelsAtPeriodEnd')}</span>}
          </div>
        )
      },
    },
    {
      key: 'actions', header: <span className="sr-only">{t('actions')}</span>, align: 'end',
      cell: s => (
        <div onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
          <Dropdown
            label={t('actionsFor', { email: s.user?.email || '' })}
            triggerClassName="h-9 w-9 justify-center rounded-xl hover:bg-surface-3"
            trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
            width="w-64"
            items={[
              { label: t('viewUser'), icon: EyeIcon, disabled: !s.user, onClick: () => openUser(s) },
              ...(s.source === 'stripe'
                ? [{ label: t('openInStripe'), icon: ArrowTopRightOnSquareIcon, divider: true, onClick: () => { window.open(stripeUrl(s), '_blank', 'noopener,noreferrer') } }]
                : s.source === 'apple'
                  ? [{ label: t('appStoreManaged'), icon: DevicePhoneMobileIcon, divider: true, disabled: true }]
                  : s.source === 'google'
                  ? [{ label: t('playManaged'), icon: DevicePhoneMobileIcon, divider: true, disabled: true }]
                  : s.source === 'reseller'
                    ? [{ label: t('billedByReseller'), icon: BuildingStorefrontIcon, divider: true, disabled: true }]
                    : []),
            ]}
          />
        </div>
      ),
    },
  ]

  const clearFilters = () => { setStatusF('all'); setSourceF('all') }

  return (
    <AdminLayout title={t('subscribers')}>
      <PageHeader className="mb-6"
        eyebrow={t('administration')}
        title={t('subscribers')}
        description={t('pageDescription')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="neutral" size="md" className="tabular">{tn('subscriberCount', data?.total ?? 0, { n: fmtNumber(data?.total ?? 0) })}</Badge>
            <Button size="sm" variant="secondary" icon={ArrowDownTrayIcon} loading={exporting} disabled={!data?.total} onClick={exportCsv}>{t('exportCsv')}</Button>
          </div>
        }
      />

      <div className="mb-6 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(210px,1fr))]">
        <StatCard loading={summaryLoading} icon={UserGroupIcon} label={t('payingSubscribers')}
          value={fmtNumber(sum?.paying ?? 0)}
          sub={sum?.cancelling ? t('cancellingAtPeriodEnd', { n: fmtNumber(sum.cancelling) })
            : sum?.reseller ? t('resellerBilledCount', { n: fmtNumber(sum.reseller) }) : undefined}
          subTone={sum?.cancelling ? 'warning' : 'muted'} />
        <StatCard loading={summaryLoading} icon={ClockIcon} label={t('trials')}
          value={fmtNumber(sum?.trialing ?? 0)} sub={t('trialsNotInMrr')} />
        <StatCard loading={summaryLoading} icon={BanknotesIcon} label={t('mrr')}
          value={<span dir="ltr">{usd(sum?.mrr ?? 0)}</span>} sub={t('mrrHint')} subTone="brand" />
        <StatCard loading={summaryLoading} icon={CreditCardIcon} label={t('stripeAppleGoogle')}
          value={<span dir="ltr">{fmtNumber(sum?.stripe ?? 0)}<span className="text-lg text-muted"> / {fmtNumber(sum?.apple ?? 0)} / {fmtNumber(sum?.google ?? 0)}</span></span>}
          progress={sum?.stripe ?? 0} progressMax={Math.max(1, billed)}
          sub={t('splitShare3', { stripe: fmtNumber(pct(sum?.stripe ?? 0)), apple: fmtNumber(pct(sum?.apple ?? 0)), google: fmtNumber(pct(sum?.google ?? 0)), manual: fmtNumber(sum?.manual ?? 0), paid: fmtNumber(sum?.manual_paid ?? 0) })} />
      </div>

      <Card padding="none">
        <div className="flex flex-col gap-3 border-b border-line-soft p-4 lg:flex-row lg:items-center">
          <SearchInput value={rawSearch} onChange={setRawSearch} placeholder={t('searchNameEmail')} size="sm" wrapperClassName="lg:max-w-sm lg:flex-1" />
          <div className="flex flex-wrap items-center gap-2">
            <FunnelIcon className="hidden h-4 w-4 text-muted sm:block" aria-hidden="true" />
            <Select size="sm" aria-label={t('filterStatus')} value={statusF} onChange={e => setStatusF(e.target.value)} className="min-w-[140px]"
              options={[
                { value: 'all', label: t('allStatuses') },
                { value: 'active', label: t('statusActive') },
                { value: 'trialing', label: t('statusTrialing') },
                { value: 'past_due', label: t('statusPastDue') },
                { value: 'cancelled', label: t('statusCancelled') },
                { value: 'paused', label: t('statusPaused') },
              ]} />
            <Select size="sm" aria-label={t('filterSource')} value={sourceF} onChange={e => setSourceF(e.target.value)} className="min-w-[140px]"
              options={[
                { value: 'all', label: t('allSources') },
                { value: 'stripe', label: t('sourceStripe') },
                { value: 'apple', label: t('sourceApple') },
                { value: 'google', label: t('sourceGoogle') },
                { value: 'reseller', label: t('sourceReseller') },
                { value: 'manual', label: t('sourceManual') },
              ]} />
            {filtering && <Button size="sm" variant="ghost" icon={XMarkIcon} onClick={clearFilters}>{t('clear')}</Button>}
          </div>
        </div>

        {isError ? <div className="p-4"><ErrorState onRetry={() => refetch()} /></div> : (
          <div className={isFetching && !isLoading ? 'opacity-70 transition-opacity' : 'transition-opacity'}>
            <DataTable
              rows={rows}
              loading={isLoading}
              skeletonRows={8}
              rowKey={s => s.id}
              columns={columns}
              minWidth={760}
              dense
              caption={t('subscribersList')}
              onRowClick={openUser}
              empty={<EmptyState size="sm" icon={CreditCardIcon}
                title={search || filtering ? t('noMatchingSubscribers') : t('noSubscribersYet')}
                description={search || filtering ? t('tryAnotherSearchClear') : t('noSubscribersHint')}
                action={(search || filtering) ? <Button size="sm" variant="secondary" onClick={() => { setRawSearch(''); clearFilters() }}>{t('clearSearch')}</Button> : undefined} />}
            />
          </div>
        )}
        <Pagination page={page} total={data?.total || 0} pageSize={PAGE} onChange={setPage} />
      </Card>

      <UserDrawer
        user={selected}
        plans={plans}
        onClose={() => setSelected(null)}
        onSave={save}
        saving={updateMut.isLoading}
        error={saveError}
        isSelf={!!selected && selected.id === me?.id}
      />
    </AdminLayout>
  )
}
