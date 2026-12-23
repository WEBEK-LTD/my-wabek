import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AdjustmentsHorizontalIcon, ChatBubbleLeftRightIcon, Cog6ToothIcon, EllipsisHorizontalIcon, GiftIcon, PauseIcon, PencilSquareIcon,
  PlayIcon, PlusIcon, ReceiptPercentIcon, ShoppingBagIcon, SparklesIcon, StarIcon, TicketIcon, TrashIcon, UsersIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, ConfirmDialog, DataTable, Dropdown, EmptyState, Field, Input, Modal, PageHeader, ParsedInput, SearchInput, Select,
  Skeleton, StatCard, Switch, Tabs, Textarea, cn,
} from '@/components/ui'
import { GrowthLoadState, NumberInput, SectionHeader, ViewOnlyNote, errorField, growthError, useDebounced, useGrowthSettings, useMoney, usePage, useSaveGrowthSettings, useSettingsForm } from '@/components/growth/shared'
import { Pagination } from '@/components/commerce/shared'
import { fromLocalInput, toLocalInput } from '@/components/crm/shared'
import { digits } from '@/lib/growth/core/loyalty-core'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/loyalty'
import common from '@/locales/dashboard/growth/common'
import commonA from '@/locales/dashboard/common-a'
import type { GrowthSettings } from '@/lib/growth/settings'

type Kind = 'earn' | 'redeem' | 'adjust' | 'referral' | 'signup' | 'expire'
interface Tx { id: string; kind: Kind; points: number; order_ref: string | null; amount: number | null; note: string | null; created_at: string; account?: { phone: string; name: string | null } | null }
interface Member { id: string; phone: string; name: string | null; points_balance: number; lifetime_points: number; total_spent: number; orders_count: number; last_order_at: string | null }
interface Coupon { id: string; code: string; description: string | null; discount_type: 'percent' | 'fixed'; discount_value: number; min_order: number; max_redemptions: number | null; per_customer_limit: number | null; redemptions_count: number; starts_at: string | null; expires_at: string | null; is_active: boolean }
interface Reward { id: string; name: string; description: string | null; points_cost: number; discount_type: 'percent' | 'fixed'; discount_value: number; valid_days: number; is_active: boolean }

const KIND_TONE: Record<Kind, 'success' | 'violet' | 'neutral' | 'brand' | 'warning'> = { earn: 'success', redeem: 'violet', adjust: 'neutral', referral: 'brand', signup: 'brand', expire: 'warning' }
const PAGE = 50

function couponState(c: Coupon): 'active' | 'paused' | 'expired' | 'used_up' {
  if (!c.is_active) return 'paused'
  if (c.expires_at && new Date(c.expires_at).getTime() < Date.now()) return 'expired'
  if (c.max_redemptions != null && c.redemptions_count >= c.max_redemptions) return 'used_up'
  return 'active'
}

