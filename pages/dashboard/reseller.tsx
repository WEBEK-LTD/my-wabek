// @ts-nocheck
import { useState, useEffect } from 'react'
import { useRouter } from 'next/router'
import DashboardLayout from '@/components/layout/DashboardLayout'
import ResellerTrialChoice from '@/components/platform-growth/trial/ResellerTrialChoice'
import { useQuery, useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  PlusIcon, TrashIcon, CheckIcon, CurrencyDollarIcon, UserGroupIcon, LinkIcon, BanknotesIcon,
  ChartPieIcon, CubeIcon, MegaphoneIcon, Cog6ToothIcon, GiftIcon, ClockIcon, RocketLaunchIcon,
  ArrowRightIcon, BuildingLibraryIcon, CreditCardIcon, ArrowsRightLeftIcon, ShieldCheckIcon, BookOpenIcon,
  PaperAirplaneIcon, CalendarDaysIcon,
} from '@heroicons/react/24/outline'
import {
  Avatar, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader,
  Select, Skeleton, StatCard, StatusPill, Table, TBody, TD, TH, THead, TR, Tabs, Textarea, Tooltip, buttonClasses, cn,
} from '@/components/ui'
import { CopyButton, CopyField, ErrorState, Notice, PlanGate, SectionTitle, apiError, rich } from '@/components/settings/Shared'
import { Pagination } from '@/components/commerce/shared'
import UpgradeWall from '@/components/UpgradeWall'
import { usePlanGuard } from '@/hooks/usePlanFeature'
import { fmtMoney } from '@/components/settings/format'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/reseller'
import OwnStripeCard from '@/components/reseller/OwnStripeCard'
import { useGiftRedeem } from '@/components/billing/GiftRedeem'

// Labels below are keys of locales/dashboard/reseller.ts.
const PAYOUT_METHODS = [
  { value: 'bank_transfer', label: 'pm_bank_transfer' },
  { value: 'paypal', label: 'pm_paypal' },
  { value: 'wise', label: 'pm_wise' },
  { value: 'crypto', label: 'pm_crypto' },
]

const PAYOUT_SCHEDULES = [
  { value: 'weekly', label: 'sch_weekly' },
  { value: 'biweekly', label: 'sch_biweekly' },
  { value: 'monthly', label: 'sch_monthly' },
]
const SCHEDULE_LABEL = Object.fromEntries(PAYOUT_SCHEDULES.map(s => [s.value, s.label]))

// Label `pay_<value>`, description `pay_<value>_desc`.
const PAYMENT_OPTIONS = [
  { value: 'platform', icon: BuildingLibraryIcon },
  { value: 'stripe_own', icon: CreditCardIcon },
  { value: 'both', icon: ArrowsRightLeftIcon },
]

// `label` and `phKey` are dictionary keys; `ph` is a literal (Latin) placeholder.
const PAYOUT_FIELDS = {
  bank_transfer: [
    { k: 'bank_name', label: 'f_bank_name', ph: 'HSBC' },
    { k: 'account_name', label: 'f_account_name', phKey: 'f_account_name_ph' },
    { k: 'iban', label: 'f_iban', ph: 'GB29 NWBK 6016 1331 9268 19', ltr: true },
    { k: 'swift', label: 'f_swift', ph: 'NWBKGB2L', ltr: true },
    { k: 'country', label: 'f_country', phKey: 'f_country_ph' },
  ],
  paypal: [{ k: 'email', label: 'f_paypal_email', ph: 'your@paypal.com', ltr: true, type: 'email' }],
  wise: [
    { k: 'email', label: 'f_wise_email', ph: 'your@wise.com', ltr: true },
    { k: 'account_id', label: 'f_wise_account', ph: 'Pxxxx', ltr: true },
  ],
  crypto: [
    { k: 'network', label: 'f_network', ph: 'TRC20 / ERC20 / BEP20', ltr: true },
    { k: 'address', label: 'f_address', ph: 'T...', ltr: true, mono: true },
    { k: 'currency', label: 'f_currency', ph: 'USDT / BTC / ETH', ltr: true },
  ],
}

// Referral / campaign / payout status → `st_<status>`.
const STATUSES = ['active', 'inactive', 'completed', 'sending', 'scheduled', 'failed', 'paid', 'processing', 'pending', 'cancelled']

// Reseller plans and balances are in USD (plans saved in another currency
// before the USD-only rule show their own currency until edited).
const money = (n, currency = 'USD') => fmtMoney(Number(n || 0), currency || 'USD')
const MAX_INVITE_TRIAL_DAYS = 30 // same cap as POST /api/reseller/invites
const EMPTY_INVITE = { label: '', reseller_plan_id: '', trial_days: 14, discount_pct: 0, max_uses: '', custom_code: '' }

export default function ResellerPage() {
  // A reseller whose plan no longer includes reselling still sees their balance and can ask for it.
  if (usePlanGuard('allow_reseller').blocked) return <ResellerContent lapsed />
  return <PlanGate feature="allow_reseller"><ResellerContent /></PlanGate>
}

