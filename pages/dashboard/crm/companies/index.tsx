// CRM › Companies (roadmap #96).
import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import { ArrowUpTrayIcon, BuildingOffice2Icon, GlobeAltIcon, LockClosedIcon, PlusIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Button, Card, DataTable, EmptyState, PageHeader, SearchInput, Select, type Column } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { PersonChip, usePeople } from '@/components/crm/shared'
import { CompanyForm, type CompanyRow } from '@/components/insights/companies/CompanyForm'
import { ImportCsvModal } from '@/components/insights/ImportCsvModal'
import { insErrorText, useAreaAccess, useInsT } from '@/components/insights/shared'
import { errorBody } from '@/components/campaigns/shared'
import { useT } from '@/lib/i18n-local'
import { COMPANY_SIZES, importRowToCompany } from '@/lib/crm-companies/core'
import dict from '@/locales/dashboard/insights/companies'

export default function CompaniesPage() {
  const { t, fmtNumber, fmtRelative } = useT(dict)
  const { t: ti } = useInsT()
  const router = useRouter()
  const qc = useQueryClient()
  const access = useAreaAccess('b2b')
  const { people, me } = usePeople()
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [industry, setIndustry] = useState('')
  const [size, setSize] = useState('')
  const [page, setPage] = useState(1)
  const [formOpen, setFormOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  useEffect(() => { const x = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(x) }, [search])
  useEffect(() => { setPage(1) }, [debounced, industry, size])
  const params = useMemo(() => new URLSearchParams({ page: String(page), limit: '50', ...(debounced ? { search: debounced } : {}), ...(industry ? { industry } : {}), ...(size ? { size } : {}) }).toString(), [page, debounced, industry, size])
  const q = useQuery<{ companies: CompanyRow[]; total: number; industries: string[]; max: number }>(['companies', params], () => axios.get(`/api/crm/companies?${params}`).then(r => r.data), { keepPreviousData: true, retry: false })
  const rows = q.data?.companies || []
  const total = q.data?.total || 0
  const pages = Math.max(1, Math.ceil(total / 50))
  const filtered = !!(debounced || industry || size)
  const planLocked = (errorBody(q.error) as { code?: string } | undefined)?.code === 'plan_feature'
  const person = (id: string | null) => people.find(p => p.id === id) || null

  const columns: Column<CompanyRow>[] = [
    { key: 'name', header: t('col_company'), cell: r => (
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><BuildingOffice2Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
        <div className="min-w-0">
          <Link href={`/dashboard/crm/companies/${r.id}`} className="block truncate font-medium text-ink hover:text-link" dir="auto">{r.name}</Link>
          {r.domain && <span className="flex items-center gap-1 text-xs text-muted" dir="ltr"><GlobeAltIcon className="h-3.5 w-3.5" aria-hidden="true" />{r.domain}</span>}
        </div>
      </div>
    ) },
    { key: 'industry', header: t('col_industry'), hideBelow: 'md', cell: r => <span className="text-sm text-body" dir="auto">{r.industry || '—'}</span> },
    { key: 'size', header: t('col_size'), hideBelow: 'lg', cell: r => <span className="text-sm tabular text-body">{r.size ? t('employees', { v: r.size }) : '—'}</span> },
    { key: 'contacts', header: t('col_contacts'), align: 'end', cell: r => <span className="tabular text-sm">{fmtNumber(r.contacts_count || 0)}</span> },
    { key: 'deals', header: t('col_deals'), align: 'end', hideBelow: 'sm', cell: r => <span className="tabular text-sm">{fmtNumber(r.deals_count || 0)}</span> },
    { key: 'owner', header: t('col_owner'), hideBelow: 'lg', cell: r => <PersonChip person={person(r.owner_id)} former={!!r.owner_id && people.length > 0} me={me} /> },
    { key: 'updated', header: t('col_updated'), hideBelow: 'lg', align: 'end', cell: r => <span className="text-xs text-muted">{fmtRelative(r.updated_at)}</span> },
  ]

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('desc')}
          actions={access.canEdit && !planLocked ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={ArrowUpTrayIcon} onClick={() => setImportOpen(true)}>{t('import')}</Button>
              <Button icon={PlusIcon} onClick={() => setFormOpen(true)}>{t('new_company')}</Button>
            </div>
          ) : undefined} />
        {!access.canEdit && <Notice tone="info" icon={LockClosedIcon}>{ti('view_only')}</Notice>}
        {planLocked ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={ti('locked_title')} description={ti('locked_desc')} action={<Link href="/dashboard/billing"><Button>{ti('upgrade')}</Button></Link>} />
        ) : q.isError ? (
          <Card><LoadError title={t('load_failed')} description={insErrorText(q.error, ti)} onRetry={() => q.refetch()} /></Card>
        ) : !q.isLoading && !filtered && total === 0 ? (
          <EmptyState variant="card" icon={BuildingOffice2Icon} title={t('empty_title')} description={t('empty_desc')}
            action={access.canEdit ? <div className="flex flex-wrap justify-center gap-2"><Button icon={PlusIcon} onClick={() => setFormOpen(true)}>{t('new_company')}</Button><Button variant="secondary" icon={ArrowUpTrayIcon} onClick={() => setImportOpen(true)}>{t('import')}</Button></div> : undefined} />
        ) : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="sm:w-80"><SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} aria-label={t('search_ph')} /></div>
              <div className="grid grid-cols-2 gap-3 sm:flex">
                <div className="sm:w-48"><Select size="sm" aria-label={t('filter_industry')} value={industry} onChange={e => setIndustry(e.target.value)} options={[{ value: '', label: t('all_industries') }, ...(q.data?.industries || []).map(i => ({ value: i, label: i }))]} /></div>
                <div className="sm:w-40"><Select size="sm" aria-label={t('filter_size')} value={size} onChange={e => setSize(e.target.value)} options={[{ value: '', label: t('all_sizes') }, ...COMPANY_SIZES.map(s => ({ value: s, label: s }))]} /></div>
              </div>
              <span className="flex-1" />
              <span className="text-xs tabular text-muted">{q.data && q.data.max > 0 && !filtered ? t('usage', { n: fmtNumber(total), max: fmtNumber(q.data.max) }) : t('count', { n: fmtNumber(total) })}</span>
            </div>
            <Card padding="none">
              <DataTable columns={columns} rows={q.isLoading ? undefined : rows} loading={q.isLoading} rowKey={r => r.id} minWidth={0} skeletonRows={6}
                onRowClick={r => router.push(`/dashboard/crm/companies/${r.id}`)}
                empty={<EmptyState icon={BuildingOffice2Icon} title={t('no_results')} size="sm" />} />
              {pages > 1 && (
                <div className="flex items-center justify-between gap-3 border-t border-line-soft px-4 py-3">
                  <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{ti('prev')}</Button>
                  <span className="text-xs tabular text-muted">{ti('page_of', { page: fmtNumber(page), pages: fmtNumber(pages) })}</span>
                  <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>{ti('next')}</Button>
                </div>
              )}
            </Card>
          </>
        )}
      </div>
      <CompanyForm open={formOpen} onClose={() => setFormOpen(false)} company={null} industries={q.data?.industries} onSaved={c => { qc.invalidateQueries('companies'); router.push(`/dashboard/crm/companies/${c.id}`) }} />
      <ImportCsvModal open={importOpen} onClose={() => setImportOpen(false)} endpoint="/api/crm/companies/import" toRow={importRowToCompany} onDone={() => qc.invalidateQueries('companies')}
        labels={{ title: t('import_title'), desc: t('import_desc'), pick: t('import_pick'), rows: n => t('import_rows', { n: fmtNumber(n) }), run: t('import_run'), cancel: t('cancel'),
          done: r => t('import_done', { created: fmtNumber(r.created), updated: fmtNumber(r.updated), skipped: fmtNumber(r.skipped) }) }} />
    </DashboardLayout>
  )
}
