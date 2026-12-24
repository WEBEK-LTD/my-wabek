import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BanknotesIcon, CheckCircleIcon, ClipboardDocumentCheckIcon, InboxStackIcon, LockClosedIcon, NoSymbolIcon, PaperAirplaneIcon,
  PuzzlePieceIcon, SignalIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import AdminLayout from '@/components/layout/AdminLayout'
import { Badge, Button, Card, Checkbox, ConfirmDialog, DataTable, EmptyState, Field, Input, Modal, PageHeader, Skeleton, Tabs, Textarea, cn } from '@/components/ui'
import { useAdminT } from '@/components/admin/i18n'
import { ErrorState, Notice } from '@/components/admin/shared'
import { pgError } from '@/components/platform-growth/shared'
import { AppIcon, scopeLabel, useMoney } from '@/components/platform-growth/marketplace/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/admin/platform-growth-marketplace'
import mkt from '@/locales/dashboard/platform-growth/marketplace'
import { MKT_LANGS, type MktCategory, type MktKind, type MktManifest, type ReviewItem } from '@/lib/platform-growth/marketplace/core'

type Status = 'draft' | 'in_review' | 'approved' | 'rejected' | 'suspended'
interface AApp {
  id: string; slug: string; kind: MktKind; category: MktCategory; name: string; manifest: MktManifest; scopes: string[]
  pricing_model: 'free' | 'one_time'; price: number; currency: string; status: Status; review_note: string | null; submitted_at: string | null
  revenue_share_pct: number; installs_count: number; install_webhook_url: string | null; review_checklist: Partial<Record<ReviewItem, boolean>>
  checklist_items: ReviewItem[]; sandbox_result: { ok: boolean; status: number | null; latency_ms: number; error?: string; at: string } | null
  partner_name: string | null; partner_email: string | null; updated_at: string
}
interface Rev {
  id: string; created_at: string; app_name: string | null; partner_name: string | null; account_name: string | null
  gross_amount: number; platform_share: number; partner_share: number; currency: string; status: 'unpaid' | 'paid' | 'refunded'
}

const STATUSES: Status[] = ['in_review', 'approved', 'rejected', 'suspended', 'draft']
const ST_TONE = { draft: 'neutral', in_review: 'info', approved: 'success', rejected: 'warning', suspended: 'danger' } as const

function useAdminCodes() {
  const { t } = useAdminT(messages)
  return {
    checklist_incomplete: t('err_checklist_incomplete'), sandbox_required: t('err_sandbox_required'), note_required: t('err_note_required'),
    no_webhook: t('err_no_webhook'), bad_status: t('err_bad_status'), invalid_manifest: t('err_invalid_manifest'),
    invalid_share: t('err_invalid_share'), nothing_selected: t('err_nothing_selected'),
  }
}

export default function AdminMarketplacePage() {
  const { t } = useAdminT(messages)
  const [tab, setTab] = useState<'review' | 'revenue'>('review')
  return (
    <AdminLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')} />
        <Tabs value={tab} onChange={id => setTab(id as 'review' | 'revenue')}
          tabs={[{ id: 'review', label: t('tab_review'), icon: ClipboardDocumentCheckIcon }, { id: 'revenue', label: t('tab_revenue'), icon: BanknotesIcon }]} />
        {tab === 'review' ? <ReviewTab /> : <RevenueTab />}
      </div>
    </AdminLayout>
  )
}

