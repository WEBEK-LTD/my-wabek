import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, BanknotesIcon, CheckBadgeIcon, ClipboardDocumentIcon, ClockIcon, CursorArrowRaysIcon,
  ExclamationTriangleIcon, LinkIcon, NoSymbolIcon, PauseCircleIcon, PercentBadgeIcon, ReceiptPercentIcon, ShieldCheckIcon,
  UserPlusIcon, UsersIcon, WalletIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Badge, Button, Card, DataTable, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, StatCard, Tabs, Textarea, cn,
} from '@/components/ui'
import { PgLoadState, SectionHeader, copyText, pgError } from '@/components/platform-growth/shared'
import { useMoney } from '@/components/platform-growth/affiliates/money'
import type { Balance, Commission, MeResponse, MyProfile, MyReferral, Payout, Terms } from '@/components/platform-growth/affiliates/types'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/affiliate'
import common from '@/locales/dashboard/platform-growth/common'

type T = ReturnType<typeof useT<typeof messages.en>>['t']
type Key = keyof typeof messages.en

const ERR_CODES = ['program_off', 'not_approved', 'no_payout_details', 'open_request', 'invalid_amount', 'below_minimum', 'over_balance',
  'already_applied', 'channels_required', 'invalid_website', 'invalid_payout_details', 'invalid_payout_method', 'not_configured'] as const
function useCodes(t: T) {
  return useMemo(() => Object.fromEntries(ERR_CODES.map(c => [c, t(`err_${c}` as Key)])), [t])
}

const RS_TONE = { signed_up: 'info', paid: 'success', flagged: 'warning', rejected: 'danger' } as const
const CS_TONE = { pending: 'info', approved: 'success', flagged: 'warning', reversed: 'danger' } as const
const PS_TONE = { requested: 'info', approved: 'violet', paid: 'success', rejected: 'danger' } as const

export default function AffiliatePage() {
  const { t } = useT(messages)
  const { data, isLoading, error, refetch } = useQuery<MeResponse>('pg-affiliate-me', () => axios.get('/api/platform-growth/affiliates/me').then(r => r.data))
  const codes = useCodes(t)
  const profile = data?.profile || null

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={<Button variant="secondary" icon={ArrowTopRightOnSquareIcon} href="/affiliates" external>{t('public_page')}</Button>} />
        {error ? <PgLoadState error={error} feature="affiliate" onRetry={() => refetch()} codes={codes} />
          : isLoading || !data ? <LoadingState />
          : !profile ? (data.program.enabled ? <ApplyView terms={data.program} /> : (
            <EmptyState variant="card" icon={PauseCircleIcon} title={t('closed_title')} description={t('closed_desc')} />
          ))
          : profile.status === 'approved' || profile.status === 'suspended' ? <AffiliateDashboard data={data} profile={profile} />
          : <StatusView profile={profile} terms={data.program} />}
      </div>
    </DashboardLayout>
  )
}

function LoadingState() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-28 w-full rounded-card" />
      <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
        {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-28 rounded-card" />)}
      </div>
      <Skeleton className="h-64 w-full rounded-card" />
    </div>
  )
}

