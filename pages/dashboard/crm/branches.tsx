// CRM › Branches & regions (roadmap #98).
import React, { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ChatBubbleLeftRightIcon, ClockIcon, LockClosedIcon, MapPinIcon, PencilSquareIcon, PhoneIcon, PlusIcon, TrashIcon, UsersIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { AvatarGroup, Badge, Button, Card, ConfirmDialog, EmptyState, PageHeader, Select, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { usePeople } from '@/components/crm/shared'
import { BranchForm, type Branch } from '@/components/insights/branches/BranchForm'
import { insErrorText, useAreaAccess, useInsT } from '@/components/insights/shared'
import { useMoney } from '@/components/crm/format'
import { errorBody } from '@/components/campaigns/shared'
import { useT } from '@/lib/i18n-local'
import { isOpenAt } from '@/lib/crm-branches/core'
import dict from '@/locales/dashboard/insights/branches'

type Total = { currency: string; value: number }
type Stats = { contacts: number; open_deals: number; open_value: number; won_value: number; orders: number; revenue: number; upcoming: number; no_shows: number; past_appointments: number; open_totals?: Total[]; revenue_totals?: Total[] }
const EMPTY: Stats = { contacts: 0, open_deals: 0, open_value: 0, won_value: 0, orders: 0, revenue: 0, upcoming: 0, no_shows: 0, past_appointments: 0 }

function StatsGrid({ s }: { s: Stats }) {
  const { t, fmtNumber } = useT(dict)
  const { moneyCompact } = useMoney()
  const amounts = (list?: Total[]) => (list?.length ? list.map(x => <bdi key={x.currency} className="me-2 inline-block">{moneyCompact(x.value, x.currency)}</bdi>) : fmtNumber(0))
  const rate = s.past_appointments ? Math.round((s.no_shows / s.past_appointments) * 100) : null
  const cells: Array<[string, React.ReactNode, React.ReactNode?]> = [
    [t('kpi_revenue'), amounts(s.revenue_totals), t('kpi_orders', { n: fmtNumber(s.orders) })],
    [t('kpi_open_deals'), amounts(s.open_totals), fmtNumber(s.open_deals)],
    [t('kpi_contacts'), fmtNumber(s.contacts)],
    [t('kpi_upcoming'), fmtNumber(s.upcoming), rate === null ? undefined : `${t('kpi_no_show')} ${fmtNumber(rate)}%`],
  ]
  return (
    <dl className="grid grid-cols-2 gap-2">
      {cells.map(([k, v, sub]) => (
        <div key={k} className="rounded-xl bg-surface-2 px-3 py-2.5">
          <dt className="truncate text-2xs text-muted">{k}</dt>
          <dd className="mt-0.5 text-base font-semibold tabular text-ink">{v}</dd>
          {sub !== undefined && <dd className="truncate text-2xs tabular text-muted">{sub}</dd>}
        </div>
      ))}
    </dl>
  )
}

export default function BranchesPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: ti } = useInsT()
  const qc = useQueryClient()
  const access = useAreaAccess('b2b')
  const { people } = usePeople()
  const [days, setDays] = useState('30')
  const [editing, setEditing] = useState<Branch | null>(null)
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<Branch | null>(null)
  const q = useQuery<{ branches: Branch[]; scope: string[] | null; managed: string[] | null; max: number; is_admin: boolean }>('crm-branches', () => axios.get('/api/crm/branches').then(r => r.data), { retry: false })
  const report = useQuery<{ branches: Record<string, Stats> }>(['crm-branches-report', days], () => axios.get(`/api/crm/branches/report?days=${days}`).then(r => r.data), { retry: false, enabled: !!q.data })
  const inst = useQuery<{ instances: Array<{ id: string; display_name?: string; name?: string; phone_number?: string }> }>('instances', () => axios.get('/api/whatsapp/instances').then(r => r.data), { retry: false })
  const del = useMutation((id: string) => axios.delete(`/api/crm/branches/${id}`), {
    onSuccess: () => { toast.success(t('deleted')); setDeleting(null); qc.invalidateQueries('crm-branches'); qc.invalidateQueries('crm-branches-report') },
    onError: (e: unknown) => { toast.error(insErrorText(e, ti)) },
  })
  const branches = q.data?.branches || []
  const isAdmin = !!q.data?.is_admin
  const planLocked = (errorBody(q.error) as { code?: string } | undefined)?.code === 'plan_feature'
  const atLimit = !!q.data && q.data.max >= 0 && branches.length >= q.data.max
  const now = new Date()
  const refresh = () => { qc.invalidateQueries('crm-branches'); qc.invalidateQueries('crm-branches-report') }
  const instName = (id: string | null) => { const i = inst.data?.instances.find(x => x.id === id); return i ? i.display_name || i.name || (i.phone_number ? `+${i.phone_number}` : '') : '' }
  const noBranch = report.data?.branches?.none

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('desc')}
          actions={!planLocked && q.data ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-40"><Select size="sm" aria-label={t('period')} value={days} onChange={e => setDays(e.target.value)} options={[{ value: '7', label: t('days_7') }, { value: '30', label: t('days_30') }, { value: '90', label: t('days_90') }]} /></div>
              {isAdmin && access.canEdit && branches.length > 0 && <Button icon={PlusIcon} disabled={atLimit} onClick={() => setCreating(true)}>{t('new_branch')}</Button>}
            </div>
          ) : undefined} />
        {q.data?.scope && <Notice tone="info" icon={MapPinIcon}>{t('scope_notice')}</Notice>}
        {!access.canEdit && <Notice tone="info" icon={LockClosedIcon}>{ti('view_only')}</Notice>}
        {q.isLoading ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">{[0, 1, 2].map(i => <Card key={i}><Skeleton className="h-5 w-1/2" /><Skeleton className="mt-3 h-3 w-2/3" /><Skeleton className="mt-4 h-28 w-full" /></Card>)}</div>
        ) : planLocked ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={ti('locked_title')} description={ti('locked_desc')} action={<Link href="/dashboard/billing"><Button>{ti('upgrade')}</Button></Link>} />
        ) : q.isError ? (
          <Card><LoadError title={t('load_failed')} description={insErrorText(q.error, ti)} onRetry={() => q.refetch()} /></Card>
        ) : branches.length === 0 ? (
          <EmptyState variant="card" icon={MapPinIcon} title={t('empty_title')} description={isAdmin ? t('empty_desc') : t('empty_member_desc')}
            action={isAdmin && access.canEdit ? <Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('new_branch')}</Button> : undefined} />
        ) : (
          <>
            {q.data && q.data.max >= 0 && isAdmin && <p className="text-xs tabular text-muted">{t('usage', { n: fmtNumber(branches.length), max: fmtNumber(q.data.max) })}</p>}
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {branches.map(b => {
                const open = b.is_active && isOpenAt(b.hours || {}, b.timezone || 'UTC', now)
                const hasHours = Object.values(b.hours || {}).some(l => (l || []).length)
                const team = (b.members || []).map(m => people.find(p => p.id === m.member_id)).filter(Boolean) as Array<{ id: string; name: string; avatar_url: string | null }>
                const managers = (b.members || []).filter(m => m.role === 'manager').map(m => people.find(p => p.id === m.member_id)?.name).filter(Boolean)
                const canEditThis = access.canEdit && (isAdmin || q.data?.managed?.includes(b.id))
                const addr = [b.address?.line, b.address?.city, b.address?.country].filter(Boolean).join(', ')
                return (
                  <Card key={b.id} as="article" className="flex flex-col gap-4">
                    <div className="flex items-start gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><MapPinIcon className="h-5 w-5" aria-hidden="true" /></span>
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate font-semibold text-ink" dir="auto">{b.name}</h2>
                        <p className="truncate text-xs text-muted" dir="auto">{[b.code, b.region].filter(Boolean).join(' · ') || ' '}</p>
                        <div className="mt-1.5">{!b.is_active ? <Badge size="sm">{t('inactive')}</Badge> : hasHours ? <Badge size="sm" tone={open ? 'success' : 'neutral'} dot>{open ? t('open_now') : t('closed_now')}</Badge> : <Badge size="sm" icon={ClockIcon}>{t('no_hours')}</Badge>}</div>
                      </div>
                    </div>
                    <ul className="space-y-1.5 text-sm text-body">
                      {addr && <li className="flex items-start gap-2"><MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span dir="auto">{b.address?.map_url ? <a href={b.address.map_url} target="_blank" rel="noreferrer noopener" className="hover:text-link hover:underline">{addr}</a> : addr}</span></li>}
                      {b.phone && <li className="flex items-center gap-2"><PhoneIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span dir="ltr">{b.phone}</span></li>}
                      {b.instance_id && <li className="flex items-center gap-2"><ChatBubbleLeftRightIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span dir="auto">{instName(b.instance_id) || '—'}</span></li>}
                    </ul>
                    {report.isLoading ? <Skeleton className="h-28 w-full" /> : <StatsGrid s={report.data?.branches?.[b.id] || EMPTY} />}
                    <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
                      <UsersIcon className="h-4 w-4 text-muted" aria-hidden="true" />
                      {team.length ? <AvatarGroup size="xs" max={5} people={team.map(p => ({ name: p.name, src: p.avatar_url }))} /> : <span className="text-xs text-muted">{t('no_team')}</span>}
                      {managers.length > 0 && <span className="truncate text-2xs text-muted">{t('manager')}: {managers.join(', ')}</span>}
                      <span className="flex-1" />
                      <Link href={`/dashboard/crm/contacts?branch=${b.id}`} className="text-xs font-medium text-link hover:underline">{t('view_contacts')}</Link>
                      {canEditThis && <Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={t('edit')} onClick={() => setEditing(b)} />}
                      {isAdmin && access.canEdit && <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('delete')} onClick={() => setDeleting(b)} className="hover:text-danger" />}
                    </div>
                  </Card>
                )
              })}
              {isAdmin && noBranch && (
                <Card as="article" variant="muted" className="flex flex-col gap-4">
                  <div><h2 className="font-semibold text-ink">{t('no_branch')}</h2><p className="text-xs text-muted">{t('no_branch_desc')}</p></div>
                  <StatsGrid s={noBranch} />
                  <Link href="/dashboard/crm/contacts?branch=none" className="mt-auto text-xs font-medium text-link hover:underline">{t('view_contacts')}</Link>
                </Card>
              )}
            </div>
          </>
        )}
      </div>
      <BranchForm open={creating || !!editing} onClose={() => { setCreating(false); setEditing(null) }} branch={editing} onSaved={refresh} isAdmin={isAdmin} />
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting) del.mutate(deleting.id) }} title={t('delete_title')} description={t('delete_desc')} confirmLabel={t('delete')} cancelLabel={t('cancel')} destructive loading={del.isLoading} />
    </DashboardLayout>
  )
}