function ReviewTab() {
  const { t, fmtDate, fmtNumber } = useAdminT(messages)
  const { t: tm } = useT(mkt)
  const [status, setStatus] = useState<Status>('in_review')
  const [openId, setOpenId] = useState<string | null>(null)
  const { data, isLoading, isError, refetch } = useQuery<{ apps: AApp[]; totals: Record<string, number> }>(['admin-mkt', status],
    () => axios.get('/api/admin/marketplace', { params: { status } }).then(r => r.data), { keepPreviousData: true })
  const open = data?.apps.find(a => a.id === openId) || null
  if (isError) return <ErrorState onRetry={() => refetch()} />
  return (
    <Card padding="none">
      <div className="overflow-x-auto border-b border-line-soft px-4 py-3">
        <Tabs size="sm" variant="pills" value={status} onChange={id => setStatus(id as Status)}
          tabs={STATUSES.map(s => ({ id: s, label: t(`st_${s}`), count: data?.totals?.[s] || undefined }))} />
      </div>
      <DataTable<AApp> rows={data?.apps} loading={isLoading} rowKey={a => a.id} minWidth={720} caption={t('title')} onRowClick={a => setOpenId(a.id)}
        empty={<EmptyState icon={InboxStackIcon} title={t('empty_title')} description={t('empty_desc')} />}
        columns={[
          { key: 'app', header: t('col_app'), cell: a => (
            <div className="flex min-w-0 items-center gap-3">
              <AppIcon app={{ icon_url: a.manifest?.icon_url || null, category: a.category }} size="sm" />
              <div className="min-w-0"><p className="truncate font-medium text-ink" dir="auto">{a.name}</p><p className="text-xs text-muted">{tm(`kind_${a.kind}`)} · {tm(`cat_${a.category}`)}</p></div>
            </div>
          ) },
          { key: 'partner', header: t('col_partner'), hideBelow: 'md', cell: a => <div className="min-w-0"><p className="truncate text-ink" dir="auto">{a.partner_name || '—'}</p><p className="truncate text-xs text-muted" dir="ltr">{a.partner_email}</p></div> },
          { key: 'sub', header: t('col_submitted'), hideBelow: 'lg', cell: a => <span className="text-muted">{fmtDate(a.submitted_at)}</span> },
          { key: 'inst', header: t('col_installs'), align: 'end', hideBelow: 'sm', cell: a => <span className="tabular">{fmtNumber(a.installs_count)}</span> },
          { key: 'st', header: '', align: 'end', cell: a => <span className="inline-flex items-center gap-2"><Badge tone={ST_TONE[a.status]} size="sm" dot>{t(`st_${a.status}`)}</Badge><Button size="sm" variant="secondary" onClick={e => { e.stopPropagation(); setOpenId(a.id) }}>{t('review')}</Button></span> },
        ]} />
      {open && <ReviewModal app={open} onClose={() => setOpenId(null)} />}
    </Card>
  )
}

