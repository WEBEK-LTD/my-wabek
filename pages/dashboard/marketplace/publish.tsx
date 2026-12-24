import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, BanknotesIcon, BuildingStorefrontIcon, ChatBubbleLeftEllipsisIcon, ClipboardDocumentIcon, CubeIcon, EllipsisHorizontalIcon, KeyIcon,
  PaperAirplaneIcon, PencilSquareIcon, PlusIcon, PuzzlePieceIcon, TrashIcon, UsersIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Badge, Button, Card, ConfirmDialog, DataTable, Dropdown, EmptyState, Modal, PageHeader, Skeleton, StatCard,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { SectionHeader, copyText, errBody, pgError } from '@/components/platform-growth/shared'
import { AppIcon, Stars, useMoney } from '@/components/platform-growth/marketplace/shared'
import { EMPTY_DRAFT, ManifestEditor, ManifestErrors, cleanDraft, type Draft } from '@/components/platform-growth/marketplace/ManifestEditor'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/marketplace-publish'
import mkt from '@/locales/dashboard/platform-growth/marketplace'
import type { ManifestError, MktCategory, MktKind } from '@/lib/platform-growth/marketplace/core'

type Status = 'draft' | 'in_review' | 'approved' | 'rejected' | 'suspended'
interface PApp {
  id: string; slug: string; kind: MktKind; category: MktCategory; name: string; manifest: Draft & { icon_url?: string }; scopes: string[]
  pricing_model: 'free' | 'one_time'; price: number; currency: string; status: Status; review_note: string | null
  revenue_share_pct: number; rating_avg: number; rating_count: number; installs_count: number; updated_at: string
}
interface Rev { id: string; app_id: string; gross_amount: number; currency: string; partner_share: number; status: 'unpaid' | 'paid' | 'refunded'; created_at: string }
interface Data { partner: boolean; apps: PApp[]; revenue: Rev[]; revenue_count?: number; totals?: { status: Rev['status']; currency: string; partner_share: number }[] }

const ST_TONE = { draft: 'neutral', in_review: 'info', approved: 'success', rejected: 'warning', suspended: 'danger' } as const
const RS_TONE = { unpaid: 'warning', paid: 'success', refunded: 'neutral' } as const