function ResellerContent({ lapsed = false }: { lapsed?: boolean }) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  const statusLabel = (s) => (STATUSES.includes(s) ? t(`st_${s}`) : s)
  const scheduleLabel = (s) => t(SCHEDULE_LABEL[s] || 'sch_monthly')
  const qc = useQueryClient()
  const router = useRouter()
  const [wantedTab, setTab] = useState(router.query.tab as string || 'overview')
  useEffect(() => { if (router.query.tab) setTab(router.query.tab as string) }, [router.query.tab])
  const tab = lapsed && wantedTab !== 'payouts' ? 'overview' : wantedTab

  // Handle Stripe Connect callback
  useEffect(() => {
    if (router.query.success === 'stripe_connected') {
      toast.success(t('stripeConnected'))
      router.replace('/dashboard/reseller?tab=settings', undefined, { shallow: true })
    }
    if (router.query.error) {
      const errors = ['stripe_denied', 'expired', 'stripe_error', 'server_error', 'connect_closed']
      const code = router.query.error as string
      toast.error(errors.includes(code) ? t(`err_${code}`) : t('connectError'))
      router.replace('/dashboard/reseller?tab=settings', undefined, { shallow: true })
    }
  }, [router.query])
  const [showInviteForm, setShowInviteForm] = useState(false)
  const [showPlanForm, setShowPlanForm] = useState(false)
  const [inviteForm, setInviteForm] = useState(EMPTY_INVITE)
  const EMPTY_PLAN = { id: '', base_plan_id: '', custom_name: '', custom_price_monthly: '', custom_price_yearly: '' }
  const [planForm, setPlanForm] = useState(EMPTY_PLAN)
  const [profileForm, setProfileForm] = useState(null)
  const [giftCode, setGiftCode] = useState('')
  const [toDeleteInvite, setToDeleteInvite] = useState(null)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)

  const gift = useGiftRedeem()

  const { data: profileData, isLoading, isError: profileFailed, refetch: refetchProfile } = useQuery('reseller-profile', () => axios.get('/api/reseller/profile').then(r => r.data), {
    onSuccess: (d) => { if (!profileForm && d.profile) setProfileForm(d.profile) }
  })
  const { data: plansData, isLoading: plansLoading, isError: plansFailed, refetch: refetchPlans } = useQuery('reseller-plans', () => axios.get('/api/reseller/plans').then(r => r.data), { enabled: !lapsed })
  const { data: invitesData, isLoading: invitesLoading, isError: invitesFailed, refetch: refetchInvites } = useQuery('reseller-invites', () => axios.get('/api/reseller/invites').then(r => r.data), { enabled: !lapsed })
  const { data: campData, refetch: refetchCamp } = useQuery('reseller-campaigns', () => axios.get('/api/reseller/campaigns').then(r => r.data), { enabled: !lapsed })

  const profile = profileData?.profile
  const referrals = profileData?.referrals || []
  const clientCount = profileData?.referrals_total ?? referrals.length
  const [clientsPage, setClientsPage] = useState(1)
  const clientsQ = useQuery(['reseller-clients', clientsPage], () => axios.get('/api/reseller/profile', { params: { clients_page: clientsPage } }).then(r => r.data),
    { enabled: clientsPage > 1, keepPreviousData: true })
  const clients = clientsPage > 1 ? clientsQ.data?.referrals || [] : referrals
  const payouts = profileData?.payouts || []
  const reversals = profileData?.reversals || []
  const plans = plansData?.plans || []
  const basePlans = plansData?.basePlans || []
  const invites = invitesData?.invites || []
  // Known to be impossible (no own Stripe account); while unknown the server decides.
  const noDiscount = invitesData?.can_discount === false
  const campInstances = campData?.instances || []
  const campaigns = campData?.campaigns || []
  const referralCount = campData?.referral_count || 0
  const subscriberCount = campData?.subscriber_count || 0
  const [campForm, setCampForm] = useState({ instance_id: '', message: '', target: 'all', scheduled_at: '', delay_seconds: 3 })
  const [showCampForm, setShowCampForm] = useState(false)

  const openPayoutRequest = payouts.some(p => p.status === 'pending' || p.status === 'processing')
  const requestPayoutMut = useMutation(() => axios.post('/api/reseller/payouts', {}).then(r => r.data), {
    onSuccess: () => { toast.success(t('payoutRequested')); qc.invalidateQueries('reseller-profile') },
    onError: (e: any) => toast.error(apiError(e, t('payoutRequestFailed'))),
  })

  const resume = useMutation((id: string) => axios.post('/api/reseller/campaigns', { action: 'resume', campaign_id: id }), {
    onSuccess: () => { refetchCamp() },
    onError: (e: any) => void toast.error(e?.response?.data?.code === 'instance_not_connected' ? t('campaignConnectFirst') : apiError(e, t('campaignResumeFailed'))),
  })

  // Sending campaigns advance in bounded batches: while this page is open it
  // asks for the next batch; the server cron continues otherwise.
  const sendingIds = campaigns.filter(c => c.status === 'sending').map(c => c.id).join(',')
  useEffect(() => {
    if (!sendingIds) return
    let stop = false
    const tick = async () => {
      for (const id of sendingIds.split(',')) {
        if (stop) return
        try { await axios.post('/api/reseller/campaigns', { action: 'continue', campaign_id: id }) } catch {}
      }
      if (!stop) refetchCamp()
    }
    const iv = setInterval(tick, 6000)
    tick()
    return () => { stop = true; clearInterval(iv) }
  }, [sendingIds])

  const sendCampMut = useMutation(
    body => axios.post('/api/reseller/campaigns', body).then(r => r.data),
    {
      onSuccess: r => {
        refetchCamp()
        setShowCampForm(false)
        setCampForm({ instance_id: '', message: '', target: 'all', scheduled_at: '', delay_seconds: 3 })
        toast.success(t('campaignSent', { n: r.target_count }))
      },
      onError: e => toast.error(apiError(e, t('sendError'))),
    }
  )

  const saveProfileMut = useMutation(
    (body) => axios.put('/api/reseller/profile', body),
    { onSuccess: () => { qc.invalidateQueries('reseller-profile'); toast.success(t('settingsSaved')) }, onError: e => toast.error(apiError(e, t('saveError'))) }
  )

  const createPlanMut = useMutation(
    (body) => body.id
      ? axios.put('/api/reseller/plans', { id: body.id, custom_name: body.custom_name, custom_price_monthly: body.custom_price_monthly, custom_price_yearly: body.custom_price_yearly })
      : axios.post('/api/reseller/plans', body),
    { onSuccess: (_r, body) => { qc.invalidateQueries('reseller-plans'); setShowPlanForm(false); setPlanForm(EMPTY_PLAN); toast.success(body.id ? t('planUpdated') : t('planCreated')) }, onError: e => toast.error(apiError(e, t('planError'))) }
  )
  const togglePlanMut = useMutation(
    (plan) => axios.put('/api/reseller/plans', { id: plan.id, is_active: plan.is_active === false }),
    { onSuccess: () => { qc.invalidateQueries('reseller-plans'); toast.success(t('planUpdated')) }, onError: e => toast.error(apiError(e, t('planError'))) }
  )
  const openNewPlan = () => { setPlanForm(EMPTY_PLAN); setShowPlanForm(true) }
  const openEditPlan = (plan) => {
    setPlanForm({ id: plan.id, base_plan_id: plan.base_plan_id, custom_name: plan.custom_name || '', custom_price_monthly: String(plan.custom_price_monthly ?? ''), custom_price_yearly: plan.custom_price_yearly ? String(plan.custom_price_yearly) : '' })
    setShowPlanForm(true)
  }

  const createInviteMut = useMutation(
    (body) => axios.post('/api/reseller/invites', body),
    {
      onSuccess: (r) => {
        qc.invalidateQueries('reseller-invites')
        setShowInviteForm(false)
        setInviteForm(EMPTY_INVITE)
        navigator.clipboard.writeText(r.data.url).catch(() => {})
        toast.success(t('inviteCreated'))
      },
      onError: e => toast.error(apiError(e, t('inviteError')))
    }
  )

  const deleteInviteMut = useMutation(
    id => axios.delete(`/api/reseller/invites/${id}`),
    { onSuccess: () => { qc.invalidateQueries('reseller-invites'); setToDeleteInvite(null); toast.success(t('inviteDeleted')) },
      onError: e => { setToDeleteInvite(null); toast.error(apiError(e, t('inviteDeleteError'))) } }
  )

  const disconnectStripe = () => {
    setDisconnecting(true)
    axios.post('/api/reseller/stripe-connect/disconnect')
      .then((r) => {
        qc.invalidateQueries('reseller-profile')
        if (r.data?.deauthorized === false) toast(t('disconnectPartial'), { duration: 10000 })
        else toast.success(t('stripeDisconnected'))
      })
      .catch(e => toast.error(apiError(e, t('disconnectError'))))
      .finally(() => { setDisconnecting(false); setConfirmDisconnect(false) })
  }

  const appUrl = typeof window !== 'undefined' ? window.location.origin : 'https://waabek.com'
  // Also before anything was saved: there is no application yet, let alone an approval.
  const locked = !isLoading && !profileFailed && !profile?.is_approved && tab !== 'overview' && tab !== 'settings'
  const takenBases = new Set(plans.filter(p => p.id !== planForm.id).map(p => p.base_plan_id))
  const selectedBase = basePlans.find(p => p.id === planForm.base_plan_id)
  const profit = planForm.custom_price_monthly && selectedBase ? parseFloat(planForm.custom_price_monthly) - (selectedBase.price_monthly || 0) : null
  const method = profileForm?.payout_method || 'bank_transfer'
  const details = typeof profileForm?.payout_details === 'object' && profileForm?.payout_details ? profileForm.payout_details : {}
  const setDetail = (k: string, v: string) =>
    setProfileForm(f => ({ ...f, payout_details: { ...(typeof f?.payout_details === 'object' ? f.payout_details : {}), [k]: v } }))
  const showStripe = profileForm?.payment_method === 'stripe_own' || profileForm?.payment_method === 'both'
  const showPayout = profileForm?.payment_method === 'platform' || profileForm?.payment_method === 'both'

  const tabs = [
    { id: 'overview', label: t('tab_overview'), icon: ChartPieIcon },
    { id: 'plans', label: t('tab_plans'), icon: CubeIcon, count: plans.length || undefined },
    { id: 'invites', label: t('tab_invites'), icon: LinkIcon, count: invites.length || undefined },
    { id: 'referrals', label: t('tab_referrals'), icon: UserGroupIcon, count: clientCount || undefined },
    { id: 'campaigns', label: t('tab_campaigns'), icon: MegaphoneIcon },
    { id: 'payouts', label: t('tab_payouts'), icon: BanknotesIcon },
    { id: 'settings', label: t('tab_settings'), icon: Cog6ToothIcon },
  ].filter(x => !lapsed || x.id === 'overview' || x.id === 'payouts')

  const changeTab = (id) => { setTab(id); router.replace({ pathname: router.pathname, query: { tab: id } }, undefined, { shallow: true }) }

  // Not a reseller and no plan for it: the usual upgrade page.
  if (lapsed && !isLoading && !profileFailed && !profile) return <DashboardLayout><UpgradeWall feature="allow_reseller" /></DashboardLayout>

  return (
    <DashboardLayout title={t('pageTitle')} ownPlanGate={lapsed}>
      <div className="space-y-6">
        <PageHeader
          eyebrow={t('eyebrow')}
          title={t('title')}
          description={t('description')}
          actions={<Button variant="secondary" icon={BookOpenIcon} href="/docs/guides/reseller">{t('guide')}</Button>}
        >
          <Tabs idPrefix="reseller" aria-label={t('tabsLabel')} value={tab} onChange={changeTab} tabs={tabs} />
        </PageHeader>

        {lapsed && profile && (
          <Notice tone="warning" icon={ClockIcon} title={t('lapsedTitle')}
            action={<Button size="sm" variant="secondary" href="/dashboard/billing">{t('lapsedAction')}</Button>}>
            {t('lapsedBody')}
          </Notice>
        )}

        {locked && (profile ? (
          <Notice tone="warning" icon={ClockIcon} title={t('lockedTitle')}
            action={<Button size="sm" variant="secondary" onClick={() => changeTab('overview')}>{t('backToOverview')}</Button>}>
            {t('lockedBody')}
          </Notice>
        ) : (
          <Notice tone="info" icon={RocketLaunchIcon} title={t('joinTitle')}
            action={<Button size="sm" variant="secondary" onClick={() => changeTab('settings')}>{t('applyNow')}</Button>}>
            {t('joinBody')}
          </Notice>
        ))}

        {profileFailed && ['overview', 'referrals', 'payouts', 'settings'].includes(tab) && <ErrorState onRetry={() => refetchProfile()} />}

        {/* ── Overview ───────────────────────────── */}
        {tab === 'overview' && !profileFailed && (
          <div className="space-y-5">
            {isLoading ? <Skeleton className="h-24 w-full rounded-panel" /> : !profile ? (
              <Card variant="deep" padding="lg" className="overflow-hidden">
                <div aria-hidden="true" className="pointer-events-none absolute -end-16 -top-16 h-56 w-56 rounded-full bg-brand-green/20 blur-3xl" />
                <div className="relative flex flex-wrap items-center gap-5">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><RocketLaunchIcon className="h-7 w-7" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-xl font-bold text-deep-ink">{t('joinTitle')}</h2>
                    <p className="mt-1 text-sm text-deep-muted">{t('joinBody')}</p>
                  </div>
                  <Button variant="on-deep" className="rtl:[&>svg]:rotate-180" iconEnd={ArrowRightIcon} onClick={() => changeTab('settings')}>{t('applyNow')}</Button>
                </div>
              </Card>
            ) : !profile.is_approved && (profile.approval_status === 'rejected' || profile.approval_status === 'revoked') ? (
              <Notice tone="danger" icon={ShieldCheckIcon} title={t('notActiveTitle')}>{t(profile.approval_status === 'rejected' ? 'rejectedBody' : 'revokedBody')}</Notice>
            ) : !profile.is_approved ? (
              <Notice tone="warning" icon={ClockIcon} title={t('reviewTitle')}>{t('reviewBody')}</Notice>
            ) : null}

            <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
              <StatCard label={t('statPending')} value={money(profile?.balance_pending)} icon={BanknotesIcon} loading={isLoading} />
              <StatCard label={t('statTotal')} value={money(profile?.balance_total)} icon={CurrencyDollarIcon} loading={isLoading} />
              <StatCard label={t('statReferred')} value={fmtNumber(clientCount)} icon={UserGroupIcon} loading={isLoading} />
              <StatCard label={t('statPaid')} value={money(profile?.balance_paid)} icon={CheckIcon} loading={isLoading} />
            </div>
            <p className="text-sm text-muted">{t('earningRule')}</p>

            {!lapsed && <div className="grid gap-3 sm:grid-cols-3">
              {[
                { icon: LinkIcon, title: t('qa_invite'), desc: t('qa_invite_desc'), go: () => { changeTab('invites'); if (profile?.is_approved) setShowInviteForm(true) } },
                { icon: CubeIcon, title: t('qa_prices'), desc: t('qa_prices_desc'), go: () => changeTab('plans') },
                { icon: Cog6ToothIcon, title: t('qa_payment'), desc: t('qa_payment_desc'), go: () => changeTab('settings') },
              ].map(a => (
                <button key={a.title} type="button" onClick={a.go}
                  className="group flex items-start gap-3 rounded-panel border border-line bg-surface p-5 text-start shadow-card transition hover:-translate-y-0.5 hover:shadow-card-hover">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink transition group-hover:bg-brand-gradient group-hover:text-[#04282C]"><a.icon className="h-5 w-5" aria-hidden="true" /></span>
                  <span>
                    <span className="block font-semibold text-ink">{a.title}</span>
                    <span className="mt-0.5 block text-xs text-muted">{a.desc}</span>
                  </span>
                </button>
              ))}
            </div>}

            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
              <Card padding="none">
                <CardHeader title={t('latestClients')} action={clientCount > 5 && !lapsed ? <button className="text-link hover:text-link-hover" onClick={() => changeTab('referrals')}>{t('viewAll')}</button> : undefined} divider />
                {referrals.length === 0 ? (
                  <EmptyState size="sm" icon={UserGroupIcon} title={t('noClients')} description={t('noClientsDesc')} />
                ) : (
                  <ul className="divide-y divide-line-soft">
                    {referrals.slice(0, 5).map(r => (
                      <li key={r.id} className="flex items-center gap-3 px-5 py-3">
                        <Avatar name={r.referred_user?.name || r.referred_user?.email || '?'} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink" dir="auto">{r.referred_user?.name || t('unknown')}</p>
                          <p className="truncate text-xs text-muted"><span dir="ltr">{r.referred_user?.email}</span></p>
                        </div>
                        <div className="text-end">
                          <p className="text-sm font-semibold text-success tabular">{money(r.total_earned)}</p>
                          <p className="text-xs text-muted">{r.referred_user?.created_at ? fmtDate(r.referred_user.created_at) : ''}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card className="h-fit">
                <SectionTitle icon={GiftIcon} title={t('giftTitle')} subtitle={t('giftSub')} />
                <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (giftCode) gift.redeem(giftCode, () => setGiftCode('')) }}>
                  <Field label={t('giftLabel')} srOnlyLabel className="min-w-0 flex-1">
                    <Input value={giftCode} onChange={e => setGiftCode(e.target.value.toUpperCase())} placeholder="GIFT-XXXX-XXXX" dir="ltr" className="font-mono" />
                  </Field>
                  <Button type="submit" variant="secondary" loading={gift.loading} disabled={!giftCode}>{t('redeem')}</Button>
                </form>
                {gift.dialog}
              </Card>
            </div>
          </div>
        )}

        {/* ── Plans ──────────────────────────────── */}
        {tab === 'plans' && !locked && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">{t('plansIntro')}</p>
              <Button icon={PlusIcon} onClick={openNewPlan}>{t('customPlan')}</Button>
            </div>
            {plansFailed ? <ErrorState onRetry={() => refetchPlans()} /> : plansLoading ? <Skeleton className="h-40 w-full rounded-panel" /> : plans.length === 0 ? (
              <EmptyState variant="card" icon={CubeIcon} title={t('noPlans')}
                description={t('noPlansDesc')}
                action={<Button icon={PlusIcon} onClick={openNewPlan}>{t('createPlan')}</Button>} />
            ) : (
              <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr))]">
                {plans.map(plan => {
                  const cost = plan.base_plan?.price_monthly || 0
                  const p = plan.custom_price_monthly - cost
                  const notUsd = String(plan.currency || 'USD').toUpperCase() !== 'USD'
                  return (
                    <Card key={plan.id} interactive className={plan.is_active === false ? 'opacity-70' : undefined}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-lg font-bold text-ink" dir="auto">{plan.custom_name || plan.base_plan?.name}</p>
                          <p className="text-xs text-muted">{t('basedOn', { name: plan.base_plan?.name })}</p>
                        </div>
                        {plan.is_active === false
                          ? <Badge tone="neutral" size="sm" dot>{t('inactive')}</Badge>
                          : <Badge tone="success" size="sm" dot>{t('active')}</Badge>}
                      </div>
                      <p className="mt-4 text-3xl font-bold text-ink tabular"><span dir="ltr">{money(plan.custom_price_monthly, plan.currency)}</span><span className="ms-1 text-sm font-normal text-muted">{t('perMonth')}</span></p>
                      {notUsd && <Notice tone="warning" className="mt-3">{t('planNotUsd')}</Notice>}
                      <div className="mt-4 space-y-2 rounded-card bg-surface-2 p-3 text-sm">
                        <div className="flex justify-between"><span className="text-muted">{t('yourCost')}</span><span className="tabular text-body">{t('priceMonth', { price: money(cost) })}</span></div>
                        {!notUsd && <div className="flex justify-between border-t border-line-soft pt-2"><span className="font-medium text-success">{t('yourProfit')}</span><span className="font-bold text-success tabular">{t('priceMonth', { price: money(p) })}</span></div>}
                      </div>
                      <div className="mt-3 flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => openEditPlan(plan)}>{t('editPlan')}</Button>
                        <Button size="sm" variant={plan.is_active === false ? 'secondary' : 'danger-soft'}
                          loading={togglePlanMut.isLoading && togglePlanMut.variables?.id === plan.id}
                          onClick={() => togglePlanMut.mutate(plan)}>
                          {plan.is_active === false ? t('activatePlan') : t('deactivatePlan')}
                        </Button>
                      </div>
                    </Card>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ── Invites ────────────────────────────── */}
        {tab === 'invites' && !locked && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">{!invitesFailed && t(invites.length === 1 ? 'inviteCountOne' : 'inviteCountMany', { n: invites.length })}</p>
              <Button icon={PlusIcon} onClick={() => setShowInviteForm(true)}>{t('newInvite')}</Button>
            </div>
            {invitesFailed ? <ErrorState onRetry={() => refetchInvites()} /> : invitesLoading ? <Skeleton className="h-32 w-full rounded-panel" /> : invites.length === 0 ? (
              <EmptyState variant="card" icon={LinkIcon} title={t('noInvites')} description={t('noInvitesDesc')}
                action={<Button icon={PlusIcon} onClick={() => setShowInviteForm(true)}>{t('createLink')}</Button>} />
            ) : (
              <div className="grid gap-3">
                {invites.map(invite => {
                  const url = `${appUrl}/auth/register?code=${invite.code}`
                  return (
                    <Card key={invite.id} padding="sm" className={cn(!invite.is_active && 'opacity-60')}>
                      <div className="flex flex-wrap items-start gap-3">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-ink">{invite.label || invite.code}</p>
                            <code dir="ltr" className="rounded-md bg-chip px-2 py-0.5 font-mono text-xs text-chip-ink">{invite.code}</code>
                            <Badge tone={invite.is_active ? 'success' : 'neutral'} size="sm" dot>{invite.is_active ? t('st_active') : t('inactive')}</Badge>
                          </div>
                          <CopyField value={url} />
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                            {invite.trial_days > 0 && invite.reseller_plan && <span>{t('trialDays', { n: invite.trial_days })}</span>}
                            {invite.discount_pct > 0 && <span className={noDiscount ? 'text-warning' : undefined}>{t(noDiscount ? 'discountPaused' : 'discount', { n: invite.discount_pct })}</span>}
                            <span className="tabular">{t('uses', { n: `${invite.use_count}${invite.max_uses ? `/${invite.max_uses}` : ''}` })}</span>
                            {invite.reseller_plan && <span>{t('planName', { name: invite.reseller_plan.custom_name || invite.reseller_plan.base_plan?.name })}</span>}
                          </div>
                        </div>
                        <Tooltip content={t('deleteLink')}>
                          <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('deleteNamed', { name: invite.label || invite.code })} className="text-muted hover:text-danger" onClick={() => setToDeleteInvite(invite)} />
                        </Tooltip>
                      </div>
                    </Card>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ── Referrals ──────────────────────────── */}
        {tab === 'referrals' && !locked && !profileFailed && (
          <Card padding="none">
            <CardHeader icon={UserGroupIcon} title={t('yourClients')} subtitle={t(clientCount === 1 ? 'clientCountOne' : 'clientCountMany', { n: fmtNumber(clientCount) })} divider />
            {clientsPage > 1 && clientsQ.isError ? <ErrorState className="m-5" onRetry={() => clientsQ.refetch()} /> : clientsPage > 1 && clientsQ.isLoading ? <div className="p-5"><Skeleton lines={5} /></div> : clients.length === 0 ? (
              <EmptyState size="sm" icon={UserGroupIcon} title={t('noClients')} description={t('noClientsDesc')}
                action={<Button size="sm" onClick={() => changeTab('invites')}>{t('tab_invites')}</Button>} />
            ) : (
              <Table minWidth={620} caption={t('referredClients')}>
                <THead><TR><TH>{t('th_client')}</TH><TH>{t('th_joined')}</TH><TH>{t('th_status')}</TH><TH align="end">{t('th_earned')}</TH></TR></THead>
                <TBody>
                  {clients.map(r => (
                    <TR key={r.id}>
                      <TD>
                        <div className="flex items-center gap-2.5">
                          <Avatar name={r.referred_user?.name || r.referred_user?.email || '?'} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-ink" dir="auto">{r.referred_user?.name}</p>
                            <p className="truncate text-xs text-muted"><span dir="ltr">{r.referred_user?.email}</span></p>
                          </div>
                        </div>
                      </TD>
                      <TD className="text-sm text-muted">{fmtDate(r.referred_user?.created_at)}</TD>
                      <TD><StatusPill status={r.status === 'active' ? 'completed' : 'draft'} tone={r.status === 'active' ? 'success' : 'neutral'}>{statusLabel(r.status)}</StatusPill></TD>
                      <TD align="end" className="font-semibold text-success tabular">{money(r.total_earned)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
            <Pagination page={clientsPage} total={clientCount} limit={profileData?.clients_page_size || 100} onChange={setClientsPage} />
          </Card>
        )}

        {/* ── Campaigns ──────────────────────────── */}
        {tab === 'campaigns' && !locked && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted">{t('campaignsIntro', { n: referralCount })}</p>
              {referralCount > 0 && <Button icon={PlusIcon} onClick={() => setShowCampForm(true)}>{t('newCampaign')}</Button>}
            </div>
            {referralCount === 0 && (
              <EmptyState variant="card" icon={MegaphoneIcon} title={t('noReferred')} description={t('noReferredDesc')}
                action={<Button onClick={() => changeTab('invites')}>{t('tab_invites')}</Button>} />
            )}
            {campaigns.length > 0 && (
              <Card padding="none">
                <CardHeader title={t('campaignLog')} divider />
                <Table minWidth={640} caption={t('campaignLog')}>
                  <THead><TR><TH>{t('th_date')}</TH><TH>{t('th_message')}</TH><TH align="center">{t('th_targets')}</TH><TH align="center">{t('th_sent')}</TH><TH align="center">{t('th_failed')}</TH><TH>{t('th_status')}</TH></TR></THead>
                  <TBody>
                    {campaigns.map(c => (
                      <TR key={c.id}>
                        <TD className="text-sm text-muted">{fmtDate(c.created_at)}</TD>
                        <TD className="max-w-xs"><p className="truncate text-sm text-body">{c.message}</p></TD>
                        <TD align="center" className="tabular">{c.target_count}</TD>
                        <TD align="center" className="font-semibold tabular">{c.sent_count || 0}</TD>
                        <TD align="center" className="tabular text-muted">{c.failed_count || 0}</TD>
                        <TD>
                          <StatusPill status={c.status}>{statusLabel(c.status)}</StatusPill>
                          {c.status === 'sending' && <span className="ms-2 text-xs text-muted tabular">{t('campaignProgress', { done: (c.sent_count || 0) + (c.failed_count || 0), total: c.target_count })}</span>}
                          {c.status === 'sending' && c.offline_since && <p className="mt-1 text-xs text-warning">{t('campaignOffline')}</p>}
                          {c.can_resume && (
                            <div className="mt-1.5 flex flex-col items-start gap-1.5">
                              <p className="text-xs text-muted">{t('campaignStopped')}</p>
                              <Button size="sm" variant="secondary" loading={resume.isLoading && resume.variables === c.id} onClick={() => resume.mutate(c.id)}>{t('campaignResume')}</Button>
                            </div>
                          )}
                          {c.status === 'failed' && c.error === 'account_suspended' && <p className="mt-1 text-xs text-muted">{t('campaignSuspended')}</p>}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </Card>
            )}
          </div>
        )}

        {/* ── Payouts ────────────────────────────── */}
        {tab === 'payouts' && !locked && !profileFailed && (
          <div className="space-y-5">
            <div className="grid gap-3.5 sm:grid-cols-3">
              <Card variant="deep" className="overflow-hidden">
                <div aria-hidden="true" className="pointer-events-none absolute -end-10 -top-10 h-32 w-32 rounded-full bg-brand-green/25 blur-2xl" />
                <p className="relative text-[13px] text-deep-muted">{t('nextPayout')}</p>
                <p className="relative mt-1 text-3xl font-bold text-deep-ink tabular">{money(profile?.balance_pending)}</p>
                <p className="relative mt-1 text-xs text-deep-muted">{Number(profile?.balance_pending) < 0 ? t('balanceNegative') : t('paidNextCycle', { schedule: scheduleLabel(profile?.payout_schedule) })}</p>
                <div className="relative mt-3">
                  {openPayoutRequest ? (
                    <Badge tone="warning" size="sm" dot>{t('payoutRequestPending')}</Badge>
                  ) : (
                    <Button size="xs" variant="secondary" icon={BanknotesIcon} disabled={!(Number(profile?.balance_pending) > 0)}
                      loading={requestPayoutMut.isLoading} onClick={() => requestPayoutMut.mutate()}>{t('requestPayout')}</Button>
                  )}
                </div>
              </Card>
              <StatCard label={t('statPaid')} value={money(profile?.balance_paid)} icon={CheckIcon} />
              <StatCard label={t('statTotal')} value={money(profile?.balance_total)} icon={CurrencyDollarIcon} />
            </div>
            {reversals.length > 0 && (
              <Card padding="none">
                <CardHeader title={t('reversalsTitle')} subtitle={t('reversalsSub')} divider />
                <Table minWidth={520} caption={t('reversalsTitle')}>
                  <THead><TR><TH>{t('th_date')}</TH><TH>{t('th_client')}</TH><TH>{t('th_reason')}</TH><TH align="end">{t('th_amount')}</TH></TR></THead>
                  <TBody>
                    {reversals.map(r => (
                      <TR key={r.id}>
                        <TD className="text-sm text-muted">{fmtDate(r.created_at)}</TD>
                        <TD className="text-sm text-ink">{r.referred_user?.name || r.referred_user?.email || '—'}</TD>
                        <TD className="text-sm text-muted">{t(r.source === 'dispute' ? 'reasonDispute' : 'reasonRefund')}</TD>
                        <TD align="end" className="font-semibold text-danger tabular"><span dir="ltr">{money(r.amount)}</span></TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </Card>
            )}
            <Card padding="none">
              <CardHeader title={t('payoutLog')} subtitle={t('schedule', { schedule: scheduleLabel(profile?.payout_schedule) })} divider />
              {payouts.length === 0 ? (
                <EmptyState size="sm" icon={BanknotesIcon} title={t('noPayouts')} />
              ) : (
                <Table minWidth={620} caption={t('payoutLog')}>
                  <THead><TR><TH>{t('th_date')}</TH><TH>{t('th_amount')}</TH><TH>{t('th_method')}</TH><TH>{t('th_reference')}</TH><TH>{t('th_status')}</TH></TR></THead>
                  <TBody>
                    {payouts.map(p => (
                      <TR key={p.id}>
                        <TD className="text-sm text-muted">{fmtDate(p.created_at)}</TD>
                        <TD className="font-semibold text-ink tabular">{money(p.amount)}</TD>
                        <TD className="text-sm text-muted">{(() => { const pm = PAYOUT_METHODS.find(m => m.value === p.method); return pm ? t(pm.label) : p.method })()}</TD>
                        <TD><code dir="ltr" className="font-mono text-xs text-muted">{p.reference || '—'}</code></TD>
                        <TD><StatusPill status={p.status === 'paid' ? 'completed' : p.status === 'processing' ? 'pending' : p.status} tone={p.status === 'paid' ? 'success' : p.status === 'processing' ? 'warning' : 'neutral'}>{statusLabel(p.status)}</StatusPill></TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              )}
            </Card>
          </div>
        )}

        {/* ── Settings ───────────────────────────── */}
        {tab === 'settings' && !profileFailed && (
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="space-y-5">
              <Card>
                <SectionTitle icon={CreditCardIcon} title={t('paymentMethod')} subtitle={t('paymentMethodSub')} />
                <div role="radiogroup" aria-label={t('paymentMethod')} className="grid gap-2 sm:grid-cols-3">
                  {PAYMENT_OPTIONS.map(opt => {
                    const selected = profileForm?.payment_method === opt.value
                    return (
                      <button key={opt.value} type="button" role="radio" aria-checked={selected}
                        onClick={() => setProfileForm(f => ({ ...f, payment_method: opt.value }))}
                        className={cn('rounded-card border p-4 text-start transition', selected ? 'border-brand-teal bg-chip/40 shadow-ring' : 'border-line hover:border-line-strong')}>
                        <span className={cn('flex h-9 w-9 items-center justify-center rounded-lg', selected ? 'bg-brand-gradient text-[#04282C]' : 'bg-surface-3 text-muted')}><opt.icon className="h-5 w-5" aria-hidden="true" /></span>
                        <span className="mt-3 block text-sm font-semibold text-ink">{t(`pay_${opt.value}`)}</span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted">{t(`pay_${opt.value}_desc`)}</span>
                      </button>
                    )
                  })}
                </div>
              </Card>

              <ResellerTrialChoice />

              {/* Own Stripe keys first: when active they take precedence over Connect. */}
              {showStripe && (
                <OwnStripeCard paymentMethod={profileForm?.payment_method} hasProfile={!!profile} connectConnected={!!profile?.stripe_connect_account_id} />
              )}

              {showStripe && (
                <Card>
                  <SectionTitle icon={ShieldCheckIcon} title={t('stripeAccount')} subtitle={t('stripeAccountSub')} />
                  {profile?.stripe_connect_account_id ? (
                    <div className="space-y-3">
                    <Notice tone="warning" title={t('connectLegacyTitle')}>{t('connectLegacyBody')}</Notice>
                    <div className="flex flex-wrap items-center gap-3 rounded-card border border-success/20 bg-success-bg/60 p-4">
                      <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-success text-surface"><CheckIcon className="h-5 w-5" aria-hidden="true" /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-ink">{t('stripeConnectedLabel')}</p>
                        <p className="text-xs text-muted">{t('stripeConnectedDesc')} · <span dir="ltr" className="font-mono">{String(profile.stripe_connect_account_id).replace(/^(acct_).*(.{4})$/, '$1••••$2')}</span></p>
                      </div>
                      <Button size="sm" variant="danger-soft" onClick={() => setConfirmDisconnect(true)}>{t('disconnect')}</Button>
                    </div>
                    </div>
                  ) : (
                    <Notice tone="info" title={t('connectClosedTitle')}>{t('connectClosedBody')}</Notice>
                  )}
                </Card>
              )}

              {showPayout && (
                <Card>
                  <SectionTitle icon={BanknotesIcon} title={t('receiveEarnings')} subtitle={t('receiveEarningsSub')} />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('payoutSchedule')} hint={t('payoutScheduleHint')}>
                      <Select value={profileForm?.payout_schedule || 'monthly'} onChange={e => setProfileForm(f => ({ ...f, payout_schedule: e.target.value }))} options={PAYOUT_SCHEDULES.map(o => ({ value: o.value, label: t(o.label) }))} />
                    </Field>
                    <Field label={t('payoutMethod')}>
                      <Select value={method} onChange={e => setProfileForm(f => ({ ...f, payout_method: e.target.value }))} options={PAYOUT_METHODS.map(o => ({ value: o.value, label: t(o.label) }))} />
                    </Field>
                  </div>
                  <fieldset className="mt-4 rounded-card border border-line-soft bg-surface-2/60 p-4">
                    <legend className="px-1 text-sm font-medium text-ink">{t('payoutDetails')}</legend>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {(PAYOUT_FIELDS[method] || []).map(f => (
                        <Field key={f.k} label={t(f.label)}>
                          <Input value={details[f.k] || ''} onChange={e => setDetail(f.k, e.target.value)} placeholder={f.phKey ? t(f.phKey) : f.ph} type={f.type || 'text'}
                            dir={f.ltr ? 'ltr' : undefined} className={f.mono ? 'font-mono' : undefined} />
                        </Field>
                      ))}
                    </div>
                  </fieldset>
                </Card>
              )}

              <Button size="lg" fullWidth loading={saveProfileMut.isLoading} disabled={!profileForm} onClick={() => saveProfileMut.mutate(profileForm)}>
                {profile ? t('saveSettings') : t('saveAndApply')}
              </Button>
            </div>

            <Card variant="muted" className="lg:sticky lg:top-6">
              <h3 className="font-semibold text-ink">{t('accountStatus')}</h3>
              <div className="mt-3">
                {!profile ? <Badge tone="neutral">{t('notApplied')}</Badge>
                  : profile.is_approved ? <Badge tone="success" dot>{t('approved')}</Badge>
                  : profile.approval_status === 'rejected' || profile.approval_status === 'revoked' ? <Badge tone="danger" dot>{t('notActiveTitle')}</Badge>
                  : <Badge tone="warning" dot>{t('underReview')}</Badge>}
              </div>
              <p className="mt-3 text-sm leading-relaxed text-muted">{t('secretsNote')}</p>
            </Card>
          </div>
        )}
      </div>

      {/* Create plan */}
      <Modal open={showPlanForm} onClose={() => setShowPlanForm(false)} size="lg" icon={CubeIcon} title={planForm.id ? t('planEditTitle') : t('planFormTitle')}
        description={planForm.id ? t('planEditDesc') : t('planFormDesc')}
        footer={<><Button variant="secondary" onClick={() => setShowPlanForm(false)}>{t('cancel')}</Button>
          <Button loading={createPlanMut.isLoading} disabled={!planForm.base_plan_id || !planForm.custom_price_monthly} onClick={() => createPlanMut.mutate({ ...planForm, currency: 'USD' })}>{planForm.id ? t('savePlan') : t('createPlan')}</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('basePlan')} required>
            <Select value={planForm.base_plan_id} disabled={!!planForm.id} onChange={e => setPlanForm(f => ({ ...f, base_plan_id: e.target.value }))} placeholder={t('choosePlan')}
              options={basePlans.filter(p => p.price_monthly > 0).map(p => ({ value: p.id, disabled: takenBases.has(p.id), label: t(takenBases.has(p.id) ? 'baseTaken' : 'baseOption', { name: p.name, price: money(p.price_monthly) }) }))} />
          </Field>
          <Field label={t('clientPlanName')}>
            <Input value={planForm.custom_name} onChange={e => setPlanForm(f => ({ ...f, custom_name: e.target.value }))} placeholder={t('clientPlanNamePh')} />
          </Field>
          <Field label={t('monthlyPrice')} required hint={t('usdOnlyHint')}>
            <Input type="number" min="0" step="0.01" dir="ltr" value={planForm.custom_price_monthly} onChange={e => setPlanForm(f => ({ ...f, custom_price_monthly: e.target.value }))} placeholder="49" />
          </Field>
          <Field label={t('yearlyPrice')}>
            <Input type="number" min="0" step="0.01" dir="ltr" value={planForm.custom_price_yearly} onChange={e => setPlanForm(f => ({ ...f, custom_price_yearly: e.target.value }))} placeholder="499" />
          </Field>
        </div>
        {profit !== null && (
          <div className={cn('mt-4 flex items-center justify-between rounded-card px-4 py-3 text-sm', profit >= 0 ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger')}>
            <span>{t('profitPerClient')}</span>
            <span className="font-bold tabular">{t('priceMonth', { price: money(profit) })}</span>
          </div>
        )}
      </Modal>

      {/* Create invite */}
      <Modal open={showInviteForm} onClose={() => setShowInviteForm(false)} size="lg" icon={LinkIcon} title={t('inviteFormTitle')}
        description={t('inviteFormDesc')}
        footer={<><Button variant="secondary" onClick={() => setShowInviteForm(false)}>{t('cancel')}</Button>
          <Button icon={LinkIcon} loading={createInviteMut.isLoading} onClick={() => createInviteMut.mutate({ ...inviteForm, discount_pct: noDiscount ? 0 : inviteForm.discount_pct, trial_days: inviteForm.reseller_plan_id ? inviteForm.trial_days : 0, max_uses: inviteForm.max_uses ? parseInt(inviteForm.max_uses) : null })}>{t('createAndCopy')}</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('internalLabel')}>
            <Input value={inviteForm.label} onChange={e => setInviteForm(f => ({ ...f, label: e.target.value }))} placeholder={t('internalLabelPh')} />
          </Field>
          <Field label={t('customCode')} hint={t('customCodeHint')}>
            <Input value={inviteForm.custom_code} onChange={e => setInviteForm(f => ({ ...f, custom_code: e.target.value.toUpperCase() }))} placeholder="JOHN50" dir="ltr" className="font-mono" />
          </Field>
          <Field label={t('plan')} className="sm:col-span-2">
            <Select value={inviteForm.reseller_plan_id} onChange={e => setInviteForm(f => ({ ...f, reseller_plan_id: e.target.value }))}
              options={[{ value: '', label: t('anyPlan') }, ...plans.filter(p => p.is_active !== false).map(p => ({ value: p.id, label: t('planOption', { name: p.custom_name || p.base_plan?.name, price: money(p.custom_price_monthly) }) }))]} />
          </Field>
          <Field label={t('trialDaysLabel')} hint={inviteForm.reseller_plan_id ? undefined : t('trialNeedsPlan')}>
            <Input type="number" min={0} max={MAX_INVITE_TRIAL_DAYS} dir="ltr" disabled={!inviteForm.reseller_plan_id} value={inviteForm.reseller_plan_id ? inviteForm.trial_days : 0} onChange={e => setInviteForm(f => ({ ...f, trial_days: Math.min(Math.max(parseInt(e.target.value) || 0, 0), MAX_INVITE_TRIAL_DAYS) }))} />
          </Field>
          <Field label={t('discountLabel')} hint={noDiscount ? t('discountNeedsStripe') : undefined}>
            <Input type="number" min={0} max={100} dir="ltr" disabled={noDiscount} value={noDiscount ? 0 : inviteForm.discount_pct} onChange={e => setInviteForm(f => ({ ...f, discount_pct: parseFloat(e.target.value) || 0 }))} />
          </Field>
          <Field label={t('maxUses')} hint={t('maxUsesHint')}>
            <Input type="number" dir="ltr" value={inviteForm.max_uses} onChange={e => setInviteForm(f => ({ ...f, max_uses: e.target.value }))} placeholder={t('unlimited')} />
          </Field>
        </div>
      </Modal>

      {/* Campaign */}
      <Modal open={showCampForm && referralCount > 0} onClose={() => setShowCampForm(false)} size="lg" icon={MegaphoneIcon} title={t('campFormTitle')}
        description={t('campFormDesc', { n: referralCount })}
        footer={<><Button variant="secondary" onClick={() => setShowCampForm(false)}>{t('cancel')}</Button>
          <Button icon={campForm.scheduled_at ? CalendarDaysIcon : PaperAirplaneIcon} loading={sendCampMut.isLoading} disabled={!campForm.instance_id || !campForm.message}
            onClick={() => sendCampMut.mutate({ ...campForm, scheduled_at: campForm.scheduled_at ? new Date(campForm.scheduled_at).toISOString() : undefined })}>
            {campForm.scheduled_at ? t('schedule_btn') : t('sendNow')}
          </Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('waNumber')} required error={campInstances.length === 0 ? t('noInstances') : undefined}>
            <Select value={campForm.instance_id} onChange={e => setCampForm(f => ({ ...f, instance_id: e.target.value }))} placeholder={t('chooseNumber')}
              options={campInstances.map(inst => ({ value: inst.id, label: `${inst.display_name || inst.phone_number} (${inst.instance_type === 'cloud_api' ? 'Cloud API' : 'WhatsApp Web'})` }))} />
          </Field>
          <Field label={t('audience')}>
            <Select value={campForm.target} onChange={e => setCampForm(f => ({ ...f, target: e.target.value }))}
              options={[{ value: 'all', label: t('allReferred', { n: referralCount }) }, { value: 'active', label: `${t('activeOnly')} (${subscriberCount})` }]} />
          </Field>
          <Field label={t('message')} required className="sm:col-span-2" hint={rich(t('variablesHint'), { vars: <><code dir="ltr" className="font-mono">{'{{name}}'}</code> <code dir="ltr" className="font-mono">{'{{phone}}'}</code></> })}>
            <Textarea rows={4} value={campForm.message} onChange={e => setCampForm(f => ({ ...f, message: e.target.value }))} placeholder={t('messagePh')} />
          </Field>
          <Field label={t('sendAt')} hint={t('sendAtHint')}>
            <Input type="datetime-local" dir="ltr" value={campForm.scheduled_at} onChange={e => setCampForm(f => ({ ...f, scheduled_at: e.target.value }))} />
          </Field>
          <Field label={t('delay')}>
            <Input type="number" min={1} max={30} dir="ltr" value={campForm.delay_seconds} onChange={e => setCampForm(f => ({ ...f, delay_seconds: parseInt(e.target.value) || 3 }))} />
          </Field>
        </div>
      </Modal>

      <ConfirmDialog cancelLabel={t('cancel')} destructive open={!!toDeleteInvite} onClose={() => setToDeleteInvite(null)}
        onConfirm={() => { if (toDeleteInvite) deleteInviteMut.mutate(toDeleteInvite.id) }} loading={deleteInviteMut.isLoading}
        title={t('deleteInviteTitle')} description={t('deleteInviteDesc')} confirmLabel={t('delete')} />
      <ConfirmDialog cancelLabel={t('cancel')} destructive open={confirmDisconnect} onClose={() => setConfirmDisconnect(false)} onConfirm={disconnectStripe} loading={disconnecting}
        title={t('disconnectTitle')} description={t('disconnectDesc')} confirmLabel={t('disconnect')} />
    </DashboardLayout>
  )
}