function ReviewModal({ app, onClose }: { app: AApp; onClose: () => void }) {
  const { t, fmtDateTime, fmtNumber } = useAdminT(messages)
  const { t: tm } = useT(mkt)
  const money = useMoney()
  const codes = useAdminCodes()
  const qc = useQueryClient()
  const [checklist, setChecklist] = useState(app.review_checklist || {})
  const [share, setShare] = useState(String(app.revenue_share_pct))
  const [note, setNote] = useState(app.review_note || '')
  const [lang, setLang] = useState<string>('en')
  const [askSuspend, setAskSuspend] = useState(false)
  // An emptied field is not 0 %.
  const shareOk = share.trim() !== '' && Number(share) >= 0 && Number(share) <= 100
  useEffect(() => { setChecklist(app.review_checklist || {}) }, [app.review_checklist])
  const refresh = () => qc.invalidateQueries('admin-mkt')
  const onErr = (e: unknown) => void toast.error(pgError(e, codes))

  const saveList = useMutation(() => axios.patch(`/api/admin/marketplace/${app.id}`, { checklist, revenue_share_pct: Number(share) }), {
    onSuccess: () => { toast.success(t('checklist_saved')); refresh() }, onError: onErr,
  })
  const ping = useMutation(() => axios.post(`/api/admin/marketplace/${app.id}`, { action: 'ping' }), { onSuccess: refresh, onError: onErr })
  const decide = useMutation((action: 'approve' | 'reject' | 'suspend' | 'reinstate') => axios.post(`/api/admin/marketplace/${app.id}`, { action, note }).then(() => action), {
    onSuccess: action => {
      toast.success(t(({ approve: 'approved_ok', reject: 'rejected_ok', suspend: 'suspended_ok', reinstate: 'reinstated_ok' } as const)[action]))
      refresh(); onClose()
    },
    onError: onErr,
  })
  const allTicked = app.checklist_items.every(i => checklist[i])
  const dirty = JSON.stringify(checklist) !== JSON.stringify(app.review_checklist || {}) || !shareOk || Number(share) !== Number(app.revenue_share_pct)
  const m = app.manifest
  const text = (v: Partial<Record<string, string>> | undefined) => v?.[lang] || ''
  const sr = app.sandbox_result

  return (
    <Modal open onClose={onClose} size="xl" sheetOnMobile title={t('review_title', { name: app.name })}
      description={<span className="inline-flex items-center gap-2"><Badge tone={ST_TONE[app.status]} size="sm" dot>{t(`st_${app.status}`)}</Badge>{app.partner_name}</span>}
      footer={
        <div className="flex w-full flex-wrap justify-end gap-2">
          {app.status === 'suspended' && <Button variant="secondary" loading={decide.isLoading && decide.variables === 'reinstate'} onClick={() => decide.mutate('reinstate')}>{t('reinstate')}</Button>}
          {app.status === 'approved' && <Button variant="secondary" icon={NoSymbolIcon} loading={decide.isLoading && decide.variables === 'suspend'}
            onClick={() => { if (note.trim()) setAskSuspend(true); else toast.error(t('err_note_required')) }}>{t('suspend')}</Button>}
          {app.status === 'in_review' && <Button variant="secondary" icon={XCircleIcon} loading={decide.isLoading && decide.variables === 'reject'} onClick={() => decide.mutate('reject')}>{t('reject')}</Button>}
          {app.status !== 'approved' && app.status !== 'draft' && <Button icon={CheckCircleIcon} disabled={!allTicked || dirty} loading={decide.isLoading && decide.variables === 'approve'} onClick={() => decide.mutate('approve')}>{t('approve')}</Button>}
        </div>
      }>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="flex min-w-0 flex-col gap-4">
          <h3 className="eyebrow">{t('manifest')}</h3>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-xs text-muted">{t('m_kind')}</dt><dd className="text-ink">{tm(`kind_${app.kind}`)}</dd></div>
            <div><dt className="text-xs text-muted">{t('m_category')}</dt><dd className="text-ink">{tm(`cat_${app.category}`)}</dd></div>
            <div><dt className="text-xs text-muted">{t('m_pricing')}</dt><dd className="text-ink">{app.pricing_model === 'free' ? t('m_free') : money(app.price, app.currency)}</dd></div>
            <div><dt className="text-xs text-muted">{t('m_support')}</dt><dd className="truncate text-ink" dir="ltr">{m?.support_email || '—'}</dd></div>
            <div className="col-span-2"><dt className="text-xs text-muted">{t('m_webhook')}</dt><dd className="break-all font-mono text-xs text-ink" dir="ltr">{app.install_webhook_url || '—'}</dd></div>
            <div className="col-span-2 flex flex-wrap gap-3">
              {m?.privacy_url && <a className="text-sm text-brand-ink underline" href={m.privacy_url} target="_blank" rel="noopener noreferrer nofollow">{t('m_privacy')}</a>}
              {m?.website_url && <a className="text-sm text-brand-ink underline" href={m.website_url} target="_blank" rel="noopener noreferrer nofollow">{t('m_website')}</a>}
            </div>
          </dl>
          <div>
            <p className="mb-1.5 text-xs text-muted">{t('m_scopes')}</p>
            {app.scopes.length ? <div className="flex flex-wrap gap-1.5">{app.scopes.map(s => <Badge key={s} tone="neutral" size="sm" icon={LockClosedIcon}>{scopeLabel(tm, s)}</Badge>)}</div> : <p className="text-sm text-muted">{t('m_no_scopes')}</p>}
          </div>
          <div className="rounded-card border border-line-soft p-3">
            <Tabs size="sm" variant="segmented" value={lang} onChange={setLang} tabs={MKT_LANGS.map(l => ({ id: l, label: l.toUpperCase() }))} />
            <p className="mt-3 text-sm font-medium text-ink" dir="auto">{text(m?.tagline) || <span className="text-muted">{t('m_missing_lang')}</span>}</p>
            {text(m?.description) && <p className="mt-2 whitespace-pre-line text-sm text-body" dir="auto">{text(m?.description)}</p>}
          </div>
          {!!m?.template?.quick_replies?.length && (
            <div>
              <p className="mb-1.5 text-xs text-muted">{t('m_quick_replies', { n: m.template.quick_replies.length })}</p>
              <ul className="flex flex-col gap-2">
                {m.template.quick_replies.map((q, i) => (
                  <li key={i} className="rounded-xl bg-surface-2 px-3 py-2 text-sm"><p className="font-medium text-ink" dir="auto">{q.title}{q.shortcut && <code dir="ltr" className="ms-2 text-2xs text-muted">/{q.shortcut}</code>}</p><p className="whitespace-pre-line text-body" dir="auto">{q.message}</p></li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <aside className="flex flex-col gap-4">
          <div className="rounded-card border border-line-soft p-4">
            <h3 className="text-sm font-semibold text-ink">{t('sandbox')}</h3>
            <p className="mt-0.5 text-xs text-muted">{t('sandbox_desc')}</p>
            <div className={cn('mt-3 rounded-xl px-3 py-2 text-sm', !sr ? 'bg-surface-2 text-muted' : sr.ok ? 'bg-success-bg text-success' : 'bg-danger-bg text-danger')} role="status">
              {!sr ? t('sandbox_never') : sr.ok ? t('sandbox_ok', { status: sr.status, ms: sr.latency_ms }) : t('sandbox_fail', { reason: sr.status ? `HTTP ${sr.status}` : (sr.error || '—') })}
              {sr && <span className="block text-xs opacity-80">{t('sandbox_at', { date: fmtDateTime(sr.at) })}</span>}
            </div>
            <Button className="mt-3" size="sm" variant="secondary" icon={app.install_webhook_url ? PaperAirplaneIcon : SignalIcon} disabled={!app.install_webhook_url}
              loading={ping.isLoading} onClick={() => ping.mutate()}>{t('sandbox_run')}</Button>
          </div>
          <div className="rounded-card border border-line-soft p-4">
            <h3 className="text-sm font-semibold text-ink">{t('checklist')}</h3>
            <p className="mb-3 mt-0.5 text-xs text-muted">{t('checklist_hint')}</p>
            <div className="flex flex-col gap-2.5">
              {app.checklist_items.map(i => (
                <Checkbox key={i} checked={!!checklist[i]} label={t(`ck_${i}`)} disabled={i === 'webhook_sandbox_ok' && !sr?.ok}
                  onChange={e => setChecklist({ ...checklist, [i]: e.target.checked })} />
              ))}
            </div>
            <Field label={t('share')} hint={t('share_hint')} error={shareOk ? undefined : t('err_invalid_share')} className="mt-4">
              <Input type="number" dir="ltr" min={0} max={100} step="0.5" value={share} onChange={e => setShare(e.target.value)} />
            </Field>
            <Button className="mt-3" size="sm" variant="secondary" disabled={!dirty || !shareOk} loading={saveList.isLoading} onClick={() => saveList.mutate()}>{t('save_checklist')}</Button>
          </div>
          <Field label={t('note')} hint={t('note_hint')}>
            <Textarea rows={3} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} dir="auto" />
          </Field>
        </aside>
      </div>
      <ConfirmDialog open={askSuspend} destructive onClose={() => setAskSuspend(false)} loading={decide.isLoading} title={t('suspend_title', { name: app.name })}
        description={t('suspend_desc', { n: fmtNumber(app.installs_count) })} confirmLabel={t('suspend')} onConfirm={() => { decide.mutate('suspend') }} />
    </Modal>
  )
}

function RevenueTab() {
  const { t, fmtDate, fmtNumber } = useAdminT(messages)
  const money = useMoney()
  const codes = useAdminCodes()
  const qc = useQueryClient()
  const { data, isLoading, isError, refetch } = useQuery<{ rows: Rev[] }>('admin-mkt-revenue', () => axios.get('/api/admin/marketplace/revenue').then(r => r.data))
  const [sel, setSel] = useState<string[]>([])
  const [reference, setReference] = useState('')
  const rows = data?.rows || []
  const selRows = rows.filter(r => sel.includes(r.id))
  const totals = useMemo(() => {
    const by: Record<string, number> = {}
    for (const r of selRows) by[r.currency] = (by[r.currency] || 0) + Number(r.partner_share)
    return Object.entries(by).map(([c, v]) => money(v, c)).join(' + ')
  }, [selRows]) // eslint-disable-line react-hooks/exhaustive-deps
  const pay = useMutation(() => axios.post('/api/admin/marketplace/revenue', { ids: sel, reference: reference || null }).then(r => r.data as { updated: number }), {
    onSuccess: r => { toast.success(t('marked_paid', { n: fmtNumber(r.updated) })); setSel([]); setReference(''); qc.invalidateQueries('admin-mkt-revenue') },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  if (isError) return <ErrorState onRetry={() => refetch()} />
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info" icon={BanknotesIcon}>{t('payout_note')}</Notice>
      {sel.length > 0 && (
        <Card className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <p className="flex-1 text-sm font-medium text-ink">{t('selected', { n: fmtNumber(sel.length), amount: totals })}</p>
          <Field label={t('reference')} className="sm:w-72"><Input value={reference} maxLength={200} onChange={e => setReference(e.target.value)} /></Field>
          <Button icon={CheckCircleIcon} loading={pay.isLoading} onClick={() => pay.mutate()}>{t('mark_paid')}</Button>
        </Card>
      )}
      <Card padding="none">
        {isLoading ? <div className="p-5"><Skeleton lines={5} /></div> : (
          <DataTable<Rev> rows={rows} rowKey={r => r.id} minWidth={820} caption={t('tab_revenue')}
            empty={<EmptyState icon={PuzzlePieceIcon} title={t('rev_empty_title')} description={t('rev_empty_desc')} />}
            columns={[
              { key: 'sel', header: '', cell: r => r.status === 'unpaid'
                ? <Checkbox aria-label={t('select_row')} checked={sel.includes(r.id)} onChange={e => setSel(e.target.checked ? [...sel, r.id] : sel.filter(x => x !== r.id))} />
                : null },
              { key: 'date', header: t('col_date'), cell: r => <span className="text-muted">{fmtDate(r.created_at)}</span> },
              { key: 'app', header: t('col_app'), cell: r => <span className="font-medium text-ink">{r.app_name || '—'}</span> },
              { key: 'partner', header: t('col_partner'), hideBelow: 'md', cell: r => r.partner_name || '—' },
              { key: 'acct', header: t('col_account'), hideBelow: 'lg', cell: r => <span className="text-muted">{r.account_name || '—'}</span> },
              { key: 'gross', header: t('col_gross'), align: 'end', cell: r => <span className="tabular">{money(r.gross_amount, r.currency)}</span> },
              { key: 'plat', header: t('col_platform'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular text-muted">{money(r.platform_share, r.currency)}</span> },
              { key: 'ps', header: t('col_partner_share'), align: 'end', cell: r => <span className="tabular font-semibold text-ink">{money(r.partner_share, r.currency)}</span> },
              { key: 'st', header: t('col_status'), cell: r => <Badge size="sm" dot tone={r.status === 'paid' ? 'success' : r.status === 'refunded' ? 'neutral' : 'warning'}>{t(`rs_${r.status}`)}</Badge> },
            ]} />
        )}
      </Card>
    </div>
  )
}
