import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, BanknotesIcon, CheckCircleIcon, ClockIcon, Cog6ToothIcon, ExclamationTriangleIcon, MegaphoneIcon,
  PlusIcon, ShieldCheckIcon, TrashIcon, UserGroupIcon, WalletIcon,
} from '@heroicons/react/24/outline'
import AdminLayout from '@/components/layout/AdminLayout'
import {
  Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, DataTable, EmptyState, Field, Input, Modal, PageHeader, Select, StatCard, Switch, Tabs, Textarea, cn,
} from '@/components/ui'
import { useAdminT } from '@/components/admin/i18n'
import { ErrorState, Notice, Pagination } from '@/components/admin/shared'
import { pgError } from '@/components/platform-growth/shared'
import { useMoney } from '@/components/platform-growth/affiliates/money'
import type { Balance, ProgramSettings } from '@/components/platform-growth/affiliates/types'
import { PAYOUT_METHODS } from '@/lib/platform-growth/affiliates/core'
import messages from '@/locales/admin/platform-growth-affiliates'

type Key = keyof typeof messages.en
type Status = 'pending' | 'approved' | 'rejected' | 'suspended'
interface Aff {
  id: string; user_id: string; code: string; status: Status; website: string | null; channels: string | null; payout_method: string
  rate_override_pct: number | null; admin_note: string | null; approved_at: string | null; created_at: string; name: string | null; email: string | null
  clicks_30d: number; signups: number; paid: number; flagged: number; balances: Balance[]
}
interface AffInfo { code: string; name: string | null; email: string | null }
interface Comm {
  id: string; affiliate_id: string; period_index: number; gross_amount: number; currency: string; rate_pct: number; amount: number; reversed_amount: number
  status: 'pending' | 'approved' | 'flagged' | 'reversed'; available_at: string; created_at: string; referred_email: string | null; affiliate: AffInfo | null; fraud_flags: string[]
}
interface Pay {
  id: string; affiliate_id: string; amount: number; currency: string; method: string; status: 'requested' | 'approved' | 'paid' | 'rejected'
  reference: string | null; requested_at: string; paid_at: string | null; affiliate: AffInfo | null; payout_details: string | null
}
interface Data {
  settings: ProgramSettings; page_size: number; total: number
  counts: { approved: number; pending: number; flagged: number; open_payouts: number }
  affiliates?: Aff[]; commissions?: Comm[]; payouts?: Pay[]
}
type Filter = 'flagged' | 'all'

const ST_TONE = { pending: 'warning', approved: 'success', rejected: 'danger', suspended: 'neutral' } as const
const CS_TONE = { pending: 'info', approved: 'success', flagged: 'warning', reversed: 'danger' } as const
const PS_TONE = { requested: 'info', approved: 'violet', paid: 'success', rejected: 'danger' } as const
const ERR = ['payout_state', 'reference_required', 'already_reversed', 'invalid_rate'] as const