export default function PublishAppsPage() {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const { t: tm } = useT(mkt)
  const money = useMoney()
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<Data>('mkt-partner', () => axios.get('/api/platform-growth/marketplace/partner/apps').then(r => r.data))
  const [editing, setEditing] = useState<PApp | 'new' | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'rotate' | 'delete'; app: PApp } | null>(null)
  const codes = {
    not_partner: t('err_not_partner'), bad_status: t('err_bad_status'), app_in_use: t('err_app_in_use'),
    app_suspended: t('err_app_suspended'), invalid_manifest: t('err_invalid_manifest'),
  }

  const action = useMutation((p: { app: PApp; kind: 'submit' | 'rotate' | 'delete' }) => p.kind === 'delete'
    ? axios.delete(`/api/platform-growth/marketplace/partner/apps/${p.app.id}`).then(r => r.data)
    : axios.post(`/api/platform-growth/marketplace/partner/apps/${p.app.id}`, { action: p.kind === 'rotate' ? 'rotate_secret' : 'submit' }).then(r => r.data), {
    onSuccess: (r: { webhook_secret?: string }, p) => {
      if (p.kind === 'rotate' && r.webhook_secret) setSecret(r.webhook_secret)
      if (p.kind === 'submit') toast.success(t('submitted'))
      if (p.kind === 'delete') toast.success(t('deleted'))
      setConfirm(null)
      qc.invalidateQueries('mkt-partner')
    },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })

  const apps = data?.apps || []
  const revenue = data?.revenue || []
  // One amount per currency, added up over all sales (the table below holds the newest 200).
  const sum = (s: Rev['status']) => {
    const rows = (data?.totals || []).filter(r => r.status === s)
    return rows.length ? rows.map(r => money(r.partner_share, r.currency)).join(' + ') : money(0, 'USD')
  }
  const appName = new Map(apps.map(a => [a.id, a.name]))

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')} back={{ href: '/dashboard/marketplace', label: t('back') }}
          actions={data?.partner ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('new_app')}</Button> : undefined} />
        {error ? <LoadError onRetry={() => refetch()} description={pgError(error, codes)} /> : isLoading ? (
          <div className="flex flex-col gap-4"><Skeleton className="h-24 w-full rounded-card" /><Skeleton className="h-64 w-full rounded-card" /></div>
        ) : !data?.partner ? (
          <EmptyState variant="card" icon={BuildingStorefrontIcon} title={t('not_partner_title')} description={t('not_partner_desc')}
            action={<Button href="/dashboard/reseller">{t('go_reseller')}</Button>} />
        ) : (
          <>
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard icon={CubeIcon} label={t('stat_apps')} value={fmtNumber(apps.length)} />
              <StatCard icon={UsersIcon} label={t('stat_installs')} value={fmtNumber(apps.reduce((a, x) => a + x.installs_count, 0))} />
              <StatCard icon={BanknotesIcon} label={t('stat_unpaid')} value={sum('unpaid')} />
              <StatCard icon={BanknotesIcon} label={t('stat_paid')} value={sum('paid')} />
            </div>

            <Card padding="none">
              <SectionHeader title={t('apps')} subtitle={t('apps_sub')} icon={PuzzlePieceIcon} />
              {apps.length === 0 ? (
                <EmptyState icon={PuzzlePieceIcon} title={t('empty_title')} description={t('empty_desc')} action={<Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('new_app')}</Button>} />
              ) : (
                <ul className="divide-y divide-line-soft">
                  {apps.map(a => (
                    <li key={a.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <AppIcon app={{ icon_url: a.manifest?.icon_url || null, category: a.category }} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[15px] font-semibold text-ink" dir="auto">{a.name}</span>
                            <Badge tone={ST_TONE[a.status]} size="sm" dot>{t(`st_${a.status}`)}</Badge>
                            <Badge tone="neutral" size="sm">{tm(`kind_${a.kind}`)}</Badge>
                          </div>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                            <span dir="ltr">{a.slug}</span><span aria-hidden="true">·</span>
                            <span>{t('col_installs')}: <span className="tabular">{fmtNumber(a.installs_count)}</span></span><span aria-hidden="true">·</span>
                            {a.rating_count ? <span className="inline-flex items-center gap-1"><Stars value={a.rating_avg} />({fmtNumber(a.rating_count)})</span> : <span>{tm('no_ratings')}</span>}
                            <span aria-hidden="true">·</span><span>{t('col_updated')}: {fmtDate(a.updated_at)}</span>
                          </p>
                          {a.review_note && (a.status === 'rejected' || a.status === 'suspended' || a.status === 'draft') && (
                            <p className="mt-2 flex items-start gap-2 rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">
                              <ChatBubbleLeftEllipsisIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                              <span><b className="font-medium">{t('review_note')}:</b> <span dir="auto" className="whitespace-pre-line">{a.review_note}</span></span>
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {(a.status === 'draft' || a.status === 'rejected') && (
                          <Button size="sm" icon={PaperAirplaneIcon} loading={action.isLoading && action.variables?.app.id === a.id && action.variables?.kind === 'submit'} onClick={() => action.mutate({ app: a, kind: 'submit' })}>{t('submit')}</Button>
                        )}
                        {a.status !== 'suspended' && <Button size="sm" variant="secondary" icon={PencilSquareIcon} onClick={() => setEditing(a)}>{t('edit')}</Button>}
                        <Dropdown align="end" label={t('more')} triggerClassName="h-9 w-9 justify-center rounded-xl text-muted hover:bg-surface-3 hover:text-ink" trigger={<EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />}
                          items={[
                            { label: t('rotate'), icon: ArrowPathIcon, onClick: () => setConfirm({ kind: 'rotate', app: a }) },
                            ...(a.status === 'draft' || a.status === 'rejected' ? [{ label: t('delete'), icon: TrashIcon, danger: true, onClick: () => setConfirm({ kind: 'delete', app: a }) }] : []),
                          ]} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card padding="none">
              <SectionHeader title={t('revenue')} subtitle={t('revenue_sub')} icon={BanknotesIcon} tone="success" />
              <DataTable<Rev> rows={revenue} rowKey={r => r.id} minWidth={560} caption={t('revenue')}
                empty={<p className="px-5 py-8 text-center text-sm text-muted">{t('revenue_empty')}</p>}
                columns={[
                  { key: 'date', header: t('col_date'), cell: r => <span className="text-muted">{fmtDate(r.created_at)}</span> },
                  { key: 'app', header: t('col_app'), cell: r => <span className="font-medium text-ink">{appName.get(r.app_id) || '—'}</span> },
                  { key: 'gross', header: t('col_gross'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular">{money(r.gross_amount, r.currency)}</span> },
                  { key: 'share', header: t('col_share'), align: 'end', cell: r => <span className="tabular font-semibold text-ink">{money(r.partner_share, r.currency)}</span> },
                  { key: 'st', header: t('col_rstatus'), cell: r => <Badge tone={RS_TONE[r.status]} size="sm" dot>{t(`rs_${r.status}`)}</Badge> },
                ]} />
              {(data.revenue_count || 0) > revenue.length && <p className="border-t border-line-soft px-5 py-3 text-xs text-muted">{t('list_newest', { shown: fmtNumber(revenue.length), total: fmtNumber(data.revenue_count || 0) })}</p>}
            </Card>
          </>
        )}
      </div>

      {editing && <EditorModal app={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSecret={setSecret} />}
      <SecretModal secret={secret} onClose={() => setSecret(null)} />
      <ConfirmDialog open={!!confirm} onClose={() => setConfirm(null)} destructive={confirm?.kind === 'delete'} loading={action.isLoading}
        title={confirm?.kind === 'delete' ? t('delete_confirm_title') : t('rotate_confirm_title')}
        description={confirm?.kind === 'delete' ? t('delete_confirm_desc') : t('rotate_confirm_desc')}
        confirmLabel={confirm?.kind === 'delete' ? t('delete') : t('rotate')}
        onConfirm={() => { if (confirm) action.mutate({ app: confirm.app, kind: confirm.kind }) }} />
    </DashboardLayout>
  )
}

function EditorModal({ app, onClose, onSecret }: { app: PApp | null; onClose: () => void; onSecret: (s: string) => void }) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const [draft, setDraft] = useState<Draft>(() => (app ? { ...EMPTY_DRAFT, ...app.manifest } : { ...EMPTY_DRAFT }))
  const [errors, setErrors] = useState<ManifestError[]>([])
  const [valid, setValid] = useState(true)
  const save = useMutation(() => (app
    ? axios.put(`/api/platform-growth/marketplace/partner/apps/${app.id}`, { manifest: cleanDraft(draft) })
    : axios.post('/api/platform-growth/marketplace/partner/apps', { manifest: cleanDraft(draft) })).then(r => r.data as { app: PApp; webhook_secret?: string }), {
    onSuccess: r => {
      toast.success(app && (app.status === 'approved' || app.status === 'in_review') ? t('saved_review') : t('saved'))
      qc.invalidateQueries('mkt-partner')
      if (r.webhook_secret) onSecret(r.webhook_secret)
      onClose()
    },
    onError: (e: unknown) => {
      const body = errBody(e) as { code?: string; errors?: ManifestError[] } | undefined
      if (body?.code === 'invalid_manifest' && body.errors) setErrors(body.errors)
      else toast.error(pgError(e))
    },
  })
  return (
    <Modal open onClose={onClose} size="xl" sheetOnMobile icon={PuzzlePieceIcon}
      title={app ? t('editor_edit', { name: app.name }) : t('editor_new')} description={t('editor_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} disabled={!valid} onClick={() => { setErrors([]); save.mutate() }}>{t('save')}</Button></>}>
      <div className="flex flex-col gap-4">
        <ManifestErrors errors={errors} />
        <ManifestEditor value={draft} onChange={setDraft} onValid={setValid} />
      </div>
    </Modal>
  )
}

function SecretModal({ secret, onClose }: { secret: string | null; onClose: () => void }) {
  const { t } = useT(messages)
  return (
    <Modal open={!!secret} onClose={onClose} icon={KeyIcon} title={t('secret_title')} description={t('secret_desc')}
      footer={<Button onClick={onClose}>{t('done')}</Button>}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 rounded-card border border-line bg-surface-2 p-3">
          <code dir="ltr" className="min-w-0 flex-1 break-all font-mono text-sm text-ink">{secret}</code>
          <Button size="sm" variant="secondary" icon={ClipboardDocumentIcon} onClick={() => secret && copyText(secret, t('copied'))}>{t('copy')}</Button>
        </div>
        <p className="text-xs leading-relaxed text-muted">{t('secret_how')}</p>
      </div>
    </Modal>
  )
}