/* ── Program terms ─────────────────────────────────────────── */
function TermsCard({ terms }: { terms: Terms }) {
  const { t, fmtNumber } = useT(messages)
  const money = useMoney()
  const items: { icon: React.ElementType; text: string }[] = [
    { icon: PercentBadgeIcon, text: t('term_rate', { rate: fmtNumber(terms.base_rate_pct) }) },
    { icon: ReceiptPercentIcon, text: terms.recurring_months < 0 ? t('term_lifetime') : t('term_recurring', { n: fmtNumber(terms.recurring_months) }) },
    { icon: CursorArrowRaysIcon, text: t('term_cookie', { n: fmtNumber(terms.cookie_days) }) },
    { icon: ClockIcon, text: t('term_hold', { n: fmtNumber(terms.hold_days) }) },
    { icon: WalletIcon, text: t('term_min', { amount: money(terms.min_payout, 'USD') }) },
  ]
  return (
    <Card padding="none" className="overflow-hidden">
      <SectionHeader title={t('terms_title')} icon={ReceiptPercentIcon} tone="violet" />
      <ul className="grid gap-px bg-line-soft sm:grid-cols-2">
        {items.map((it, i) => (
          <li key={i} className={cn('flex items-start gap-3 bg-surface px-5 py-4', i === items.length - 1 && items.length % 2 === 1 && 'sm:col-span-2')}>
            <it.icon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
            <span className="text-sm leading-relaxed text-body">{it.text}</span>
          </li>
        ))}
        {terms.tiers.length > 0 && (
          <li className="bg-surface px-5 py-4 sm:col-span-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('term_tiers')}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {terms.tiers.map(tier => (
                <span key={tier.min_paid} className="rounded-full bg-chip px-3 py-1 text-xs font-semibold text-chip-ink">
                  {t('term_tier', { rate: fmtNumber(tier.rate_pct), n: fmtNumber(tier.min_paid) })}
                </span>
              ))}
            </div>
          </li>
        )}
      </ul>
    </Card>
  )
}

/* ── Apply ─────────────────────────────────────────────────── */
function MethodSelect({ value, onChange, methods }: { value: string; onChange: (v: string) => void; methods: string[] }) {
  const { t } = useT(messages)
  return <Select value={value} onChange={e => onChange(e.target.value)} options={methods.map(m => ({ value: m, label: t(`method_${m}` as Key) }))} />
}