export default function AdminAffiliatesPage() {
  const { t, fmtNumber } = useAdminT(messages)
  const qc = useQueryClient()
  const [tab, setTabRaw] = useState('affiliates')
  const [page, setPage] = useState(1)
  const [filter, setFilterRaw] = useState<Filter>('flagged')
  const view = tab === 'settings' ? 'affiliates' : tab
  const params = { view, page, ...(view === 'commissions' ? { filter } : {}) }
  const { data, isLoading, isError, isPreviousData, refetch } = useQuery<Data>(['admin-affiliates', params],
    () => axios.get('/api/admin/affiliates', { params }).then(r => r.data), { keepPreviousData: true })
  // The last row of the last page was just decided: go back to a page that exists.
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1
  useEffect(() => { if (data && !isPreviousData && page > pages) setPage(pages) }, [data, isPreviousData, page, pages])
  const codes = useMemo(() => Object.fromEntries(ERR.map(c => [c, t(`err_${c}` as Key)])), [t])
  const saveSettings = useMutation((s: ProgramSettings) => axios.put('/api/admin/affiliates', { settings: s }), {
    onSuccess: () => { toast.success(t('saved')); qc.invalidateQueries('admin-affiliates') },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })

  const flagged = data?.counts.flagged || 0
  const requests = data?.counts.open_payouts || 0
  const setTab = (id: string) => { setTabRaw(id); setPage(1); if (id === 'commissions') setFilterRaw(flagged > 0 ? 'flagged' : 'all') }
  const setFilter = (v: Filter) => { setFilterRaw(v); setPage(1) }
  const loading = (rows: unknown[] | undefined) => isLoading || (isPreviousData && !rows)

  return (
    <AdminLayout title={t('page_title')}>
      <PageHeader className="mb-6" eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
        actions={<Button variant="secondary" icon={ArrowTopRightOnSquareIcon} href="/affiliates" external>{t('public_page')}</Button>} />
      {isError ? <ErrorState onRetry={() => refetch()} /> : (
        <div className="space-y-5">
          {data && !data.settings.enabled && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
              <span className="flex items-center gap-2"><ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('program_off')}</span>
              <Button size="sm" variant="secondary" loading={saveSettings.isLoading} onClick={() => saveSettings.mutate({ ...data.settings, enabled: true })}>{t('turn_on')}</Button>
            </div>
          )}
          <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
            <StatCard loading={isLoading} icon={UserGroupIcon} label={t('stat_active')} value={fmtNumber(data?.counts.approved || 0)} />
            <StatCard loading={isLoading} icon={ClockIcon} label={t('stat_pending')} value={fmtNumber(data?.counts.pending || 0)} subTone="warning" />
            <StatCard loading={isLoading} icon={ShieldCheckIcon} label={t('stat_flagged')} value={fmtNumber(flagged)} />
            <StatCard loading={isLoading} icon={WalletIcon} label={t('stat_requests')} value={fmtNumber(requests)} />
          </div>
          <Card padding="none">
            <div className="overflow-x-auto border-b border-line-soft px-3 pt-2 sm:px-4">
              <Tabs value={tab} onChange={setTab} aria-label={t('title')} tabs={[
                { id: 'affiliates', label: t('tab_affiliates') },
                { id: 'commissions', label: <span className="inline-flex items-center gap-1.5">{t('tab_commissions')}{flagged > 0 && <Badge tone="warning" size="sm">{fmtNumber(flagged)}</Badge>}</span> },
                { id: 'payouts', label: <span className="inline-flex items-center gap-1.5">{t('tab_payouts')}{requests > 0 && <Badge tone="info" size="sm">{fmtNumber(requests)}</Badge>}</span> },
                { id: 'settings', label: t('tab_settings') },
              ]} />
            </div>
            {tab === 'affiliates' && <AffiliatesTab rows={data?.affiliates || []} loading={loading(data?.affiliates)} codes={codes} defaultRate={data?.settings.base_rate_pct} />}
            {tab === 'commissions' && <CommissionsTab rows={data?.commissions || []} loading={loading(data?.commissions)} codes={codes} filter={filter} setFilter={setFilter} />}
            {tab === 'payouts' && <PayoutsTab rows={data?.payouts || []} loading={loading(data?.payouts)} codes={codes} />}
            {tab === 'settings' && data && <SettingsTab value={data.settings} saving={saveSettings.isLoading} onSave={s => saveSettings.mutate(s)} />}
            {tab !== 'settings' && data && <Pagination page={page} total={data.total} pageSize={data.page_size} onChange={setPage} className="px-4 pb-4" />}
          </Card>
        </div>
      )}
    </AdminLayout>
  )
}

function Who({ name, email, code }: { name?: string | null; email?: string | null; code?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Avatar name={name || email || code || '?'} size="sm" />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-ink" dir="auto">{name || email || '—'}</p>
        <p dir="ltr" className="truncate text-start text-xs text-muted">{code ? <span className="font-mono">{code}</span> : null}{code && email ? ' · ' : ''}{email}</p>
      </div>
    </div>
  )
}