export default function LoyaltyPage() {
  const { t, fmtNumber, fmtDate, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tca } = useT(commonA)
  const money = useMoney()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('growth', 'edit')
  const [tab, setTab] = useState('overview')
  const settingsQ = useGrowthSettings()
  const saveSettings = useSaveGrowthSettings()
  const currency = settingsQ.data?.settings.quotes.currency
  const overview = useQuery<{ stats: Record<string, number>; recent: Tx[] }>('growth-loyalty-overview', () => axios.get('/api/growth/loyalty/overview').then(r => r.data))
  const [memberSearch, setMemberSearch] = useState('')
  const q = useDebounced(memberSearch.trim())
  const [page, setPage] = usePage(q)
  const memberParams = { page, limit: PAGE, ...(q && { q }) }
  const members = useQuery<{ members: Member[]; total: number }>(['growth-loyalty-members', memberParams],
    () => axios.get('/api/growth/loyalty/members', { params: memberParams }).then(r => r.data), { enabled: tab === 'members', keepPreviousData: true })
  const [couponPage, setCouponPage] = useState(1)
  const coupons = useQuery<{ coupons: Coupon[]; total: number; active: number; limit: number }>(['growth-coupons', couponPage],
    () => axios.get('/api/growth/loyalty/coupons', { params: { page: couponPage, limit: PAGE } }).then(r => r.data), { enabled: tab === 'coupons', keepPreviousData: true })
  // The last code of the last page was deleted.
  useEffect(() => { if (couponPage > 1 && coupons.data && !coupons.data.coupons.length) setCouponPage(couponPage - 1) }, [coupons.data, couponPage])
  const rewards = useQuery<{ rewards: Reward[] }>('growth-rewards', () => axios.get('/api/growth/loyalty/rewards').then(r => r.data), { enabled: tab === 'rewards' || tab === 'overview' })
  const refreshAll = () => { qc.invalidateQueries('growth-loyalty-overview'); qc.invalidateQueries('growth-loyalty-members') }
  const { toggleCoupon, deleteCoupon, deleteReward } = useLoyaltyMutations()

  // ── Modals state ──
  const [purchaseOpen, setPurchaseOpen] = useState(false)
  const [adjustFor, setAdjustFor] = useState<{ phone: string; name: string } | null>(null)
  const [historyFor, setHistoryFor] = useState<Member | null>(null)
  const [couponForm, setCouponForm] = useState<Partial<Coupon> & { _new?: boolean } | null>(null)
  const [couponDelete, setCouponDelete] = useState<Coupon | null>(null)
  const [rewardForm, setRewardForm] = useState<Partial<Reward> & { _new?: boolean } | null>(null)
  const [rewardDelete, setRewardDelete] = useState<Reward | null>(null)

  const err = overview.error
  const program = settingsQ.data?.settings.loyalty
  // The number customers send with "redeem" counts the active rewards only.
  const activeRewards = (rewards.data?.rewards || []).filter(r => r.is_active)
  const newReward = () => setRewardForm({ _new: true, discount_type: 'percent', valid_days: program?.reward_valid_days || 30, is_active: true })
  const rewardValue = (r: { discount_type: 'percent' | 'fixed'; discount_value: number }) => (r.discount_type === 'percent' ? `${fmtNumber(Number(r.discount_value))}%` : money(r.discount_value, currency))

  const headerActions = canEdit && !err ? (
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" icon={ShoppingBagIcon} onClick={() => setPurchaseOpen(true)}>{t('record_purchase')}</Button>
      {tab === 'coupons' && <Button icon={PlusIcon} onClick={() => setCouponForm({ _new: true, discount_type: 'percent', is_active: true })}>{t('new_coupon')}</Button>}
      {tab === 'rewards' && <Button icon={PlusIcon} onClick={newReward}>{t('new_reward')}</Button>}
    </div>
  ) : undefined

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} actions={headerActions} />
        {err ? <GrowthLoadState error={err} feature="allow_loyalty" onRetry={() => overview.refetch()} /> : (
          <>
            <ViewOnlyNote show={!canEdit} />
            {program && !program.enabled && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
                <span className="flex items-center gap-2"><PauseIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('program_off')}</span>
                {canEdit && <Button size="sm" variant="secondary" loading={saveSettings.isLoading} onClick={() => saveSettings.mutate({ loyalty: { enabled: true } })}>{t('turn_on')}</Button>}
              </div>
            )}
            <div className="-mx-1 overflow-x-auto px-1 scrollbar-none">
              <Tabs value={tab} onChange={setTab} tabs={[
                { id: 'overview', label: t('tab_overview'), icon: SparklesIcon },
                { id: 'members', label: t('tab_members'), icon: UsersIcon },
                { id: 'coupons', label: t('tab_coupons'), icon: TicketIcon },
                { id: 'rewards', label: t('tab_rewards'), icon: GiftIcon },
                { id: 'settings', label: t('tab_settings'), icon: Cog6ToothIcon },
              ]} />
            </div>

            {tab === 'overview' && (
              <>
                <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
                  <StatCard loading={overview.isLoading} icon={UsersIcon} label={t('stat_members')} value={fmtNumber(overview.data?.stats.members || 0)} />
                  <StatCard loading={overview.isLoading} icon={StarIcon} label={t('stat_outstanding')} value={fmtNumber(overview.data?.stats.outstanding || 0)} sub={t('stat_outstanding_sub')} />
                  <StatCard loading={overview.isLoading} icon={SparklesIcon} label={t('stat_issued')} value={fmtNumber(overview.data?.stats.issued_30d || 0)} sub={t('stat_issued_sub')} subTone="success" />
                  <StatCard loading={overview.isLoading} icon={ReceiptPercentIcon} label={t('stat_coupons')} value={fmtNumber(overview.data?.stats.coupon_uses_30d || 0)} sub={t('stat_coupons_sub', { amount: money(overview.data?.stats.coupon_discount_30d || 0, currency) })} />
                </div>
                <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
                  <Card padding="none">
                    <SectionHeader title={t('recent')} icon={SparklesIcon} />
                    {overview.isLoading ? <div className="p-5"><Skeleton lines={5} /></div> : (overview.data?.recent || []).length === 0 ? (
                      <EmptyState size="sm" icon={StarIcon} title={t('no_activity')} description={t('no_activity_desc')}
                        action={canEdit ? <Button size="sm" variant="secondary" icon={ShoppingBagIcon} onClick={() => setPurchaseOpen(true)}>{t('record_purchase')}</Button> : undefined} />
                    ) : (
                      <ul className="divide-y divide-line-soft">
                        {(overview.data?.recent || []).map(x => (
                          <li key={x.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
                            <Badge tone={KIND_TONE[x.kind]}>{t(`k_${x.kind}`)}</Badge>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-ink" dir="auto">{x.account?.name || (x.account ? `+${x.account.phone}` : '—')}</p>
                              <p className="truncate text-xs text-muted">{[x.order_ref?.replace(/^\w+:/, '#'), x.amount ? money(x.amount, currency) : null, x.note].filter(Boolean).join(' · ') || fmtRelative(x.created_at)}</p>
                            </div>
                            <div className="text-end">
                              <p className={cn('tabular text-sm font-bold', x.points >= 0 ? 'text-success' : 'text-danger')} dir="ltr">{x.points >= 0 ? '+' : ''}{fmtNumber(x.points)}</p>
                              <p className="text-xs text-muted">{fmtRelative(x.created_at)}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>
                  <Card padding="none">
                    <SectionHeader title={t('how_title')} icon={ChatBubbleLeftRightIcon} tone="success" />
                    <ol className="flex flex-col gap-3 p-5 text-sm text-body">
                      {(['how_balance', 'how_rewards', 'how_redeem', 'how_invite'] as const).map((k, i) => (
                        <li key={k} className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chip text-xs font-bold text-chip-ink">{i + 1}</span><span>{t(k)}</span></li>
                      ))}
                    </ol>
                    {(rewards.data?.rewards || []).length > 0 && (
                      <div className="border-t border-line-soft px-5 py-4">
                        <ul className="flex flex-col gap-2 text-sm">
                          {activeRewards.slice(0, 4).map((r, i) => (
                            <li key={r.id} className="flex items-center justify-between gap-3"><span className="truncate text-ink">{i + 1}. {r.name}</span><span className="shrink-0 text-xs font-semibold text-brand-ink">{tc('points', { n: fmtNumber(r.points_cost) })}</span></li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </Card>
                </div>
              </>
            )}

            {tab === 'members' && (
              <Card padding="none">
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                  <h2 className="text-base font-semibold text-ink">{t('tab_members')}</h2>
                  <SearchInput value={memberSearch} onChange={setMemberSearch} placeholder={t('members_search')} size="sm" wrapperClassName="w-full sm:w-72" aria-label={tc('search')} />
                </div>
                {members.error ? <GrowthLoadState error={members.error} feature="allow_loyalty" onRetry={() => members.refetch()} /> : (
                  <DataTable<Member> rows={members.data?.members} loading={members.isLoading} rowKey={m => m.id} minWidth={760} caption={t('tab_members')} onRowClick={m => setHistoryFor(m)}
                    empty={q ? <EmptyState size="sm" icon={UsersIcon} title={t('members_no_results')} description={t('members_no_results_desc')} /> : <EmptyState icon={UsersIcon} title={t('members_empty')} description={t('members_empty_desc')} action={canEdit ? <Button icon={ShoppingBagIcon} onClick={() => setPurchaseOpen(true)}>{t('record_purchase')}</Button> : undefined} />}
                    columns={[
                      { key: 'c', header: t('col_customer'), cell: m => <div className="min-w-0"><p className="truncate font-medium text-ink" dir="auto">{m.name || '—'}</p><p className="text-xs text-muted"><bdi dir="ltr">+{m.phone}</bdi></p></div> },
                      { key: 'b', header: t('col_balance'), align: 'end', cell: m => <span className="tabular text-base font-bold text-ink">{fmtNumber(m.points_balance)}</span> },
                      { key: 'l', header: t('col_lifetime'), align: 'end', hideBelow: 'md', cell: m => <span className="tabular text-muted">{fmtNumber(m.lifetime_points)}</span> },
                      { key: 'o', header: t('col_orders'), align: 'end', hideBelow: 'md', cell: m => <span className="tabular">{fmtNumber(m.orders_count)}</span> },
                      { key: 's', header: t('col_spent'), align: 'end', hideBelow: 'lg', cell: m => <span className="tabular">{money(m.total_spent, currency)}</span> },
                      { key: 'd', header: t('col_last'), hideBelow: 'lg', cell: m => <span className="text-[13px] text-muted">{m.last_order_at ? fmtRelative(m.last_order_at) : '—'}</span> },
                      ...(canEdit ? [{ key: 'a', header: <span className="sr-only">{tc('actions')}</span>, align: 'end' as const, cell: (m: Member) => (
                        <div onClick={e => e.stopPropagation()}><Button size="icon-sm" variant="ghost" icon={AdjustmentsHorizontalIcon} aria-label={t('adjust_points')} onClick={() => setAdjustFor({ phone: m.phone, name: m.name || '' })} /></div>
                      ) }] : []),
                    ]} />
                )}
                <Pagination page={page} total={members.data?.total || 0} limit={PAGE} onChange={setPage} />
              </Card>
            )}

            {tab === 'coupons' && (
              <Card padding="none">
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                  <div>
                    <h2 className="text-base font-semibold text-ink">{t('tab_coupons')}</h2>
                    <p className="text-xs text-muted">{t('personal_codes')}</p>
                  </div>
                  {coupons.data && coupons.data.limit > 0 && <Badge tone="neutral">{t('coupons_limit', { n: fmtNumber(coupons.data.active), limit: fmtNumber(coupons.data.limit) })}</Badge>}
                </div>
                {coupons.error ? <GrowthLoadState error={coupons.error} feature="allow_loyalty" onRetry={() => coupons.refetch()} /> : (
                  <DataTable<Coupon> rows={coupons.data?.coupons} loading={coupons.isLoading} rowKey={c => c.id} minWidth={760} caption={t('tab_coupons')}
                    onRowClick={canEdit ? c => setCouponForm(c) : undefined}
                    empty={<EmptyState icon={TicketIcon} title={t('coupons_empty')} description={t('coupons_empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={() => setCouponForm({ _new: true, discount_type: 'percent', is_active: true })}>{t('new_coupon')}</Button> : undefined} />}
                    columns={[
                      { key: 'code', header: t('col_code'), cell: c => <div><code dir="ltr" className="rounded-lg bg-surface-2 px-2 py-1 font-mono text-sm font-semibold text-ink">{c.code}</code>{c.description && <p className="mt-1 max-w-[220px] truncate text-xs text-muted">{c.description}</p>}</div> },
                      { key: 'disc', header: t('col_discount'), cell: c => <span className="font-semibold text-ink">{rewardValue(c)}</span> },
                      { key: 'used', header: t('col_used'), align: 'end', cell: c => <span className="tabular">{fmtNumber(c.redemptions_count)} / {c.max_redemptions ? fmtNumber(c.max_redemptions) : '∞'}</span> },
                      { key: 'exp', header: t('col_expires'), hideBelow: 'md', cell: c => <span className="text-[13px] text-muted">{c.expires_at ? fmtDate(c.expires_at) : t('no_expiry')}</span> },
                      { key: 'st', header: t('col_status'), cell: c => { const s = couponState(c); return <Badge dot tone={s === 'active' ? 'success' : s === 'paused' ? 'neutral' : 'warning'}>{t(`st_${s}`)}</Badge> } },
                      ...(canEdit ? [{ key: 'a', header: <span className="sr-only">{tc('actions')}</span>, align: 'end' as const, cell: (c: Coupon) => (
                        <div onClick={e => e.stopPropagation()}>
                          <Dropdown label={tc('more')} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
                            items={[
                              { label: tca('edit'), icon: PencilSquareIcon, onClick: () => setCouponForm(c) },
                              { label: c.is_active ? t('pause') : t('resume'), icon: c.is_active ? PauseIcon : PlayIcon, onClick: () => toggleCoupon.mutate(c) },
                              { label: t('delete_coupon'), icon: TrashIcon, danger: true, divider: true, onClick: () => setCouponDelete(c) },
                            ]} />
                        </div>
                      ) }] : []),
                    ]} />
                )}
                <Pagination page={couponPage} total={coupons.data?.total || 0} limit={PAGE} onChange={setCouponPage} />
              </Card>
            )}

            {tab === 'rewards' && (
              rewards.error ? <GrowthLoadState error={rewards.error} feature="allow_loyalty" onRetry={() => rewards.refetch()} /> : rewards.isLoading ? <Skeleton className="h-40 w-full" /> : (rewards.data?.rewards || []).length === 0 ? (
                <Card><EmptyState icon={GiftIcon} title={t('rewards_empty')} description={t('rewards_empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={newReward}>{t('new_reward')}</Button> : undefined} /></Card>
              ) : (
                <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]">
                  {(rewards.data?.rewards || []).map(r => (
                    <Card key={r.id} className={cn('relative flex flex-col gap-3', !r.is_active && 'opacity-60')}>
                      <div className="flex items-start justify-between gap-3">
                        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C]"><GiftIcon className="h-6 w-6" aria-hidden="true" /></span>
                        {r.is_active ? <Badge tone="neutral"><bdi dir="ltr">#{fmtNumber(activeRewards.indexOf(r) + 1)}</bdi></Badge> : <Badge tone="neutral" dot>{t('st_paused')}</Badge>}
                      </div>
                      <div>
                        <p className="font-semibold text-ink">{r.name}</p>
                        <p className="mt-0.5 text-sm text-muted">{t('reward_line', { value: rewardValue(r), points: fmtNumber(r.points_cost) })}</p>
                      </div>
                      <p className="tabular text-2xl font-bold text-brand-ink">{fmtNumber(r.points_cost)} <span className="text-sm font-medium text-muted">{tc('pts')}</span></p>
                      {canEdit && (
                        <div className="mt-auto flex gap-2 border-t border-line-soft pt-3">
                          <Button size="sm" variant="secondary" icon={PencilSquareIcon} onClick={() => setRewardForm(r)}>{tca('edit')}</Button>
                          <Button size="sm" variant="ghost" icon={TrashIcon} onClick={() => setRewardDelete(r)}>{tca('delete')}</Button>
                        </div>
                      )}
                    </Card>
                  ))}
                </div>
              )
            )}

            {tab === 'settings' && settingsQ.data && <LoyaltySettingsForm settings={settingsQ.data.settings} canEdit={canEdit} />}
          </>
        )}
      </div>

      <PurchaseModal open={purchaseOpen} onClose={() => setPurchaseOpen(false)} onDone={refreshAll} />
      <AdjustModal target={adjustFor} onClose={() => setAdjustFor(null)} onDone={refreshAll} />
      <HistoryModal member={historyFor} onClose={() => setHistoryFor(null)} onAdjust={m => { setHistoryFor(null); setAdjustFor({ phone: m.phone, name: m.name || '' }) }} canEdit={canEdit} />
      <CouponModal value={couponForm} onClose={() => setCouponForm(null)} onSaved={() => qc.invalidateQueries('growth-coupons')} />
      <RewardModal value={rewardForm} onClose={() => setRewardForm(null)} onSaved={() => qc.invalidateQueries('growth-rewards')} />
      <ConfirmDialog destructive open={!!couponDelete} onClose={() => setCouponDelete(null)} onConfirm={() => { if (couponDelete) deleteCoupon.mutate(couponDelete.id, { onSuccess: () => setCouponDelete(null) }) }} loading={deleteCoupon.isLoading}
        title={t('delete_coupon')} description={t('delete_coupon_desc', { code: couponDelete?.code || '' })} confirmLabel={tca('delete')} cancelLabel={tca('cancel')} />
      <ConfirmDialog destructive open={!!rewardDelete} onClose={() => setRewardDelete(null)} onConfirm={() => { if (rewardDelete) deleteReward.mutate(rewardDelete.id, { onSuccess: () => setRewardDelete(null) }) }} loading={deleteReward.isLoading}
        title={t('delete_reward')} description={t('delete_reward_desc', { name: rewardDelete?.name || '' })} confirmLabel={tca('delete')} cancelLabel={tca('cancel')} />
    </DashboardLayout>
  )
}

/* ── Sub-components ─────────────────────────────────────────────── */

function useLoyaltyMutations() {
  const qc = useQueryClient()
  const { t } = useT(messages)
  const toggleCoupon = useMutation((c: Coupon) => axios.put(`/api/growth/loyalty/coupons/${c.id}`, { is_active: !c.is_active }), {
    onSuccess: () => qc.invalidateQueries('growth-coupons'), onError: (e: unknown) => void toast.error(growthError(e)),
  })
  const deleteCoupon = useMutation((id: string) => axios.delete(`/api/growth/loyalty/coupons/${id}`), {
    onSuccess: () => { qc.invalidateQueries('growth-coupons'); toast.success(t('coupon_deleted')) }, onError: (e: unknown) => void toast.error(growthError(e)),
  })
  const deleteReward = useMutation((id: string) => axios.delete(`/api/growth/loyalty/rewards/${id}`), {
    onSuccess: () => { qc.invalidateQueries('growth-rewards'); toast.success(t('reward_deleted')) }, onError: (e: unknown) => void toast.error(growthError(e)),
  })
  return { toggleCoupon, deleteCoupon, deleteReward }
}

const wordList = (s: string) => s.split(/[,\u060C]/).map(x => x.trim()).filter(Boolean)

function LoyaltySettingsForm({ settings, canEdit }: { settings: GrowthSettings; canEdit: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { form, set, dirty, save, saving, error } = useSettingsForm(settings, ['loyalty'])
  const f = form.loyalty, setF = (v: GrowthSettings['loyalty']) => set('loyalty', v)
  return (
    <Card padding="none">
      <SectionHeader title={t('s_program')} icon={StarIcon} action={canEdit ? <Button size="sm" loading={saving} disabled={!dirty} onClick={() => save()}>{tc('save')}</Button> : undefined} />
      <fieldset disabled={!canEdit} className="grid gap-5 p-5 sm:grid-cols-2 sm:p-6">
        <div className="sm:col-span-2"><Switch checked={f.enabled} onChange={v => setF({ ...f, enabled: v })} label={t('s_enabled')} /></div>
        <Field label={t('s_rate')} hint={t('s_rate_hint')}><Input type="number" dir="ltr" min={0} step="any" value={f.points_per_unit} onChange={e => setF({ ...f, points_per_unit: Number(e.target.value) || 0 })} /></Field>
        <Field label={t('s_min')}><Input type="number" dir="ltr" min={0} step="any" value={f.min_order} onChange={e => setF({ ...f, min_order: Number(e.target.value) || 0 })} /></Field>
        <Field label={t('s_valid')}><NumberInput min={1} max={365} value={f.reward_valid_days} onChange={n => setF({ ...f, reward_valid_days: n })} /></Field>
        <Field label={t('s_extra')} hint={t('s_extra_hint')} error={error('loyalty.extra_keywords')}><ParsedInput value={f.extra_keywords} format={v => v.join(', ')} parse={wordList} onChange={extra_keywords => setF({ ...f, extra_keywords })} /></Field>
        <div className="flex flex-col gap-4 sm:col-span-2">
          <Switch checked={f.notify_earned} onChange={v => setF({ ...f, notify_earned: v })} label={t('s_notify')} />
          <Switch checked={f.keywords_enabled} onChange={v => setF({ ...f, keywords_enabled: v })} label={t('s_keywords')} />
        </div>
      </fieldset>
    </Card>
  )
}

function PurchaseModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tca } = useT(commonA)
  const [f, setF] = useState({ phone: '', name: '', amount: '', order_ref: '', coupon_code: '' })
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(null)
  useEffect(() => { if (open) { setF({ phone: '', name: '', amount: '', order_ref: '', coupon_code: '' }); setProblem(null) } }, [open])
  const change = (field: keyof typeof f, v: string) => { setF({ ...f, [field]: v }); if (problem?.field === field) setProblem(null) }
  const at = (field: keyof typeof f) => (problem?.field === field ? problem.text : undefined)
  const m = useMutation(() => axios.post('/api/growth/loyalty/members', { action: 'purchase', ...f }).then(r => r.data.result as { points_earned: number }), {
    onSuccess: r => { toast.success(r.points_earned ? t('purchase_done', { points: fmtNumber(r.points_earned) }) : t('purchase_done_nopoints')); onDone(); onClose() },
    onError: (e: unknown) => {
      const field = errorField(e, { invalid_phone: 'phone', invalid_amount: 'amount' }), text = growthError(e)
      setProblem(field ? { field, text } : null)
      if (!field) toast.error(text)
    },
  })
  return (
    <Modal open={open} onClose={onClose} icon={ShoppingBagIcon} title={t('record_purchase')} description={t('purchase_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tca('cancel')}</Button><Button type="submit" form="purchase-form" loading={m.isLoading} disabled={digits(f.phone).length < 7 || !(Number(f.amount) > 0)}>{t('record_purchase')}</Button></>}>
      <form id="purchase-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); m.mutate() }}>
        <Field label={t('f_phone')} hint={tc('phone_hint')} error={at('phone')} required className="sm:col-span-2"><Input dir="ltr" inputMode="tel" value={f.phone} placeholder={tc('phone_ph')} onChange={e => change('phone', e.target.value)} /></Field>
        <Field label={t('f_name')}><Input value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('f_amount')} error={at('amount')} required><Input type="number" dir="ltr" min={0} step="any" value={f.amount} onChange={e => change('amount', e.target.value)} /></Field>
        <Field label={t('f_order_ref')} error={at('order_ref')}><Input dir="ltr" value={f.order_ref} maxLength={100} onChange={e => change('order_ref', e.target.value)} /></Field>
        <Field label={t('f_coupon_used')} error={at('coupon_code')}><Input dir="ltr" value={f.coupon_code} maxLength={40} onChange={e => change('coupon_code', e.target.value.toUpperCase())} /></Field>
      </form>
    </Modal>
  )
}

function AdjustModal({ target, onClose, onDone }: { target: { phone: string; name: string } | null; onClose: () => void; onDone: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tca } = useT(commonA)
  const [f, setF] = useState({ phone: '', name: '', points: '', note: '' })
  useEffect(() => { if (target) setF({ phone: target.phone, name: target.name, points: '', note: '' }) }, [target])
  const m = useMutation(() => axios.post('/api/growth/loyalty/members', { action: 'adjust', ...f }).then(r => r.data.balance as number), {
    onSuccess: b => { toast.success(t('adjusted', { points: fmtNumber(b) })); onDone(); onClose() },
    onError: (e: unknown) => void toast.error(growthError(e)),
  })
  return (
    <Modal open={!!target} onClose={onClose} icon={AdjustmentsHorizontalIcon} title={t('adjust_points')}
      footer={<><Button variant="secondary" onClick={onClose}>{tca('cancel')}</Button><Button type="submit" form="adjust-form" loading={m.isLoading} disabled={!Number(f.points)}>{tca('save')}</Button></>}>
      <form id="adjust-form" className="grid gap-4" onSubmit={e => { e.preventDefault(); m.mutate() }}>
        <Field label={t('f_phone')} hint={tc('phone_hint')}><Input dir="ltr" value={f.phone} disabled={!!target?.phone} onChange={e => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label={t('f_points')} hint={t('f_points_hint')} required><Input type="number" dir="ltr" step={1} value={f.points} placeholder="100" onChange={e => setF({ ...f, points: e.target.value })} /></Field>
        <Field label={t('f_note')}><Input value={f.note} maxLength={300} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
      </form>
    </Modal>
  )
}

function HistoryModal({ member, onClose, onAdjust, canEdit }: { member: Member | null; onClose: () => void; onAdjust: (m: Member) => void; canEdit: boolean }) {
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tca } = useT(commonA)
  const q = useQuery<{ transactions: Tx[] }>(['growth-member', member?.id], () => axios.get(`/api/growth/loyalty/members/${member!.id}`).then(r => r.data), { enabled: !!member })
  return (
    <Modal open={!!member} onClose={onClose} size="lg" icon={StarIcon} title={member?.name || (member ? `+${member.phone}` : '')}
      description={member ? <span className="tabular">{t('col_balance')}: <b className="text-ink">{fmtNumber(member.points_balance)}</b> · {t('col_orders')}: {fmtNumber(member.orders_count)}</span> : undefined}
      footer={<>{canEdit && member && <Button variant="secondary" icon={AdjustmentsHorizontalIcon} onClick={() => onAdjust(member)}>{t('adjust_points')}</Button>}<Button variant="secondary" onClick={onClose}>{tca('close')}</Button></>}>
      <h3 className="mb-2 text-sm font-semibold text-ink">{t('history')}</h3>
      {q.isLoading ? <Skeleton lines={5} /> : (q.data?.transactions || []).length === 0 ? <p className="text-sm text-muted">{t('no_activity')}</p> : (
        <ul className="divide-y divide-line-soft rounded-card border border-line">
          {(q.data?.transactions || []).map(x => (
            <li key={x.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <Badge tone={KIND_TONE[x.kind]}>{t(`k_${x.kind}`)}</Badge>
              <span className="min-w-0 flex-1 truncate text-muted">{[x.order_ref?.replace(/^\w+:/, '#'), x.note].filter(Boolean).join(' · ') || fmtDateTime(x.created_at)}</span>
              <span className={cn('tabular font-bold', x.points >= 0 ? 'text-success' : 'text-danger')} dir="ltr">{x.points >= 0 ? '+' : ''}{fmtNumber(x.points)}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

function CouponModal({ value, onClose, onSaved }: { value: (Partial<Coupon> & { _new?: boolean }) | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useT(messages)
  const { t: tca } = useT(commonA)
  const [f, setF] = useState<Record<string, string | boolean>>({})
  useEffect(() => {
    if (!value) return
    setF({
      code: value.code || '', description: value.description || '', discount_type: value.discount_type || 'percent', discount_value: value.discount_value != null ? String(value.discount_value) : '',
      min_order: value.min_order ? String(value.min_order) : '', max_redemptions: value.max_redemptions ? String(value.max_redemptions) : '', per_customer_limit: value.per_customer_limit ? String(value.per_customer_limit) : '',
      starts_at: toLocalInput(value.starts_at), expires_at: toLocalInput(value.expires_at), is_active: value.is_active !== false,
    })
  }, [value])
  // A time nobody changed is sent back as it was stored, with its seconds.
  const when = (k: 'starts_at' | 'expires_at') => (f[k] === toLocalInput(value?.[k]) ? value?.[k] || null : fromLocalInput(String(f[k])))
  const m = useMutation(() => {
    const body = { ...f, starts_at: when('starts_at'), expires_at: when('expires_at') }
    return value?._new || !value?.id ? axios.post('/api/growth/loyalty/coupons', body) : axios.put(`/api/growth/loyalty/coupons/${value.id}`, body)
  }, { onSuccess: () => { toast.success(t('coupon_saved')); onSaved(); onClose() }, onError: (e: unknown) => void toast.error(growthError(e)) })
  const s = (k: string) => (v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  return (
    <Modal open={!!value} onClose={onClose} icon={TicketIcon} title={value?._new ? t('new_coupon') : t('edit_coupon')}
      footer={<><Button variant="secondary" onClick={onClose}>{tca('cancel')}</Button><Button type="submit" form="coupon-form" loading={m.isLoading} disabled={!String(f.code || '').trim() || !(Number(f.discount_value) > 0)}>{tca('save')}</Button></>}>
      <form id="coupon-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); m.mutate() }}>
        <Field label={t('f_code')} hint={t('f_code_hint')} required><Input dir="ltr" value={String(f.code || '')} maxLength={32} className="font-mono uppercase" onChange={e => s('code')(e.target.value.toUpperCase().replace(/\s/g, ''))} /></Field>
        <Field label={t('f_desc')}><Input value={String(f.description || '')} maxLength={300} onChange={e => s('description')(e.target.value)} /></Field>
        <Field label={t('f_type')}><Select value={String(f.discount_type)} onChange={e => s('discount_type')(e.target.value)} options={[{ value: 'percent', label: t('t_percent') }, { value: 'fixed', label: t('t_fixed') }]} /></Field>
        <Field label={t('f_value')} required><Input type="number" dir="ltr" min={0} step="any" value={String(f.discount_value || '')} endAdornment={<span className="text-xs text-muted">{f.discount_type === 'percent' ? '%' : ''}</span>} onChange={e => s('discount_value')(e.target.value)} /></Field>
        <Field label={t('f_min')}><Input type="number" dir="ltr" min={0} step="any" value={String(f.min_order || '')} placeholder="0" onChange={e => s('min_order')(e.target.value)} /></Field>
        <Field label={t('f_max')}><Input type="number" dir="ltr" min={1} value={String(f.max_redemptions || '')} placeholder={t('f_limit_ph')} onChange={e => s('max_redemptions')(e.target.value)} /></Field>
        <Field label={t('f_per')}><Input type="number" dir="ltr" min={1} value={String(f.per_customer_limit || '')} placeholder={t('f_limit_ph')} onChange={e => s('per_customer_limit')(e.target.value)} /></Field>
        <div className="hidden sm:block" />
        <Field label={t('f_starts')}><Input type="datetime-local" dir="ltr" value={String(f.starts_at || '')} onChange={e => s('starts_at')(e.target.value)} /></Field>
        <Field label={t('f_expires')}><Input type="datetime-local" dir="ltr" value={String(f.expires_at || '')} onChange={e => s('expires_at')(e.target.value)} /></Field>
        <div className="sm:col-span-2"><Switch checked={f.is_active !== false} onChange={s('is_active')} label={t('f_active')} /></div>
      </form>
    </Modal>
  )
}

function RewardModal({ value, onClose, onSaved }: { value: (Partial<Reward> & { _new?: boolean }) | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useT(messages)
  const { t: tca } = useT(commonA)
  const [f, setF] = useState<Record<string, string | boolean>>({})
  useEffect(() => {
    if (!value) return
    setF({ name: value.name || '', description: value.description || '', points_cost: value.points_cost ? String(value.points_cost) : '', discount_type: value.discount_type || 'percent', discount_value: value.discount_value != null ? String(value.discount_value) : '', valid_days: String(value.valid_days || 30), is_active: value.is_active !== false })
  }, [value])
  const m = useMutation(() => (value?._new || !value?.id ? axios.post('/api/growth/loyalty/rewards', f) : axios.put(`/api/growth/loyalty/rewards/${value.id}`, f)), {
    onSuccess: () => { toast.success(t('reward_saved')); onSaved(); onClose() }, onError: (e: unknown) => void toast.error(growthError(e)),
  })
  const s = (k: string) => (v: string | boolean) => setF(x => ({ ...x, [k]: v }))
  return (
    <Modal open={!!value} onClose={onClose} icon={GiftIcon} title={value?._new ? t('new_reward') : t('edit_reward')}
      footer={<><Button variant="secondary" onClick={onClose}>{tca('cancel')}</Button><Button type="submit" form="reward-form" loading={m.isLoading} disabled={!String(f.name || '').trim() || !(Number(f.points_cost) > 0) || !(Number(f.discount_value) > 0)}>{tca('save')}</Button></>}>
      <form id="reward-form" className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); m.mutate() }}>
        <Field label={t('f_reward_name')} required className="sm:col-span-2"><Input value={String(f.name || '')} maxLength={120} placeholder={t('f_reward_name_ph')} onChange={e => s('name')(e.target.value)} /></Field>
        <Field label={t('f_cost')} required><Input type="number" dir="ltr" min={1} value={String(f.points_cost || '')} placeholder="500" onChange={e => s('points_cost')(e.target.value)} /></Field>
        <Field label={t('f_valid_days')}><Input type="number" dir="ltr" min={1} max={365} value={String(f.valid_days || '')} onChange={e => s('valid_days')(e.target.value)} /></Field>
        <Field label={t('f_type')}><Select value={String(f.discount_type)} onChange={e => s('discount_type')(e.target.value)} options={[{ value: 'percent', label: t('t_percent') }, { value: 'fixed', label: t('t_fixed') }]} /></Field>
        <Field label={t('f_value')} required><Input type="number" dir="ltr" min={0} step="any" value={String(f.discount_value || '')} onChange={e => s('discount_value')(e.target.value)} /></Field>
        <Field label={t('f_desc')} className="sm:col-span-2"><Textarea rows={2} value={String(f.description || '')} maxLength={300} onChange={e => s('description')(e.target.value)} /></Field>
        <div className="sm:col-span-2"><Switch checked={f.is_active !== false} onChange={s('is_active')} label={t('f_active')} /></div>
      </form>
    </Modal>
  )
}
