// @ts-nocheck
import { useState, useEffect } from 'react'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { useQuery, useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  CreditCardIcon, ArrowTopRightOnSquareIcon, BoltIcon, LockClosedIcon, CalendarDaysIcon,
  ArrowPathIcon, ExclamationTriangleIcon, ReceiptPercentIcon, DevicePhoneMobileIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import { useRouter } from 'next/router'
import { Badge, Button, Card, ConfirmDialog, EmptyState, PageHeader, Skeleton, Spinner, Tabs } from '@/components/ui'
import { ErrorState, Notice, apiError } from '@/components/settings/Shared'
import { PlanCard, popularPlanId, yearlySaving } from '@/components/billing/PlanCard'
import { UsageMeters, GiftCodeCard } from '@/components/billing/UsageMeters'
import { HowToUpgradePanel, RequestPlanDialog } from '@/components/billing/HowToUpgrade'
import { googleManageUrl } from '@/lib/store-iap/products'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/billing'
import { useGiftRedeem } from '@/components/billing/GiftRedeem'
import { usePaymentReturn } from '@/hooks/usePaymentReturn'
import { refreshPlan } from '@/lib/plan-queries'

const WIX_UPGRADE_URL = 'https://www.wix.com/apps/upgrade/48cfce94-1e3d-4d09-a34d-e5f41e5b0469'

export default function BillingPage() {
  const { t, fmtDate } = useT(messages)
  const router = useRouter()
  const qc = useQueryClient()
  const [cycle, setCycle] = useState('monthly')
  const [alreadySubscribed, setAlreadySubscribed] = useState<string | null>(null)
  const [pendingPlanId, setPendingPlanId] = useState<string | null>(null)

  // Wix-origin accounts buy and change plans inside Wix only (Wix Internal
  // Pricing requirement): this page shows their plan and the way into Wix.
  const { data: meData, isLoading: meLoading } = useQuery('me', () => axios.get('/api/auth/me').then(r => r.data))
  const me = meData?.user

  const isWix = !!me?.wix_instance_id

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery('billing', () => axios.get('/api/billing').then(r => r.data), {
    refetchOnWindowFocus: true, staleTime: 0,
    enabled: !meLoading,
  })

  // Usage for the meters (same stats the home page uses).
  const { data: statsData, isLoading: statsLoading } = useQuery('billing-usage', () => axios.get('/api/dashboard/stats').then(r => r.data), {
    enabled: !meLoading, staleTime: 60000, retry: false,
  })
  const usage = statsData?.stats ? {
    // What the plan's limit counts: sent messages and API verification codes.
    messages: statsData.stats.messages_used_this_month ?? statsData.stats.sent_this_month ?? 0,
    contacts: statsData.stats.total_contacts || 0,
    // A QR code nobody has scanned yet is not a number.
    instances: (statsData.instances || []).filter(i => i.phone_number !== 'pending').length,
  } : null

  const plans = data?.plans || []
  const popularId = popularPlanId(plans)
  const sub = data?.subscription
  const currentPlanId = sub?.plan_id || null
  // Who bills the subscription: stripe / stripe_connect / reseller (the
  // reseller's own Stripe account) / apple / manual (gift or admin).
  const sid = String(sub?.stripe_subscription_id || '')
  const provider = sub?.provider || (sid ? (sid.startsWith('apple:') ? 'apple' : sid.startsWith('google:') ? 'google' : sid.startsWith('rs:') ? 'reseller' : 'stripe') : 'manual')
  const isManualSub = provider === 'manual'
  const isApple = provider === 'apple'
  const isGoogle = provider === 'google'
  // Website checkout switch (Admin → Settings → Billing): off → "How to upgrade" + "Request this plan".
  const checkoutOff = !!data && data.web_checkout_enabled === false
  const channels = data?.upgrade_channels || {}
  const [requested, setRequested] = useState<{ plan: any; cycle: string } | null>(null)
  const isResellerBilled = provider === 'reseller'
  const isStripeSub = provider === 'stripe' || provider === 'stripe_connect' || isResellerBilled
  const pastDue = sub?.status === 'past_due'
  const isMember = !!data?.is_member || !!me?.member_role
  const canManage = isStripeSub && !isMember
  const periodEnd = sub?.current_period_end ? new Date(sub.current_period_end) : null
  const hasYearly = plans.some(p => p.price_yearly > 0)
  const maxSaving = Math.max(0, ...plans.map(yearlySaving))
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelOffered, setCancelOffered] = useState(false)

  useEffect(() => {
    if (router.query.success) {
      setPaid(true)
      router.replace('/dashboard/billing', undefined, { shallow: true })
    }
    if (router.query.cancelled) {
      toast(t('paymentCancelled'))
      router.replace('/dashboard/billing', undefined, { shallow: true })
    }
  }, [router.query])

  // The provider confirms the payment to our server a moment after the visitor is back.
  const [paid, setPaid] = useState(false)
  const payment = usePaymentReturn(paid && !meLoading, async () => {
    const r = await refetch()
    return !!r.data?.subscription?.stripe_subscription_id
  })
  useEffect(() => {
    if (payment.state !== 'done') return
    toast.success(t('subActivated'))
    void refreshPlan(qc)
    payment.dismiss()
  }, [payment.state]) // eslint-disable-line react-hooks/exhaustive-deps

  const checkoutMut = useMutation(
    body => axios.post('/api/billing', { action: 'checkout', ...body }).then(r => r.data),
    { onSuccess: d => { if (d.url) window.location.href = d.url }, onError: e => {
      const msg = apiError(e, t('stripeError'))
      // Website checkout switched off since the page loaded → show How to upgrade.
      if (e?.response?.data?.code === 'web_checkout_disabled') {
        toast(t('checkoutDisabled'))
        qc.invalidateQueries('billing')
        return
      }
      // Already subscribed (Stripe) → plan changes / cancellation go through Manage billing.
      if (e?.response?.data?.code === 'already_subscribed') {
        setAlreadySubscribed(msg)
        return
      }
      toast.error(msg)
    }, onSettled: () => setPendingPlanId(null) }
  )
  const portalMut = useMutation(
    () => axios.post('/api/billing', { action: 'portal' }).then(r => r.data),
    { onSuccess: d => { if (d.url) window.location.href = d.url }, onError: e => {
      // A reseller's Stripe account without a customer portal: cancel here instead.
      if (e?.response?.data?.can_cancel) setCancelOffered(true)
      toast.error(apiError(e, t('portalNotConfigured')))
    } }
  )
  const cancelMut = useMutation(
    () => axios.post('/api/billing', { action: 'cancel' }).then(r => r.data),
    {
      onSuccess: d => {
        setCancelOpen(false)
        toast.success(d?.current_period_end ? t('cancelled', { date: fmtDate(d.current_period_end) }) : t('cancelledNoDate'))
        qc.invalidateQueries('billing')
      },
      onError: e => toast.error(apiError(e, t('stripeError'))),
    }
  )
  const gift = useGiftRedeem()

  if (meLoading) {
    return (
      <DashboardLayout title={t('pageTitle')}>
        <div className="flex items-center justify-center gap-3 py-20 text-sm text-muted">
          <Spinner className="h-5 w-5 text-brand-ink" />
          {t('loading')}
        </div>
      </DashboardLayout>
    )
  }

  const choose = (plan, planCycle) => {
    if (checkoutOff) { setRequested({ plan, cycle: planCycle }); return }
    setPendingPlanId(plan.id)
    checkoutMut.mutate({ plan_id: plan.id, billing_cycle: planCycle, reseller_plan_id: plan.reseller_plan_id })
  }

  // Sub-account: the owner's plan applies; nothing to buy here.
  if (data?.sub_account) {
    return (
      <DashboardLayout title={t('pageTitle')}>
        <div className="space-y-6">
          <PageHeader eyebrow={t('eyebrow')} title={t('title')} />
          <Notice tone="info" icon={UserGroupIcon} title={t('subAccountTitle')}>{t('subAccountBody')}</Notice>
        </div>
      </DashboardLayout>
    )
  }

  const manageButton = (variant) => canManage ? (
    <Button variant={variant} icon={ArrowTopRightOnSquareIcon} loading={portalMut.isLoading} onClick={() => portalMut.mutate()}>{variant === 'secondary' ? t('manageBilling') : t('manageSub')}</Button>
  ) : isApple ? (
    <Button variant={variant} icon={DevicePhoneMobileIcon} href="https://apps.apple.com/account/subscriptions" target="_blank" rel="noopener noreferrer">{t('appStoreOpen')}</Button>
  ) : isGoogle ? (
    <Button variant={variant} icon={DevicePhoneMobileIcon} href={googleManageUrl(null)} target="_blank" rel="noopener noreferrer">{t('playOpen')}</Button>
  ) : undefined

  return (
    <DashboardLayout title={t('pageTitle')}>
      <div className="space-y-6">
        <PageHeader
          eyebrow={t('eyebrow')}
          title={t('title')}
          description={isWix ? undefined : checkoutOff && !isStripeSub ? t('descriptionOff') : t('description')}
          actions={manageButton('secondary')}
        />

        {isMember && <Notice tone="info">{t('memberNotice')}</Notice>}
        {payment.state === 'waiting' && (
          <Notice tone="info" icon={ArrowPathIcon} title={t('confirmingTitle')}>{t('confirmingBody')}</Notice>
        )}
        {payment.state === 'late' && (
          <Notice tone="warning" icon={ExclamationTriangleIcon} title={t('confirmLateTitle')}
            action={<Button size="sm" variant="secondary" loading={isFetching} onClick={() => refetch().then(r => { if (r.data?.subscription?.stripe_subscription_id) { payment.dismiss(); void refreshPlan(qc) } })}>{t('checkAgain')}</Button>}>
            {t('confirmLateBody')}
          </Notice>
        )}
        {isWix && !isMember && !isApple && !isGoogle && (
          <Notice tone="info" title={t('wixTitle')}
            action={<Button size="sm" icon={ArrowTopRightOnSquareIcon} href={`${WIX_UPGRADE_URL}?appInstanceId=${encodeURIComponent(me.wix_instance_id)}`} target="_blank" rel="noopener noreferrer">{t('wixOpen')}</Button>}>
            {t('wixBody')}
          </Notice>
        )}
        {isApple && (
          <Notice tone="info" icon={DevicePhoneMobileIcon} title={t('appStoreTitle')}>{t('appStoreBody')}</Notice>
        )}
        {isGoogle && (
          <Notice tone="info" icon={DevicePhoneMobileIcon} title={t('managedByPlay')}>{t('playBody')}</Notice>
        )}
        {pastDue && isStripeSub && (
          <Notice tone="warning" icon={ExclamationTriangleIcon} title={t('pastDueTitle')} action={manageButton('secondary')}>{t('pastDueBody')}</Notice>
        )}
        {cancelOffered && canManage && !sub?.cancel_at_period_end && (
          <Notice tone="info" action={<Button size="sm" variant="danger-soft" onClick={() => setCancelOpen(true)}>{t('cancelSub')}</Button>}>{t('cancelDesc')}</Notice>
        )}

        {/* Current plan + usage */}
        {isLoading ? (
          <Skeleton className="h-56 w-full rounded-panel" />
        ) : isError ? (
          <ErrorState message={apiError(error, t('loadError'))} onRetry={() => refetch()} />
        ) : sub ? (
          <Card padding="none" className="overflow-hidden">
            <div className="relative overflow-hidden bg-deep-hero px-6 py-6 text-deep-ink sm:px-7">
              <div aria-hidden="true" className="pointer-events-none absolute -end-16 -top-16 h-48 w-48 rounded-full bg-brand-green/20 blur-3xl" />
              <div className="relative flex flex-wrap items-center gap-5">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow">
                  <CreditCardIcon className="h-7 w-7" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] text-deep-muted">{t('currentPlan')}</p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <h2 className="text-2xl font-bold text-deep-ink">{sub.plans?.name || t('active')}</h2>
                    {pastDue
                      ? <Badge tone="warning" dot size="sm">{t('statusPastDue')}</Badge>
                      : sub.status === 'trialing'
                        ? <Badge tone="brand" dot size="sm">{t('statusTrialing')}</Badge>
                        : <Badge tone="success" dot size="sm">{t('active')}</Badge>}
                    {isManualSub && !isWix && <Badge tone="neutral" size="sm">{sub.id === 'manual' ? t('adminAssigned') : t('giftOrAdmin')}</Badge>}
                    {isApple && <Badge tone="neutral" size="sm">{t('appStoreTitle')}</Badge>}
                    {isGoogle && <Badge tone="neutral" size="sm">{t('managedByPlay')}</Badge>}
                    {isResellerBilled && <Badge tone="neutral" size="sm">{t('billedByReseller')}</Badge>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-deep-muted">
                    {!isManualSub && sub.billing_cycle && <span className="flex items-center gap-1.5"><ArrowPathIcon className="h-4 w-4" aria-hidden="true" />{sub.billing_cycle === 'yearly' ? t('billedYearly') : t('billedMonthly')}</span>}
                    {periodEnd ? (
                      <span className="flex items-center gap-1.5">
                        {sub.cancel_at_period_end ? <ExclamationTriangleIcon className="h-4 w-4 text-[#F5C26B]" aria-hidden="true" /> : <CalendarDaysIcon className="h-4 w-4" aria-hidden="true" />}
                        {/* Only a paid subscription renews; a gift / admin plan just ends. */}
                        {t(sub.cancel_at_period_end || isManualSub ? 'endsOn' : 'renewsOn', { date: fmtDate(periodEnd) })}
                      </span>
                    ) : isManualSub && !isWix ? (
                      <span className="flex items-center gap-1.5"><CalendarDaysIcon className="h-4 w-4" aria-hidden="true" />{t('noExpiry')}</span>
                    ) : null}
                  </div>
                </div>
                {manageButton('on-deep')}
              </div>
            </div>
            <div className="space-y-3 p-5 sm:p-6">
              <p className="text-sm font-medium text-ink">{t('usage')}</p>
              <UsageMeters plan={sub.plans} usage={usage} loading={statsLoading} />
              {canManage && (
                <p className="flex items-center gap-2 text-xs text-muted">
                  <ReceiptPercentIcon className="h-4 w-4" aria-hidden="true" />
                  {t('invoicesHint')}
                </p>
              )}
            </div>
          </Card>
        ) : (
          <Notice tone="warning" icon={BoltIcon} title={t('noSubTitle')}>{isWix ? t('wixBody') : t('noSubBody')}</Notice>
        )}

        {checkoutOff && !isWix && !isMember && !isApple && !isGoogle && !isResellerBilled && !isLoading && !isError && (
          <HowToUpgradePanel channels={channels} email={me?.email} />
        )}

        {!isWix && <><div className="flex flex-wrap items-center justify-between gap-3">
          <div className="contents">
            <div>
              <h2 className="text-xl font-bold text-ink">{t('plans')}</h2>
              {data?.isResellerBilling && <p className="mt-0.5 text-sm text-muted">{t('resellerPlans')}</p>}
            </div>
            {hasYearly && (
              <Tabs variant="segmented" size="sm" idPrefix="cycle" aria-label={t('cycleLabel')} value={cycle} onChange={setCycle} tabs={[
                { id: 'monthly', label: t('monthly') },
                { id: 'yearly', label: maxSaving > 0 ? t('yearlySave', { pct: maxSaving }) : t('yearly') },
              ]} />
            )}
          </div>
        </div>

        {isLoading ? (
          <div className="grid gap-5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr))]">
            {[0, 1, 2].map(i => <Skeleton key={i} className="h-96 rounded-panel" />)}
          </div>
        ) : isError ? null : plans.length === 0 ? (
          <EmptyState variant="card" icon={CreditCardIcon} title={t('noPlansTitle')} description={t('noPlansDesc')} />
        ) : (
          <div className="grid gap-5 pt-2 [grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr))]">
            {plans.map(plan => (
              <PlanCard
                key={plan.id + (plan.reseller_plan_id || '')}
                plan={plan}
                cycle={cycle}
                isCurrent={currentPlanId === plan.id}
                isPopular={plan.id === popularId}
                hasSub={!!sub}
                readOnly={isMember || isApple || isGoogle}
                requestOnly={checkoutOff}
                choosing={checkoutMut.isLoading && pendingPlanId === plan.id}
                onChoose={planCycle => choose(plan, planCycle)}
              />
            ))}
          </div>
        )}

        </>}

        <div className="grid gap-5 md:grid-cols-[minmax(0,420px)_1fr] md:items-start">
          {!isMember && !isWix && <GiftCodeCard loading={gift.loading} onRedeem={gift.redeem} />}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted md:pt-4">
            <span className="flex items-center gap-1.5"><LockClosedIcon className="h-4 w-4" aria-hidden="true" />{isWix ? t('wixTitle') : checkoutOff ? t('paymentsBy') : t('securePayments')}</span>
            <a href="/legal/refund" target="_blank" rel="noopener noreferrer" className="text-link hover:text-link-hover">{t('refundPolicy')}</a>
            <a href="/legal/terms" target="_blank" rel="noopener noreferrer" className="text-link hover:text-link-hover">{t('terms')}</a>
          </div>
        </div>
      </div>

      {gift.dialog}
      <RequestPlanDialog plan={requested?.plan || null} cycle={requested?.cycle === 'yearly' ? 'yearly' : 'monthly'} channels={channels} email={me?.email} onClose={() => setRequested(null)} />

      <ConfirmDialog
        open={!!alreadySubscribed}
        onClose={() => setAlreadySubscribed(null)}
        onConfirm={() => { setAlreadySubscribed(null); portalMut.mutate() }}
        loading={portalMut.isLoading}
        title={t('alreadyTitle')}
        description={t('alreadyDesc')}
        confirmLabel={t('openBilling')}
        cancelLabel={t('notNow')}
      />

      <ConfirmDialog
        destructive
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onConfirm={() => cancelMut.mutate()}
        loading={cancelMut.isLoading}
        title={t('cancelTitle')}
        description={t('cancelDesc')}
        confirmLabel={t('cancelConfirm')}
        cancelLabel={t('notNow')}
      />
    </DashboardLayout>
  )
}
