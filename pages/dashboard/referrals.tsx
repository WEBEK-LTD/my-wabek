import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BanknotesIcon, ClipboardDocumentIcon, Cog6ToothIcon, CursorArrowRaysIcon, GiftIcon, LinkIcon, PauseIcon, TrophyIcon, UserPlusIcon, UsersIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Badge, Button, Card, Checkbox, DataTable, EmptyState, Field, Input, Modal, PageHeader, SearchInput, Skeleton, StatCard, Switch, cn } from '@/components/ui'
import { GrowthLoadState, SectionHeader, SendingFrom, ViewOnlyNote, copyToClipboard, growthError, sendCodeText, useDebounced, useGrowthSettings, useMoney, usePage, useSaveGrowthSettings, useSettingsForm } from '@/components/growth/shared'
import { Pagination } from '@/components/commerce/shared'
import { digits } from '@/lib/growth/core/loyalty-core'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/referrals'
import common from '@/locales/dashboard/growth/common'
import commonA from '@/locales/dashboard/common-a'
import type { GrowthSettings } from '@/lib/growth/settings'

interface Code { id: string; code: string; phone: string; name: string | null; clicks: number; signups: number; conversions: number; points_earned: number; revenue: number; link: string }
interface Ref { id: string; friend_phone: string; friend_name: string | null; status: 'signed_up' | 'converted' | 'rewarded' | 'rejected'; order_amount: number | null; created_at: string; code?: { code: string; name: string | null; phone: string } | null }
interface Data { stats: { codes: number; clicks: number; signups: number; conversions: number; points: number; revenue: number }; leaderboard: Code[]; total: number; referrals: Ref[]; referrals_total: number }
const PAGE = 50, FIRST_REFS = 8, MORE_REFS = 25, MAX_REFS = 300 // the most the server gives

const RS_TONE = { signed_up: 'info', converted: 'violet', rewarded: 'success', rejected: 'danger' } as const