/* ── Affiliates ─────────────────────────────────────────────── */
function AffiliatesTab({ rows, loading, codes, defaultRate }: { rows: Aff[]; loading: boolean; codes: Record<string, string>; defaultRate?: number }) {
  const { t, fmtNumber } = useAdminT(messages)
  const money = useMoney()
  const [edit, setEdit] = useState<Aff | null>(null)
  return (
    <>
      <DataTable<Aff> rows={rows} loading={loading} rowKey={r => r.id} minWidth={760} caption={t('tab_affiliates')}
        empty={<EmptyState size="sm" icon={MegaphoneIcon} title={t('empty_affiliates')} description={t('empty_affiliates_desc')} />}
        columns={[
          { key: 'a', header: t('col_affiliate'), cell: r => <Who name={r.name} email={r.email} code={r.code} /> },
          { key: 's', header: t('col_status'), cell: r => <Badge tone={ST_TONE[r.status]} dot>{t(`st_${r.status}` as Key)}</Badge> },
          { key: 'c', header: t('col_clicks'), align: 'end', hideBelow: 'lg', cell: r => <span className="tabular text-muted">{fmtNumber(r.clicks_30d)}</span> },
          { key: 'su', header: t('col_signups'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular">{fmtNumber(r.signups)}</span> },
          { key: 'p', header: t('col_paid'), align: 'end', cell: r => (
            <span className="inline-flex items-center gap-1.5 tabular font-semibold text-ink">{fmtNumber(r.paid)}{r.flagged > 0 && <ExclamationTriangleIcon className="h-4 w-4 text-warning" aria-label={t('cs_flagged')} />}</span>
          ) },
          { key: 'b', header: t('col_balance'), align: 'end', hideBelow: 'md', cell: r => (
            <span dir="ltr" className="tabular text-success">{r.balances.length ? r.balances.map(b => money(b.available, b.currency)).join(' · ') : '—'}</span>
          ) },
          { key: 'r', header: t('col_rate'), align: 'end', hideBelow: 'lg', cell: r => (
            <span className="tabular text-muted">{r.rate_override_pct !== null ? `${fmtNumber(r.rate_override_pct)}%` : defaultRate !== undefined ? `${fmtNumber(defaultRate)}%` : '—'}</span>
          ) },
          { key: 'x', header: <span className="sr-only">{t('actions')}</span>, align: 'end', cell: r => <Button size="xs" variant={r.status === 'pending' ? 'primary' : 'secondary'} onClick={() => setEdit(r)}>{t('manage')}</Button> },
        ]} />
      <ManageModal aff={edit} onClose={() => setEdit(null)} codes={codes} />
    </>
  )
}

function ManageModal({ aff, onClose, codes }: { aff: Aff | null; onClose: () => void; codes: Record<string, string> }) {
  const { t } = useAdminT(messages)
  const qc = useQueryClient()
  const [f, setF] = useState({ status: 'pending' as Status, rate: '', note: '' })
  useEffect(() => { if (aff) setF({ status: aff.status, rate: aff.rate_override_pct === null ? '' : String(aff.rate_override_pct), note: aff.admin_note || '' }) }, [aff])
  const m = useMutation(() => axios.patch(`/api/admin/affiliates/${aff?.id}`, { status: f.status, rate_override_pct: f.rate === '' ? null : Number(f.rate), admin_note: f.note }), {
    onSuccess: () => { toast.success(t('updated')); qc.invalidateQueries('admin-affiliates'); onClose() },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  return (
    <Modal open={!!aff} onClose={onClose} icon={MegaphoneIcon} title={t('m_manage_title')} description={aff ? (aff.name || aff.email || aff.code) : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button type="submit" form="aff-manage" loading={m.isLoading}>{t('save')}</Button></>}>
      {aff && (
        <form id="aff-manage" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); m.mutate() }}>
          <dl className="grid gap-3 rounded-xl bg-surface-2 p-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-muted">{t('m_code')}</dt><dd dir="ltr" className="text-start font-mono font-semibold text-ink">{aff.code}</dd></div>
            <div className="min-w-0"><dt className="text-xs text-muted">{t('m_website')}</dt><dd dir="ltr" className="truncate text-start text-ink">{aff.website ? <a className="text-link hover:text-link-hover" href={aff.website} target="_blank" rel="noopener noreferrer nofollow">{aff.website}</a> : '—'}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs text-muted">{t('m_channels')}</dt><dd className="whitespace-pre-line text-body">{aff.channels || '—'}</dd></div>
          </dl>
          <Field label={t('m_status')}>
            <Select value={f.status} onChange={e => setF({ ...f, status: e.target.value as Status })}
              options={(['pending', 'approved', 'rejected', 'suspended'] as const).map(s => ({ value: s, label: t(`st_${s}` as Key) }))} />
          </Field>
          <Field label={t('m_rate')} hint={t('m_rate_hint')}>
            <Input type="number" dir="ltr" min={0} max={90} step="0.5" value={f.rate} onChange={e => setF({ ...f, rate: e.target.value })} />
          </Field>
          <Field label={t('m_note')}><Textarea rows={2} maxLength={1000} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
        </form>
      )}
    </Modal>
  )
}

/* ── Commissions ────────────────────────────────────────────── */
function CommissionsTab({ rows, loading, codes, filter, setFilter }: { rows: Comm[]; loading: boolean; codes: Record<string, string>; filter: Filter; setFilter: (v: Filter) => void }) {
  const { t, fmtDate } = useAdminT(messages)
  const money = useMoney()
  const qc = useQueryClient()
  const [reverse, setReverse] = useState<Comm | null>(null)
  const m = useMutation(({ id, action }: { id: string; action: 'approve' | 'reverse' }) => axios.patch(`/api/admin/affiliates/commissions/${id}`, { action }), {
    onSuccess: () => { toast.success(t('updated')); qc.invalidateQueries('admin-affiliates'); setReverse(null) },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  return (
    <>
      <div className="flex justify-end px-4 pt-4">
        <Tabs size="sm" variant="segmented" value={filter} onChange={v => setFilter(v as Filter)}
          tabs={[{ id: 'flagged', label: t('filter_flagged') }, { id: 'all', label: t('filter_all') }]} />
      </div>
      <DataTable<Comm> rows={rows} loading={loading} rowKey={r => r.id} minWidth={820} caption={t('tab_commissions')}
        empty={<EmptyState size="sm" icon={CheckCircleIcon} title={filter === 'flagged' ? t('empty_commissions_flagged') : t('empty_commissions')} />}
        columns={[
          { key: 'd', header: t('col_date'), cell: r => <span className="whitespace-nowrap text-ink">{fmtDate(r.created_at)}</span> },
          { key: 'a', header: t('col_affiliate'), cell: r => <span dir="ltr" className="font-mono text-xs font-semibold text-ink">{r.affiliate?.code || '—'}</span> },
          { key: 'c', header: t('col_customer'), hideBelow: 'md', cell: r => <span dir="ltr" className="truncate text-xs text-muted">{r.referred_email || '—'}</span> },
          { key: 'g', header: t('col_paid_amount'), align: 'end', hideBelow: 'lg', cell: r => <span dir="ltr" className="tabular text-muted">{money(r.gross_amount, r.currency)}</span> },
          { key: 'm', header: t('col_commission'), align: 'end', cell: r => <span dir="ltr" className={cn('tabular font-semibold', r.status === 'reversed' ? 'text-muted line-through' : 'text-ink')}>{money(Number(r.amount) - (r.status === 'reversed' ? 0 : Number(r.reversed_amount || 0)), r.currency)}</span> },
          { key: 'f', header: t('col_flags'), cell: r => r.fraud_flags.length ? (
            <div className="flex flex-wrap gap-1">{r.fraud_flags.map(f => <Badge key={f} tone="warning" size="sm">{t(`flag_${f}` as Key)}</Badge>)}</div>
          ) : <span className="text-xs text-success">{t('no_flags')}</span> },
          { key: 's', header: t('col_status'), cell: r => { const st = r.status === 'pending' && Date.parse(r.available_at) <= Date.now() ? 'approved' : r.status; return <Badge tone={CS_TONE[st]} dot>{t(`cs_${st}` as Key)}</Badge> } },
          { key: 'x', header: <span className="sr-only">{t('actions')}</span>, align: 'end', cell: r => r.status === 'reversed' ? null : (
            <div className="flex justify-end gap-1.5">
              {r.status === 'flagged' && <Button size="xs" loading={m.isLoading && m.variables?.id === r.id && m.variables.action === 'approve'} onClick={() => m.mutate({ id: r.id, action: 'approve' })}>{t('approve')}</Button>}
              <Button size="xs" variant="ghost" onClick={() => setReverse(r)}>{t('reverse')}</Button>
            </div>
          ) },
        ]} />
      <ConfirmDialog open={!!reverse} destructive onClose={() => setReverse(null)} loading={m.isLoading} title={t('reverse_title')} description={t('reverse_desc')}
        confirmLabel={t('reverse')} cancelLabel={t('cancel')} onConfirm={() => { if (reverse) m.mutate({ id: reverse.id, action: 'reverse' }) }} />
    </>
  )
}

/* ── Payouts ────────────────────────────────────────────────── */
function PayoutsTab({ rows, loading, codes }: { rows: Pay[]; loading: boolean; codes: Record<string, string> }) {
  const { t, fmtDate } = useAdminT(messages)
  const money = useMoney()
  const qc = useQueryClient()
  const [pay, setPay] = useState<Pay | null>(null)
  const [reject, setReject] = useState<Pay | null>(null)
  const [reference, setReference] = useState('')
  useEffect(() => { if (pay) setReference('') }, [pay])
  const m = useMutation(({ id, action, reference }: { id: string; action: 'approve' | 'pay' | 'reject'; reference?: string }) => axios.patch(`/api/admin/affiliates/payouts/${id}`, { action, reference }), {
    onSuccess: () => { toast.success(t('updated')); qc.invalidateQueries('admin-affiliates'); setPay(null); setReject(null) },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  const open = (s: string) => s === 'requested' || s === 'approved'
  return (
    <>
      <div className="px-4 pt-4"><Notice tone="info" icon={BanknotesIcon}>{t('s_manual')}</Notice></div>
      <DataTable<Pay> rows={rows} loading={loading} rowKey={r => r.id} minWidth={820} caption={t('tab_payouts')}
        empty={<EmptyState size="sm" icon={WalletIcon} title={t('empty_payouts')} />}
        columns={[
          { key: 'd', header: t('col_date'), cell: r => <span className="whitespace-nowrap text-ink">{fmtDate(r.requested_at)}</span> },
          { key: 'a', header: t('col_affiliate'), cell: r => <Who name={r.affiliate?.name} email={r.affiliate?.email} code={r.affiliate?.code} /> },
          { key: 'm', header: t('col_amount'), align: 'end', cell: r => <span dir="ltr" className="tabular font-semibold text-ink">{money(r.amount, r.currency)}</span> },
          { key: 'me', header: t('col_method'), hideBelow: 'md', cell: r => <span className="text-muted">{t(`method_${r.method}` as Key)}</span> },
          { key: 'pd', header: t('col_details'), hideBelow: 'lg', cell: r => <span dir="ltr" className="block max-w-[220px] truncate font-mono text-xs text-body" title={r.payout_details || undefined}>{open(r.status) ? (r.payout_details || '—') : (r.reference || '—')}</span> },
          { key: 's', header: t('col_status'), cell: r => <Badge tone={PS_TONE[r.status]} dot>{t(`ps_${r.status}` as Key)}</Badge> },
          { key: 'x', header: <span className="sr-only">{t('actions')}</span>, align: 'end', cell: r => !open(r.status) ? null : (
            <div className="flex justify-end gap-1.5">
              {r.status === 'requested' && <Button size="xs" variant="secondary" loading={m.isLoading && m.variables?.id === r.id && m.variables.action === 'approve'} onClick={() => m.mutate({ id: r.id, action: 'approve' })}>{t('approve')}</Button>}
              <Button size="xs" icon={CheckCircleIcon} onClick={() => setPay(r)}>{t('mark_paid')}</Button>
              <Button size="xs" variant="ghost" onClick={() => setReject(r)}>{t('reject')}</Button>
            </div>
          ) },
        ]} />
      <Modal open={!!pay} onClose={() => setPay(null)} icon={BanknotesIcon} title={t('pay_title')} description={pay ? t('pay_desc', { amount: money(pay.amount, pay.currency) }) : undefined}
        footer={<><Button variant="secondary" onClick={() => setPay(null)}>{t('cancel')}</Button><Button type="submit" form="aff-pay" loading={m.isLoading} disabled={!reference.trim()}>{t('mark_paid')}</Button></>}>
        {pay && (
          <form id="aff-pay" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (reference.trim()) m.mutate({ id: pay.id, action: 'pay', reference: reference.trim() }) }}>
            <div className="rounded-xl bg-surface-2 p-3 text-sm">
              <p className="text-xs text-muted">{t('col_details')} · {t(`method_${pay.method}` as Key)}</p>
              <p dir="ltr" className="mt-1 break-all text-start font-mono text-ink">{pay.payout_details || '—'}</p>
            </div>
            <Field label={t('pay_reference')} required><Input dir="ltr" maxLength={200} value={reference} onChange={e => setReference(e.target.value)} placeholder="TXN-123456" /></Field>
          </form>
        )}
      </Modal>
      <ConfirmDialog open={!!reject} destructive onClose={() => setReject(null)} loading={m.isLoading} title={t('reject_title')} description={t('reject_desc')}
        confirmLabel={t('reject')} cancelLabel={t('cancel')} onConfirm={() => { if (reject) m.mutate({ id: reject.id, action: 'reject' }) }} />
    </>
  )
}

/* ── Settings ───────────────────────────────────────────────── */
function SettingsTab({ value, saving, onSave }: { value: ProgramSettings; saving: boolean; onSave: (s: ProgramSettings) => void }) {
  const { t } = useAdminT(messages)
  const [f, setF] = useState(value)
  useEffect(() => setF(value), [value])
  const dirty = JSON.stringify(f) !== JSON.stringify(value)
  const n = (v: string) => (v === '' ? 0 : Number(v))
  const lifetime = f.recurring_months < 0
  return (
    <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:p-6">
      <div className="flex flex-col gap-4">
        <SectionHeaderPlain title={t('s_title')} icon={Cog6ToothIcon} />
        <div className="rounded-xl border border-line-soft bg-surface-2 px-4 py-3">
          <Switch checked={f.enabled} onChange={v => setF({ ...f, enabled: v })} label={t('s_enabled')} description={t('s_enabled_desc')} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('s_rate')}><Input type="number" dir="ltr" min={0} max={90} step="0.5" value={f.base_rate_pct} onChange={e => setF({ ...f, base_rate_pct: n(e.target.value) })} /></Field>
          <Field label={t('s_recurring')}>
            <Input type="number" dir="ltr" min={1} max={120} disabled={lifetime} value={lifetime ? '' : f.recurring_months} onChange={e => setF({ ...f, recurring_months: Math.max(1, n(e.target.value)) })} />
          </Field>
          <div className="col-span-2"><Checkbox checked={lifetime} onChange={e => setF({ ...f, recurring_months: e.target.checked ? -1 : 12 })} label={t('s_lifetime')} /></div>
          <Field label={t('s_cookie')}><Input type="number" dir="ltr" min={1} max={365} value={f.cookie_days} onChange={e => setF({ ...f, cookie_days: n(e.target.value) })} /></Field>
          <Field label={t('s_hold')}><Input type="number" dir="ltr" min={0} max={180} value={f.hold_days} onChange={e => setF({ ...f, hold_days: n(e.target.value) })} /></Field>
          <Field label={t('s_min')}><Input type="number" dir="ltr" min={0} step="1" value={f.min_payout} onChange={e => setF({ ...f, min_payout: n(e.target.value) })} /></Field>
        </div>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-ink">{t('s_methods')}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {PAYOUT_METHODS.map(m => (
              <Checkbox key={m} label={t(`method_${m}` as Key)} checked={f.payout_methods.includes(m)}
                onChange={e => setF({ ...f, payout_methods: e.target.checked ? [...f.payout_methods, m] : f.payout_methods.filter(x => x !== m) })} />
            ))}
          </div>
        </fieldset>
      </div>
      <div className="flex flex-col gap-4">
        <div>
          <p className="text-sm font-medium text-ink">{t('s_tiers')}</p>
          <p className="mt-0.5 text-xs text-muted">{t('s_tiers_desc')}</p>
        </div>
        <ul className="flex flex-col gap-2">
          {f.tiers.map((tier, i) => (
            <li key={i} className="flex items-end gap-2">
              <Field className="flex-1" label={t('s_tier_min')}><Input type="number" dir="ltr" min={1} value={tier.min_paid}
                onChange={e => setF({ ...f, tiers: f.tiers.map((x, j) => (j === i ? { ...x, min_paid: n(e.target.value) } : x)) })} /></Field>
              <Field className="flex-1" label={t('s_tier_rate')}><Input type="number" dir="ltr" min={0} max={90} step="0.5" value={tier.rate_pct}
                onChange={e => setF({ ...f, tiers: f.tiers.map((x, j) => (j === i ? { ...x, rate_pct: n(e.target.value) } : x)) })} /></Field>
              <Button variant="ghost" size="icon" icon={TrashIcon} aria-label={t('s_remove_tier')} onClick={() => setF({ ...f, tiers: f.tiers.filter((_, j) => j !== i) })} />
            </li>
          ))}
        </ul>
        <Button variant="secondary" size="sm" icon={PlusIcon} className="self-start" disabled={f.tiers.length >= 10}
          onClick={() => setF({ ...f, tiers: [...f.tiers, { min_paid: (f.tiers[f.tiers.length - 1]?.min_paid || 0) + 10, rate_pct: f.base_rate_pct + 5 }] })}>{t('s_add_tier')}</Button>
        <Notice tone="info" icon={BanknotesIcon}>{t('s_manual')}</Notice>
        <Notice tone="violet" icon={ShieldCheckIcon}>{t('s_webhook')}</Notice>
        <div className="flex justify-end"><Button loading={saving} disabled={!dirty} onClick={() => onSave(f)}>{t('save')}</Button></div>
      </div>
    </div>
  )
}

function SectionHeaderPlain({ title, icon: Icon }: { title: string; icon: React.ElementType }) {
  return <h2 className="flex items-center gap-2 text-[17px] font-semibold text-ink"><Icon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{title}</h2>
}