function ApplyView({ terms }: { terms: Terms }) {
  const { t } = useT(messages)
  const codes = useCodes(t)
  const qc = useQueryClient()
  const [f, setF] = useState<{ website: string; channels: string; payout_method: string; payout_details: string }>({ website: '', channels: '', payout_method: terms.payout_methods[0] || 'bank_transfer', payout_details: '' })
  const m = useMutation(() => axios.post('/api/platform-growth/affiliates/me', f), {
    onSuccess: () => { toast.success(t('applied')); qc.invalidateQueries('pg-affiliate-me') },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <TermsCard terms={terms} />
      <Card padding="none">
        <SectionHeader title={t('apply_title')} subtitle={t('apply_desc')} icon={UserPlusIcon} />
        <form className="flex flex-col gap-4 p-5" onSubmit={e => { e.preventDefault(); m.mutate() }}>
          <Field label={t('f_channels')} required>
            <Textarea rows={3} maxLength={1000} value={f.channels} placeholder={t('f_channels_ph')} onChange={e => setF({ ...f, channels: e.target.value })} />
          </Field>
          <Field label={t('f_website')} hint={t('f_website_hint')}>
            <Input dir="ltr" type="url" inputMode="url" maxLength={200} value={f.website} placeholder="https://" onChange={e => setF({ ...f, website: e.target.value })} />
          </Field>
          <Field label={t('f_method')}><MethodSelect value={f.payout_method} methods={terms.payout_methods} onChange={v => setF({ ...f, payout_method: v })} /></Field>
          <Field label={t('f_details')} hint={t('f_details_hint')}>
            <Input dir="ltr" maxLength={300} value={f.payout_details} placeholder={t(`f_details_ph_${f.payout_method}` as Key)} onChange={e => setF({ ...f, payout_details: e.target.value })} />
          </Field>
          <Button type="submit" loading={m.isLoading} disabled={f.channels.trim().length < 3} icon={CheckBadgeIcon}>{t('apply')}</Button>
        </form>
      </Card>
    </div>
  )
}

/* ── Pending / rejected ────────────────────────────────────── */
function StatusBanner({ tone, icon: Icon, title, desc }: { tone: 'info' | 'warning' | 'danger'; icon: React.ElementType; title: string; desc: string }) {
  const tones = { info: 'border-brand-teal/25 bg-chip/50 text-chip-ink', warning: 'border-warning/30 bg-warning-bg text-warning', danger: 'border-danger/25 bg-danger-bg text-danger' }
  return (
    <div role="status" className={cn('flex items-start gap-3 rounded-card border px-5 py-4', tones[tone])}>
      <Icon className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
      <div><p className="font-semibold">{title}</p><p className="mt-0.5 text-sm opacity-90">{desc}</p></div>
    </div>
  )
}

function StatusView({ profile, terms }: { profile: MyProfile; terms: Terms }) {
  const { t } = useT(messages)
  if (profile.status === 'rejected') return <StatusBanner tone="danger" icon={NoSymbolIcon} title={t('rejected_title')} desc={t('rejected_desc')} />
  return (
    <div className="flex flex-col gap-6">
      <StatusBanner tone="info" icon={ClockIcon} title={t('pending_title')} desc={t('pending_desc')} />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
        <TermsCard terms={terms} />
        <PayoutSettings profile={profile} methods={terms.payout_methods} />
      </div>
    </div>
  )
}

/* ── Approved dashboard ────────────────────────────────────── */
function AffiliateDashboard({ data, profile }: { data: MeResponse; profile: MyProfile }) {
  const { t, fmtNumber } = useT(messages)
  const [tab, setTab] = useState('referrals')
  const [payoutOpen, setPayoutOpen] = useState(false)
  const s = data.stats
  const pricingLink = `${profile.link}?to=/pricing`
  const list = tab as 'referrals' | 'commissions' | 'payouts'
  const shown = data[list]?.length || 0
  const listTotal = data.totals?.[list] || 0
  const balances = data.balances || []
  return (
    <div className="flex flex-col gap-6">
      {profile.status === 'suspended' && <StatusBanner tone="warning" icon={ExclamationTriangleIcon} title={t('suspended_title')} desc={t('suspended_desc')} />}

      <Card className="relative overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(70%_120%_at_100%_0%,rgba(18,181,190,0.14),transparent_60%)]" />
        <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-[17px] font-semibold text-ink"><LinkIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{t('link_title')}</h2>
            <p className="mt-1 text-sm text-muted">{t('link_desc')}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-2 lg:w-[520px]">
            <div className="flex min-w-0 items-center gap-2 rounded-xl border border-line bg-surface-2 p-2 ps-3">
              <code dir="ltr" className="min-w-0 flex-1 truncate font-mono text-sm text-ink">{profile.link}</code>
              <Button size="sm" icon={ClipboardDocumentIcon} onClick={() => copyText(profile.link, t('link_copied'))}>{t('copy_link')}</Button>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span>{t('code')}: <code dir="ltr" className="rounded bg-surface-2 px-1.5 py-0.5 font-mono font-semibold text-ink">{profile.code}</code></span>
              <button type="button" className="font-medium text-link hover:text-link-hover" onClick={() => copyText(pricingLink, t('link_copied'))}>{t('link_to_pricing')}</button>
            </div>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
        <StatCard icon={CursorArrowRaysIcon} label={t('stat_clicks')} value={fmtNumber(s?.clicks_30d || 0)} sub={t('stat_clicks_total', { n: fmtNumber(s?.clicks || 0) })} />
        <StatCard icon={UsersIcon} label={t('stat_signups')} value={fmtNumber(s?.signups || 0)} />
        <StatCard icon={CheckBadgeIcon} label={t('stat_paid')} value={fmtNumber(s?.paid || 0)} subTone="success" />
        <StatCard icon={PercentBadgeIcon} label={t('stat_rate')} value={`${fmtNumber(s?.current_rate_pct || 0)}%`} sub={t('stat_rate_sub')} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex min-w-0 flex-col gap-6">
          <EarningsCard balances={balances} canRequest={profile.status === 'approved'} onRequest={() => setPayoutOpen(true)} />
          <Card padding="none">
            <div className="border-b border-line-soft px-3 pt-2 sm:px-4">
              <Tabs value={tab} onChange={setTab} aria-label={t('title')} tabs={[
                { id: 'referrals', label: t('tab_referrals') },
                { id: 'commissions', label: t('tab_commissions') },
                { id: 'payouts', label: t('tab_payouts') },
              ]} />
            </div>
            {tab === 'referrals' && <ReferralsTable rows={data.referrals || []} />}
            {tab === 'commissions' && <CommissionsTable rows={data.commissions || []} />}
            {tab === 'payouts' && <PayoutsTable rows={data.payouts || []} />}
            {listTotal > shown && <p className="border-t border-line-soft px-5 py-3 text-xs text-muted">{t('list_newest', { shown: fmtNumber(shown), total: fmtNumber(listTotal) })}</p>}
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          <PayoutSettings profile={profile} methods={data.program.payout_methods} />
          <TermsMini terms={data.program} />
        </div>
      </div>
      <PayoutModal open={payoutOpen} onClose={() => setPayoutOpen(false)} balances={balances} minPayout={data.program.min_payout} />
    </div>
  )
}

function TermsMini({ terms }: { terms: Terms }) {
  const { t, fmtNumber } = useT(messages)
  return (
    <Card>
      <p className="flex items-start gap-2.5 text-xs leading-relaxed text-muted">
        <ShieldCheckIcon className="h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
        <span>{t('manual_note')} {t('term_hold', { n: fmtNumber(terms.hold_days) })}.</span>
      </p>
    </Card>
  )
}

function EarningsCard({ balances, canRequest, onRequest }: { balances: Balance[]; canRequest: boolean; onRequest: () => void }) {
  const { t } = useT(messages)
  const money = useMoney()
  const canPay = canRequest && balances.some(b => b.available > 0)
  return (
    <Card padding="none">
      <SectionHeader title={t('earnings')} subtitle={t('earnings_desc')} icon={BanknotesIcon} tone="success"
        action={canRequest ? <Button size="sm" icon={WalletIcon} disabled={!canPay} onClick={onRequest}>{t('request_payout')}</Button> : undefined} />
      {balances.length === 0 ? <p className="px-5 py-6 text-sm text-muted">{t('no_earnings')}</p> : (
        <div className="divide-y divide-line-soft">
          {balances.map(b => (
            <div key={b.currency} className="grid grid-cols-2 gap-x-4 gap-y-4 px-5 py-4 sm:grid-cols-3">
              <Metric label={t('b_available')} value={money(b.available, b.currency)} strong tone={b.available < 0 ? 'danger' : 'success'} />
              <Metric label={t('b_pending')} value={money(b.pending, b.currency)} />
              <Metric label={t('b_on_hold')} value={money(b.on_hold, b.currency)} tone={b.on_hold > 0 ? 'warning' : undefined} />
              <Metric label={t('b_requested')} value={money(b.requested, b.currency)} />
              <Metric label={t('b_paid')} value={money(b.paid, b.currency)} />
              <Metric label={t('b_lifetime')} value={money(b.lifetime, b.currency)} />
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

function Metric({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: 'success' | 'warning' | 'danger' }) {
  const color = tone === 'success' ? 'text-success' : tone === 'warning' ? 'text-warning' : tone === 'danger' ? 'text-danger' : 'text-ink'
  return (
    <div className="min-w-0">
      <p className="truncate text-xs text-muted">{label}</p>
      <p dir="ltr" className={cn('tabular mt-1 truncate text-start', strong ? 'text-xl font-bold' : 'text-base font-semibold', color)}>{value}</p>
    </div>
  )
}

function ReferralsTable({ rows }: { rows: MyReferral[] }) {
  const { t, fmtDate } = useT(messages)
  return (
    <DataTable<MyReferral> rows={rows} rowKey={r => r.id} minWidth={420} caption={t('tab_referrals')}
      empty={<EmptyState size="sm" icon={UsersIcon} title={t('empty_referrals')} description={t('empty_referrals_desc')} />}
      columns={[
        { key: 'c', header: t('col_customer'), cell: r => <span dir="ltr" className="font-mono text-sm text-ink">{r.email}</span> },
        { key: 'd', header: t('col_date'), cell: r => <span className="text-muted">{fmtDate(r.created_at)}</span> },
        { key: 's', header: t('col_status'), align: 'end', cell: r => <Badge tone={RS_TONE[r.status]} dot>{t(`rs_${r.status}` as Key)}</Badge> },
      ]} />
  )
}

function CommissionsTable({ rows }: { rows: Commission[] }) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  const money = useMoney()
  return (
    <DataTable<Commission> rows={rows} rowKey={r => r.id} minWidth={560} caption={t('tab_commissions')}
      empty={<EmptyState size="sm" icon={ReceiptPercentIcon} title={t('empty_commissions')} description={t('no_earnings')} />}
      columns={[
        { key: 'd', header: t('col_date'), cell: r => <div><p className="text-ink">{fmtDate(r.created_at)}</p><p className="text-xs text-muted">{t('month_n', { n: fmtNumber(r.period_index) })}</p></div> },
        { key: 'g', header: t('col_paid_amount'), align: 'end', hideBelow: 'md', cell: r => <span dir="ltr" className="tabular text-muted">{money(r.gross_amount, r.currency)}</span> },
        { key: 'r', header: t('col_rate'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular text-muted">{fmtNumber(Number(r.rate_pct))}%</span> },
        { key: 'a', header: t('col_commission'), align: 'end', cell: r => (
          <div className="text-end">
            <p dir="ltr" className={cn('tabular font-semibold', r.status === 'reversed' ? 'text-muted line-through' : 'text-ink')}>{money(r.amount, r.currency)}</p>
            {Number(r.reversed_amount) > 0 && r.status !== 'reversed' && <p className="text-xs text-danger">{t('partly_reversed', { amount: money(r.reversed_amount, r.currency) })}</p>}
          </div>
        ) },
        { key: 'av', header: t('col_available'), hideBelow: 'lg', cell: r => <span className="text-muted">{r.status === 'reversed' ? '—' : fmtDate(r.available_at)}</span> },
        { key: 's', header: t('col_status'), align: 'end', cell: r => {
          const st = r.status === 'pending' && Date.parse(r.available_at) <= Date.now() ? 'approved' : r.status
          return <Badge tone={CS_TONE[st]} dot>{t(`cs_${st}` as Key)}</Badge>
        } },
      ]} />
  )
}

function PayoutsTable({ rows }: { rows: Payout[] }) {
  const { t, fmtDate } = useT(messages)
  const money = useMoney()
  return (
    <DataTable<Payout> rows={rows} rowKey={r => r.id} minWidth={520} caption={t('tab_payouts')}
      empty={<EmptyState size="sm" icon={WalletIcon} title={t('empty_payouts')} description={t('manual_note')} />}
      columns={[
        { key: 'd', header: t('col_date'), cell: r => <span className="text-ink">{fmtDate(r.requested_at)}</span> },
        { key: 'a', header: t('col_amount'), align: 'end', cell: r => <span dir="ltr" className="tabular font-semibold text-ink">{money(r.amount, r.currency)}</span> },
        { key: 'm', header: t('col_method'), hideBelow: 'md', cell: r => <span className="text-muted">{t(`method_${r.method}` as Key)}</span> },
        { key: 'ref', header: t('col_reference'), hideBelow: 'lg', cell: r => <span dir="ltr" className="font-mono text-xs text-muted">{r.reference || '—'}</span> },
        { key: 's', header: t('col_status'), align: 'end', cell: r => <Badge tone={PS_TONE[r.status]} dot>{t(`ps_${r.status}` as Key)}</Badge> },
      ]} />
  )
}

function PayoutSettings({ profile, methods }: { profile: MyProfile; methods: string[] }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const codes = useCodes(t)
  const qc = useQueryClient()
  const allMethods = methods.includes(profile.payout_method) ? methods : [profile.payout_method, ...methods]
  const [method, setMethod] = useState(profile.payout_method)
  const [details, setDetails] = useState('')
  useEffect(() => { setMethod(profile.payout_method); setDetails('') }, [profile.payout_method, profile.payout_details_masked])
  const dirty = method !== profile.payout_method || details.trim() !== ''
  const m = useMutation(() => axios.put('/api/platform-growth/affiliates/me', { payout_method: method, ...(details.trim() ? { payout_details: details.trim() } : {}) }), {
    onSuccess: () => { toast.success(tc('saved')); qc.invalidateQueries('pg-affiliate-me') },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  return (
    <Card padding="none">
      <SectionHeader title={t('payout_settings')} subtitle={t('payout_settings_desc')} icon={WalletIcon} tone="violet"
        action={<Button size="sm" loading={m.isLoading} disabled={!dirty} onClick={() => m.mutate()}>{tc('save')}</Button>} />
      <div className="flex flex-col gap-4 p-5">
        <p className={cn('flex items-center gap-2 rounded-xl px-3 py-2 text-sm', profile.has_payout_details ? 'bg-success-bg text-success' : 'bg-warning-bg text-warning')}>
          {profile.has_payout_details ? <CheckBadgeIcon className="h-5 w-5 shrink-0" aria-hidden="true" /> : <ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />}
          <span>{profile.has_payout_details ? <>{t('current_details', { masked: '' })}<bdi dir="ltr" className="font-mono">{profile.payout_details_masked}</bdi> · {t(`method_${profile.payout_method}` as Key)}</> : t('no_details')}</span>
        </p>
        <Field label={t('f_method')}><MethodSelect value={method} methods={allMethods} onChange={setMethod} /></Field>
        <Field label={profile.has_payout_details ? t('replace_details') : t('f_details')} hint={profile.has_payout_details ? t('replace_hint') : t('f_details_hint')}>
          <Input dir="ltr" maxLength={300} value={details} placeholder={t(`f_details_ph_${method}` as Key)} onChange={e => setDetails(e.target.value)} />
        </Field>
      </div>
    </Card>
  )
}

function PayoutModal({ open, onClose, balances, minPayout }: { open: boolean; onClose: () => void; balances: Balance[]; minPayout: number }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const codes = useCodes(t)
  const money = useMoney()
  const qc = useQueryClient()
  const options = balances.filter(b => b.available > 0)
  const [currency, setCurrency] = useState(options[0]?.currency || 'USD')
  const [amount, setAmount] = useState('')
  useEffect(() => { if (open) { const c = options[0]?.currency || 'USD'; setCurrency(c); setAmount(String(options[0]?.available ?? '')) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const bal = options.find(b => b.currency === currency)
  const n = Math.round(parseFloat(amount) * 100) / 100
  const valid = Number.isFinite(n) && n > 0 && n >= minPayout && n <= (bal?.available || 0)
  const m = useMutation(() => axios.post('/api/platform-growth/affiliates/payouts', { amount: n, currency }), {
    onSuccess: () => { toast.success(t('m_sent')); qc.invalidateQueries('pg-affiliate-me'); onClose() },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  return (
    <Modal open={open} onClose={onClose} icon={WalletIcon} title={t('m_title')} description={t('m_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="aff-payout" loading={m.isLoading} disabled={!valid}>{t('m_send')}</Button></>}>
      <form id="aff-payout" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (valid) m.mutate() }}>
        {options.length > 1 && (
          <Field label={t('m_currency')}>
            <Select value={currency} onChange={e => { setCurrency(e.target.value); setAmount(String(options.find(o => o.currency === e.target.value)?.available ?? '')) }}
              options={options.map(o => ({ value: o.currency, label: o.currency }))} />
          </Field>
        )}
        <Field label={t('m_amount')} hint={t('m_min', { amount: money(minPayout, currency) })}
          labelAction={bal ? <button type="button" className="text-xs font-medium text-link hover:text-link-hover" onClick={() => setAmount(String(bal.available))}>{t('m_all')}</button> : undefined}>
          <Input type="number" dir="ltr" step="0.01" min="0" max={bal?.available} value={amount} onChange={e => setAmount(e.target.value)} endAdornment={<span className="text-xs text-muted">{currency}</span>} />
        </Field>
        <p className="text-sm text-muted">{t('m_available', { amount: money(bal?.available || 0, currency) })}</p>
        <p className="rounded-xl bg-surface-2 p-3 text-xs leading-relaxed text-muted">{t('manual_note')}</p>
      </form>
    </Modal>
  )
}