export default function ReferralsPage() {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const canEdit = usePermissions().can('growth', 'edit')
  const settingsQ = useGrowthSettings()
  const save = useSaveGrowthSettings()
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const [page, setPage] = usePage(q)
  const [refs, setRefs] = useState(FIRST_REFS)
  const { data, isLoading, isFetching, error, refetch } = useQuery<Data>(['growth-referrals', q, page, refs],
    () => axios.get('/api/growth/referrals', { params: { page, limit: PAGE, refs, ...(q && { q }) } }).then(r => r.data), { keepPreviousData: true })
  const [inviteOpen, setInviteOpen] = useState(false)
  const program = settingsQ.data?.settings.referrals
  const currency = settingsQ.data?.settings.quotes.currency
  const s = data?.stats

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={canEdit && !error ? <Button icon={UserPlusIcon} onClick={() => setInviteOpen(true)}>{t('invite')}</Button> : undefined} />
        {error ? <GrowthLoadState error={error} feature="allow_referrals" onRetry={() => refetch()} /> : (
          <>
            <ViewOnlyNote show={!canEdit} />
            {program && !program.enabled && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
                <span className="flex items-center gap-2"><PauseIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('program_off')}</span>
                {canEdit && <Button size="sm" variant="secondary" loading={save.isLoading} onClick={() => save.mutate({ referrals: { enabled: true } })}>{t('turn_on')}</Button>}
              </div>
            )}
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard loading={isLoading} icon={CursorArrowRaysIcon} label={t('stat_clicks')} value={fmtNumber(s?.clicks || 0)} />
              <StatCard loading={isLoading} icon={UsersIcon} label={t('stat_signups')} value={fmtNumber(s?.signups || 0)} />
              <StatCard loading={isLoading} icon={GiftIcon} label={t('stat_conversions')} value={fmtNumber(s?.conversions || 0)} sub={t('stat_points', { n: fmtNumber(s?.points || 0) })} subTone="success" />
              <StatCard loading={isLoading} icon={BanknotesIcon} label={t('stat_revenue')} value={money(s?.revenue || 0, currency)} />
            </div>

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
              <Card padding="none">
                <SectionHeader title={t('leaderboard')} subtitle={t('leaderboard_sub')} icon={TrophyIcon} tone="warning"
                  action={q || (data?.total || 0) > 0 ? <SearchInput value={search} onChange={setSearch} placeholder={t('search')} size="sm" wrapperClassName="w-full sm:w-64" aria-label={tc('search')} /> : undefined} />
                <DataTable<Code> rows={data?.leaderboard} loading={isLoading} rowKey={c => c.id} minWidth={680} caption={t('leaderboard')}
                  empty={q ? <EmptyState size="sm" icon={LinkIcon} title={t('no_results')} description={t('no_results_desc')} /> : <EmptyState icon={LinkIcon} title={t('empty_title')} description={t('empty_desc')} action={canEdit ? <Button icon={UserPlusIcon} onClick={() => setInviteOpen(true)}>{t('invite')}</Button> : undefined} />}
                  columns={[
                    // A search shows some of the links: their place in it would not be their rank.
                    ...(q ? [] : [{ key: 'rank', header: t('col_rank'), cell: (_c: Code, k: number) => { const i = (page - 1) * PAGE + k; return (
                      <span className={cn('flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold', i === 0 ? 'bg-warning-bg text-warning' : i === 1 ? 'bg-surface-3 text-ink' : i === 2 ? 'bg-chip text-chip-ink' : 'text-muted')}>{fmtNumber(i + 1)}</span>
                    ) } }]),
                    { key: 'cust', header: t('col_customer'), cell: c => (
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={c.name || c.phone} size="sm" />
                        <div className="min-w-0"><p className="truncate font-medium text-ink" dir="auto">{c.name || '—'}</p><p className="text-xs text-muted"><bdi dir="ltr">+{c.phone}</bdi></p></div>
                      </div>
                    ) },
                    { key: 'code', header: t('col_code'), hideBelow: 'md', cell: c => (
                      <span className="inline-flex items-center gap-1">
                        <code dir="ltr" className="rounded-lg bg-surface-2 px-2 py-1 font-mono text-xs font-semibold text-ink">{c.code}</code>
                        <Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={tc('copy_link')} onClick={() => copyToClipboard(c.link, tc('link_copied'))} />
                      </span>
                    ) },
                    { key: 'clicks', header: t('col_clicks'), align: 'end', hideBelow: 'lg', cell: c => <span className="tabular text-muted">{fmtNumber(c.clicks)}</span> },
                    { key: 'signups', header: t('col_signups'), align: 'end', cell: c => <span className="tabular">{fmtNumber(c.signups)}</span> },
                    { key: 'conv', header: t('col_conv'), align: 'end', cell: c => <span className="tabular font-bold text-ink">{fmtNumber(c.conversions)}</span> },
                    { key: 'pts', header: t('col_points'), align: 'end', hideBelow: 'md', cell: c => <span className="tabular text-success">{fmtNumber(c.points_earned)}</span> },
                  ]} />
                <Pagination page={page} total={data?.total || 0} limit={PAGE} onChange={setPage} />
              </Card>

              <div className="flex flex-col gap-6">
                <Card padding="none">
                  <SectionHeader title={t('recent')} icon={UsersIcon} />
                  {isLoading ? <div className="p-5"><Skeleton lines={4} /></div> : (data?.referrals || []).length === 0 ? <p className="px-5 py-6 text-sm text-muted">{t('recent_empty')}</p> : (
                    <ul className="divide-y divide-line-soft">
                      {(data?.referrals || []).map(r => (
                        <li key={r.id} className="flex items-center gap-3 px-5 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-ink">{r.friend_name || <span dir="ltr">+{r.friend_phone}</span>}</p>
                            <p className="truncate text-xs text-muted">{t('by', { name: r.code?.name || (r.code ? `+${r.code.phone}` : '—') })} · {fmtRelative(r.created_at)}</p>
                          </div>
                          <Badge tone={RS_TONE[r.status]} dot>{t(`rs_${r.status}`)}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                  {data && data.referrals_total > data.referrals.length && refs < MAX_REFS && (
                    <div className="border-t border-line-soft px-5 py-3"><Button size="sm" variant="ghost" loading={isFetching} onClick={() => setRefs(n => Math.min(MAX_REFS, n + MORE_REFS))}>{t('show_more')}</Button></div>
                  )}
                </Card>
                {settingsQ.data && <ReferralSettings settings={settingsQ.data.settings} canEdit={canEdit} />}
              </div>
            </div>
          </>
        )}
      </div>
      <InviteModal open={inviteOpen} onClose={() => setInviteOpen(false)} />
    </DashboardLayout>
  )
}

function ReferralSettings({ settings, canEdit }: { settings: GrowthSettings; canEdit: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { form, set, dirty, save, saving } = useSettingsForm(settings, ['referrals'])
  const f = form.referrals, setF = (v: GrowthSettings['referrals']) => set('referrals', v)
  return (
    <Card padding="none">
      <SectionHeader title={t('settings')} icon={Cog6ToothIcon} tone="violet" action={canEdit ? <Button size="sm" loading={saving} disabled={!dirty} onClick={() => save()}>{tc('save')}</Button> : undefined} />
      <fieldset disabled={!canEdit} className="flex flex-col gap-4 p-5">
        <Switch checked={f.enabled} onChange={v => setF({ ...f, enabled: v })} label={t('s_enabled')} />
        <div role="radiogroup" aria-label={t('s_reward_on')} className="flex flex-col gap-2">
          <p className="text-sm font-medium text-ink">{t('s_reward_on')}</p>
          {(['purchase', 'signup'] as const).map(v => (
            <label key={v} className={cn('flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm', f.reward_on === v ? 'border-brand-teal bg-chip/40' : 'border-line')}>
              <input type="radio" name="reward_on" className="mt-0.5 accent-[#12B5BE]" checked={f.reward_on === v} onChange={() => setF({ ...f, reward_on: v })} />
              <span className="text-body">{t(v === 'signup' ? 's_on_signup' : 's_on_purchase')}</span>
            </label>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('s_referrer_points')}><Input type="number" dir="ltr" min={0} value={f.referrer_points} onChange={e => setF({ ...f, referrer_points: Number(e.target.value) || 0 })} /></Field>
          <Field label={t('s_friend_points')}><Input type="number" dir="ltr" min={0} value={f.friend_points} onChange={e => setF({ ...f, friend_points: Number(e.target.value) || 0 })} /></Field>
        </div>
        {f.reward_on === 'purchase' && <Field label={t('s_min')}><Input type="number" dir="ltr" min={0} step="any" value={f.min_order} onChange={e => setF({ ...f, min_order: Number(e.target.value) || 0 })} /></Field>}
        <Switch checked={f.notify_referrer} onChange={v => setF({ ...f, notify_referrer: v })} label={t('s_notify')} />
        <p className="rounded-xl bg-surface-2 p-3 text-xs leading-relaxed text-muted">{t('s_how')}</p>
      </fieldset>
    </Card>
  )
}

function InviteModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tca } = useT(commonA)
  const qc = useQueryClient()
  const settingsQ = useGrowthSettings()
  const [f, setF] = useState({ phone: '', name: '', send: true })
  const [result, setResult] = useState<Code | null>(null)
  useEffect(() => { if (open) { setF({ phone: '', name: '', send: true }); setResult(null) } }, [open])
  const m = useMutation(() => axios.post('/api/growth/referrals', f).then(r => r.data as { code: Code; sent: boolean | null; send_error: string | null }), {
    onSuccess: r => {
      setResult(r.code); qc.invalidateQueries('growth-referrals')
      if (r.sent) toast.success(t('created_sent'))
      else if (r.sent === false) toast.error(sendCodeText(r.send_error, tc))
      else toast.success(t('created'))
    },
    onError: (e: unknown) => void toast.error(growthError(e)),
  })
  return (
    <Modal open={open} onClose={onClose} icon={UserPlusIcon} title={t('invite')} description={t('invite_desc')}
      footer={result ? <Button onClick={onClose}>{tca('close')}</Button> : <><Button variant="secondary" onClick={onClose}>{tca('cancel')}</Button><Button type="submit" form="invite-form" loading={m.isLoading} disabled={digits(f.phone).length < 7}>{t('create')}</Button></>}>
      {result ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted">{t('link')}</p>
          <div className="flex items-center gap-2 rounded-card border border-line bg-surface-2 p-3">
            <code dir="ltr" className="min-w-0 flex-1 truncate font-mono text-sm text-ink">{result.link}</code>
            <Button size="sm" variant="secondary" icon={ClipboardDocumentIcon} onClick={() => copyToClipboard(result.link, tc('link_copied'))}>{tc('copy_link')}</Button>
          </div>
        </div>
      ) : (
        <form id="invite-form" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); m.mutate() }}>
          <Field label={t('f_phone')} hint={tc('phone_hint')} required><Input dir="ltr" inputMode="tel" value={f.phone} placeholder={tc('phone_ph')} onChange={e => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label={t('f_name')}><Input value={f.name} maxLength={120} onChange={e => setF({ ...f, name: e.target.value })} /></Field>
          <Checkbox checked={f.send} onChange={e => setF({ ...f, send: e.target.checked })} label={t('f_send')} />
          {f.send && <SendingFrom data={settingsQ.data} />}
        </form>
      )}
    </Modal>
  )
}
