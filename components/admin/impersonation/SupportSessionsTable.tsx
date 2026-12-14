import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { useQuery } from 'react-query'
import { ArrowRightOnRectangleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { Badge, Card, DataTable, EmptyState, SearchInput } from '@/components/ui'
import type { Column, Tone } from '@/components/ui'
import { useAdminT } from '@/components/admin/i18n'
import { ErrorState, Notice, Pagination } from '@/components/admin/shared'
import messages from '@/locales/admin/impersonation'

interface Row {
  id: string; admin_email: string; account_id: string; account_email: string | null; account_name: string | null
  reason: string; started_at: string; expires_at: string; ended_at: string | null; status: string; extended_count: number
}

const PAGE = 25
const TONE: Record<string, Tone> = { active: 'success', expired: 'neutral', stopped: 'neutral', signed_out: 'neutral', revoked: 'warning' }

/** Admin → Logs → Support sessions: who opened which account, why, start / end. */
export function SupportSessionsTable() {
  const { t, fmtDateTime } = useAdminT(messages)
  const [raw, setRaw] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  useEffect(() => { const id = setTimeout(() => { setQ(raw); setPage(1) }, 400); return () => clearTimeout(id) }, [raw])
  const { data, isLoading, isError, refetch } = useQuery<{ sessions: Row[]; total: number; not_migrated?: boolean }>(
    ['admin-imp-sessions', q, page],
    () => axios.get('/api/admin/impersonate/sessions', { params: { q, page, limit: PAGE } }).then(r => r.data),
    { keepPreviousData: true },
  )
  const status = (s: string) => (['active', 'expired', 'stopped', 'signed_out', 'revoked'].includes(s) ? t(`status_${s}` as 'status_active') : s)
  const duration = (r: Row) => {
    const end = r.ended_at ? new Date(r.ended_at).getTime() : Math.min(Date.now(), new Date(r.expires_at).getTime())
    return t('minutes', { n: Math.max(1, Math.round((end - new Date(r.started_at).getTime()) / 60_000)) })
  }
  const cols: Column<Row>[] = [
    { key: 'started', header: t('colStarted'), cell: r => <span dir="ltr" className="tabular whitespace-nowrap font-mono text-xs text-muted">{fmtDateTime(r.started_at)}</span> },
    { key: 'admin', header: t('colAdmin'), cell: r => <span dir="ltr" className="block max-w-[200px] truncate text-start text-xs text-ink">{r.admin_email}</span> },
    {
      key: 'account', header: t('colAccount'),
      cell: r => <div className="min-w-0"><p className="max-w-[200px] truncate text-sm text-ink">{r.account_name || '—'}</p><p dir="ltr" className="max-w-[200px] truncate text-start text-xs text-muted">{r.account_email || r.account_id}</p></div>,
    },
    { key: 'reason', header: t('colReason'), cell: r => <span className="line-clamp-2 max-w-[260px] text-xs text-body" dir="auto">{r.reason}</span> },
    { key: 'ended', header: t('colEnded'), hideBelow: 'md', cell: r => <span dir="ltr" className="tabular whitespace-nowrap font-mono text-xs text-muted">{r.ended_at ? fmtDateTime(r.ended_at) : '—'}</span> },
    {
      key: 'dur', header: t('colDuration'), hideBelow: 'lg',
      cell: r => <span className="whitespace-nowrap text-xs text-muted">{duration(r)}{r.extended_count > 0 && <> · {t('extended', { n: r.extended_count })}</>}</span>,
    },
    { key: 'status', header: t('colStatus'), align: 'end', cell: r => <Badge size="sm" tone={TONE[r.status] || 'neutral'} dot={r.status === 'active'}>{status(r.status)}</Badge> },
  ]
  return (
    <Card padding="none">
      <div className="flex flex-col gap-2 border-b border-line-soft p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">{t('logsTitle')}</p>
          <p className="text-xs text-muted">{t('logsDesc')}</p>
        </div>
        <SearchInput size="sm" value={raw} onChange={setRaw} placeholder={t('searchSessions')} wrapperClassName="sm:w-72" />
      </div>
      {data?.not_migrated && <div className="p-4"><Notice tone="warning" icon={ExclamationTriangleIcon}>{t('notMigrated')}</Notice></div>}
      {isError ? <div className="p-4"><ErrorState onRetry={() => refetch()} /></div> : (
        <DataTable rows={data?.sessions || []} loading={isLoading} skeletonRows={6} rowKey={r => r.id} columns={cols} minWidth={760}
          caption={t('logsTitle')}
          empty={<EmptyState size="sm" icon={ArrowRightOnRectangleIcon} title={t('noSessions')} />} />
      )}
      <Pagination page={page} total={data?.total || 0} pageSize={PAGE} onChange={setPage} />
    </Card>
  )
}
