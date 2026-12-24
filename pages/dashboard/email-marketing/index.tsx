import { useState } from 'react'
import { useRouter } from 'next/router'
import { useInfiniteQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  CursorArrowRaysIcon, DocumentDuplicateIcon, EllipsisVerticalIcon, EnvelopeIcon, EnvelopeOpenIcon, ExclamationTriangleIcon,
  NoSymbolIcon, PaperAirplaneIcon, PlusIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, ConfirmDialog, DataTable, Dropdown, EmptyState, PageHeader, StatCard, Tabs } from '@/components/ui'
import { SectionHeader } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/email-marketing'
import { EmailLoadState, errText, pct, STATUS_TONE, type CampaignListItem, type CampaignsResponse } from '@/components/email-marketing/shared'
import { AudiencesPanel } from '@/components/email-marketing/AudiencesPanel'
import { SettingsPanel } from '@/components/email-marketing/SettingsPanel'
import { SuppressionPanel } from '@/components/email-marketing/SuppressionPanel'

type Key = keyof typeof messages.en
type Tab = 'campaigns' | 'audiences' | 'suppression' | 'settings'
const TABS: Tab[] = ['campaigns', 'audiences', 'suppression', 'settings']

export default function EmailMarketingPage() {
  const { t, fmtNumber, fmtDateTime, fmtRelative } = useT(messages)
  const has = (k: string) => k in messages.en
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('email_marketing', 'edit')
  const tab: Tab = TABS.includes(router.query.tab as Tab) ? router.query.tab as Tab : 'campaigns'
  const setTab = (id: string) => { void router.replace({ pathname: router.pathname, query: id === 'campaigns' ? {} : { tab: id } }, undefined, { shallow: true }) }
  const q = useInfiniteQuery<CampaignsResponse>(['email-mkt-campaigns', 'list'],
    ({ pageParam = 1 }) => axios.get('/api/email-marketing/campaigns', { params: { page: pageParam } }).then(r => r.data),
    { getNextPageParam: l => (l.has_more ? l.page + 1 : undefined) })
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<CampaignListItem | null>(null)

  const create = async () => {
    setCreating(true)
    try {
      const r = await axios.post('/api/email-marketing/campaigns', {})
      await router.push(`/dashboard/email-marketing/${r.data.campaign.id}`)
    } catch (e) { toast.error(errText<Key>(e, t, has)); setCreating(false) }
  }
  const duplicate = async (c: CampaignListItem) => {
    try {
      const r = await axios.post(`/api/email-marketing/campaigns/${c.id}`, { action: 'duplicate' })
      toast.success(t('duplicated'))
      await router.push(`/dashboard/email-marketing/${r.data.campaign.id}`)
    } catch (e) { toast.error(errText<Key>(e, t, has)) }
  }
  const remove = async () => {
    if (!deleting) return
    try { await axios.delete(`/api/email-marketing/campaigns/${deleting.id}`); toast.success(t('deleted')); void qc.invalidateQueries('email-mkt-campaigns') }
    catch (e) { toast.error(errText<Key>(e, t, has)) }
    setDeleting(null)
  }

  const d = q.data?.pages[0]
  // A campaign that moved to the next page meanwhile is listed once.
  const rows = q.data ? Array.from(new Map(q.data.pages.flatMap(p => p.campaigns).map(c => [c.id, c])).values()) : undefined
  const { sent: sentTotal, opened: openTotal, clicked: clickTotal } = d?.totals || { sent: 0, opened: 0, clicked: 0 }
  const limit = d?.usage.limit ?? 0
  const used = d?.usage.sent_this_month ?? 0

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={canEdit && !q.error ? <Button icon={PlusIcon} loading={creating} onClick={create}>{t('new_campaign')}</Button> : undefined} />

        {q.error && !q.data ? <EmailLoadState error={q.error} onRetry={() => q.refetch()} notMigrated={t('err_not_migrated')} /> : (
          <>
            {!canEdit && (
              <div className="rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-body">{t('view_only')}</div>
            )}
            {d && !d.ready && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3">
                <div className="flex min-w-0 items-start gap-2.5 text-warning">
                  <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0"><p className="text-sm font-semibold">{t('setup_title')}</p><p className="text-[13px] opacity-90">{t('setup_desc')}</p></div>
                </div>
                {tab !== 'settings' && <Button size="sm" variant="secondary" onClick={() => setTab('settings')}>{t('setup_action')}</Button>}
              </div>
            )}

            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard loading={q.isLoading} icon={PaperAirplaneIcon} label={t('stat_month')} value={fmtNumber(used)}
                sub={limit < 0 ? t('stat_month_unlimited') : t('stat_month_of', { max: fmtNumber(limit) })}
                subTone={limit > 0 && used >= limit ? 'warning' : 'muted'}
                {...(limit > 0 ? { progress: Math.min(100, pct(used, limit)), progressMax: 100 } : {})} />
              <StatCard loading={q.isLoading} icon={EnvelopeOpenIcon} label={t('stat_open')} value={<bdi dir="ltr">{pct(openTotal, sentTotal)}%</bdi>} sub={t('stat_rate_sub')} />
              <StatCard loading={q.isLoading} icon={CursorArrowRaysIcon} label={t('stat_click')} value={<bdi dir="ltr">{pct(clickTotal, sentTotal)}%</bdi>} sub={t('stat_rate_sub')} subTone="success" />
              <StatCard loading={q.isLoading} icon={NoSymbolIcon} label={t('stat_suppressed')} value={fmtNumber(d?.suppressed || 0)} sub={t('stat_suppressed_sub')} />
            </div>

            <div className="-mx-1 overflow-x-auto px-1">
              <Tabs value={tab} onChange={setTab} aria-label={t('title')} idPrefix="email-mkt"
                tabs={TABS.map(id => ({ id, label: t(`tab_${id}` as Key), ...(id === 'campaigns' && d ? { count: d.total } : {}), ...(id === 'suppression' && d?.suppressed ? { count: d.suppressed } : {}) }))} />
            </div>

            {tab === 'campaigns' && (
              <Card padding="none">
                <SectionHeader title={t('tab_campaigns')} icon={EnvelopeIcon} />
                <DataTable<CampaignListItem> rows={rows} loading={q.isLoading} rowKey={r => r.id} minWidth={720} caption={t('tab_campaigns')}
                  onRowClick={r => router.push(`/dashboard/email-marketing/${r.id}`)}
                  empty={<EmptyState icon={EnvelopeIcon} title={t('empty_title')} description={t('empty_desc')}
                    action={canEdit ? <Button icon={PlusIcon} loading={creating} onClick={create}>{t('new_campaign')}</Button> : undefined} />}
                  columns={[
                    { key: 'n', header: t('col_campaign'), cell: r => (
                      <div className="min-w-0 max-w-[340px]">
                        <p className="truncate font-medium text-ink" dir="auto">{r.name}</p>
                        <p className="truncate text-xs text-muted" dir="auto">{r.subject || t('no_subject')}</p>
                      </div>
                    ) },
                    { key: 's', header: t('col_status'), cell: r => (
                      <div className="flex flex-col items-start gap-1">
                        <Badge tone={STATUS_TONE[r.status]} dot pulse={r.status === 'sending'}>{t(`st_${r.status}` as Key)}</Badge>
                        {r.status === 'scheduled' && r.scheduled_at && <span className="text-[11.5px] text-muted">{fmtDateTime(r.scheduled_at)}</span>}
                      </div>
                    ) },
                    { key: 'r', header: t('col_recipients'), align: 'end', hideBelow: 'sm', cell: r => <span className="tabular text-[13px] text-body">{r.stats.total ? fmtNumber(r.stats.total) : '—'}</span> },
                    { key: 'o', header: t('col_opens'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular text-[13px] text-body">{r.stats.sent ? <bdi dir="ltr">{pct(r.stats.opened, r.stats.sent)}%</bdi> : '—'}</span> },
                    { key: 'c', header: t('col_clicks'), align: 'end', hideBelow: 'md', cell: r => <span className="tabular text-[13px] text-body">{r.stats.sent ? <bdi dir="ltr">{pct(r.stats.clicked, r.stats.sent)}%</bdi> : '—'}</span> },
                    { key: 'd', header: t('col_date'), hideBelow: 'lg', cell: r => <span className="whitespace-nowrap text-[13px] text-muted">{fmtRelative(r.completed_at || r.started_at || r.updated_at)}</span> },
                    { key: 'a', header: <span className="sr-only">{t('actions')}</span>, align: 'end', cell: r => (
                      <div onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                        <Dropdown label={t('actions')} align="end" trigger={<Button size="icon-sm" variant="ghost" icon={EllipsisVerticalIcon} aria-label={`${t('actions')}: ${r.name}`} />}
                          items={[
                            { label: t('open'), icon: EnvelopeIcon, onClick: () => router.push(`/dashboard/email-marketing/${r.id}`) },
                            ...(canEdit ? [
                              { label: t('duplicate'), icon: DocumentDuplicateIcon, onClick: () => duplicate(r) },
                              ...(r.status !== 'sending' ? [{ label: t('delete'), icon: TrashIcon, danger: true, onClick: () => setDeleting(r) }] : []),
                            ] : []),
                          ]} />
                      </div>
                    ) },
                  ]} />
                {q.hasNextPage && <div className="flex justify-center border-t border-line-soft p-3"><Button size="sm" variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{t('load_more')}</Button></div>}
              </Card>
            )}
            {tab === 'audiences' && <AudiencesPanel />}
            {tab === 'suppression' && <SuppressionPanel canEdit={canEdit} />}
            {tab === 'settings' && <SettingsPanel canEdit={canEdit} />}
          </>
        )}
      </div>
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} destructive
        title={t('delete_title')} description={t('delete_desc', { name: deleting?.name || '' })} confirmLabel={t('delete')} />
    </DashboardLayout>
  )
}
