// CRM › Custom object records (roadmap #97): list, form and detail generated from the schema.
import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowUpTrayIcon, BriefcaseIcon, BuildingOffice2Icon, PencilSquareIcon, PlusIcon, TrashIcon, UserIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Button, Card, ConfirmDialog, DataTable, EmptyState, PageHeader, SearchInput, type Column } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { SchemaEditor, type ObjectType } from '@/components/insights/objects/SchemaEditor'
import { RecordForm, type ObjectRecord } from '@/components/insights/objects/RecordForm'
import { iconFor } from '@/components/insights/objects/icons'
import { ImportCsvModal } from '@/components/insights/ImportCsvModal'
import { contactLabel, insErrorText, useAreaAccess, useInsT, useMoney } from '@/components/insights/shared'
import { useT } from '@/lib/i18n-local'
import type { ObjectField } from '@/lib/crm-objects/core'
import dict from '@/locales/dashboard/insights/objects'

function Value({ f, v }: { f: ObjectField; v: string | undefined }) {
  const { fmtDate, fmtNumber } = useT(dict)
  const money = useMoney(f.currency)
  if (!v) return <span className="text-muted">—</span>
  if (f.type === 'currency') return <span className="tabular">{money(Number(v))}</span>
  if (f.type === 'number') return <span className="tabular">{fmtNumber(Number(v))}</span>
  if (f.type === 'date') return <span className="tabular">{fmtDate(v)}</span>
  if (f.type === 'file') return <a href={v} target="_blank" rel="noreferrer noopener" className="text-link hover:underline" onClick={e => e.stopPropagation()}>↗</a>
  return <span dir="auto">{v}</span>
}

export default function ObjectRecordsPage() {
  const { t, fmtNumber, fmtRelative } = useT(dict)
  const { t: ti } = useInsT()
  const router = useRouter()
  const qc = useQueryClient()
  const key = String(router.query.key || '')
  const access = useAreaAccess('b2b')
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<ObjectRecord | null>(null)
  const [creating, setCreating] = useState(false)
  const [schemaOpen, setSchemaOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [delType, setDelType] = useState(false)
  const [delRecord, setDelRecord] = useState<ObjectRecord | null>(null)
  useEffect(() => { const x = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(x) }, [search])
  useEffect(() => { setPage(1) }, [debounced])
  const params = useMemo(() => new URLSearchParams({ page: String(page), limit: '50', ...(debounced ? { search: debounced } : {}) }).toString(), [page, debounced])
  const q = useQuery<{ type: ObjectType; records: ObjectRecord[]; total: number }>(['crm-object-records', key, params],
    () => axios.get(`/api/crm/objects/${key}/records?${params}`).then(r => r.data), { enabled: !!key, retry: false, keepPreviousData: true })
  const type = q.data?.type
  const rows = q.data?.records || []
  const pages = Math.max(1, Math.ceil((q.data?.total || 0) / 50))
  const refresh = () => { qc.invalidateQueries(['crm-object-records', key]); qc.invalidateQueries('crm-objects') }

  // ?record=<id> deep link (company 360) opens the record.
  useEffect(() => {
    const id = router.query.record
    if (typeof id !== 'string' || !id || !key) return
    axios.get(`/api/crm/objects/${key}/records/${id}`).then(r => setEditing(r.data.record)).catch(() => {})
  }, [router.query.record, key])

  const delTypeM = useMutation(() => axios.delete(`/api/crm/objects/${key}`), { onSuccess: () => { toast.success(t('deleted')); qc.invalidateQueries('crm-objects'); router.push('/dashboard/crm/objects') }, onError: (e: unknown) => { toast.error(insErrorText(e, ti)) } })
  const delRecM = useMutation((id: string) => axios.delete(`/api/crm/objects/${key}/records/${id}`), { onSuccess: () => { toast.success(t('deleted')); setDelRecord(null); refresh() }, onError: (e: unknown) => { toast.error(insErrorText(e, ti)) } })

  const Icon = iconFor(type?.icon)
  const shown = (type?.fields || []).filter(f => f.key !== type?.primary_field).slice(0, 4)
  const primary = type?.fields.find(f => f.key === type.primary_field)
  const columns: Column<ObjectRecord>[] = type ? [
    { key: 'title', header: primary?.label || type.label, cell: r => (
      <div className="min-w-0">
        <span className="block truncate font-medium text-ink" dir="auto">{r.title || '—'}</span>
        {shown[0] && r.values?.[shown[0].key] && <span className="block truncate text-xs text-muted sm:hidden">{shown[0].label}: <Value f={shown[0]} v={r.values[shown[0].key]} /></span>}
      </div>
    ) },
    ...shown.map((f, i) => ({ key: f.key, header: f.label, hideBelow: (i === 0 ? 'sm' : i === 1 ? 'md' : 'lg') as 'sm' | 'md' | 'lg', align: (f.type === 'number' || f.type === 'currency' ? 'end' : 'start') as 'end' | 'start', cell: (r: ObjectRecord) => <Value f={f} v={r.values?.[f.key]} /> })),
    ...(type.relations.contact || type.relations.company || type.relations.deal ? [{
      key: 'links', header: t('col_links'), hideBelow: 'md' as const, cell: (r: ObjectRecord) => (
        <div className="flex flex-col gap-0.5 text-xs">
          {r.contact && <Link href={`/dashboard/crm/contacts/${r.contact.id}`} onClick={e => e.stopPropagation()} className="inline-flex items-center gap-1 text-link hover:underline" dir="auto"><UserIcon className="h-3.5 w-3.5" aria-hidden="true" />{contactLabel(r.contact)}</Link>}
          {r.company && <Link href={`/dashboard/crm/companies/${r.company.id}`} onClick={e => e.stopPropagation()} className="inline-flex items-center gap-1 text-link hover:underline" dir="auto"><BuildingOffice2Icon className="h-3.5 w-3.5" aria-hidden="true" />{r.company.name}</Link>}
          {r.deal && <span className="inline-flex items-center gap-1 text-body" dir="auto"><BriefcaseIcon className="h-3.5 w-3.5" aria-hidden="true" />{r.deal.title}</span>}
          {!r.contact && !r.company && !r.deal && <span className="text-muted">—</span>}
        </div>
      ),
    }] : []),
    { key: 'updated', header: t('col_updated'), hideBelow: 'lg', align: 'end', cell: r => <span className="text-xs text-muted">{fmtRelative(r.updated_at)}</span> },
    ...(access.canEdit ? [{ key: 'del', header: <span className="sr-only">{t('delete')}</span>, align: 'end' as const, className: 'w-10',
      cell: (r: ObjectRecord) => <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('delete')} onClick={e => { e.stopPropagation(); setDelRecord(r) }} className="hover:text-danger" /> }] : []),
  ] : []

  const notFound = (q.error as { response?: { status?: number } })?.response?.status === 404
  return (
    <DashboardLayout title={type?.label_plural}>
      <div className="space-y-6">
        {q.isError && !type ? (
          <Card><LoadError title={notFound ? t('not_found') : t('load_failed')} description={insErrorText(q.error, ti)} onRetry={() => q.refetch()} /></Card>
        ) : (
          <>
            <PageHeader back={{ href: '/dashboard/crm/objects', label: t('back') }}
              title={type ? <span className="inline-flex items-center gap-2.5" dir="auto"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-chip text-brand-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>{type.label_plural}</span> : '…'}
              description={type?.description || undefined}
              actions={type && access.canEdit ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="ghost" icon={PencilSquareIcon} onClick={() => setSchemaOpen(true)}>{t('edit_schema')}</Button>
                  <Button variant="secondary" icon={ArrowUpTrayIcon} onClick={() => setImportOpen(true)}>{t('import')}</Button>
                  <Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('new_record', { name: type.label })}</Button>
                  <Button variant="ghost" icon={TrashIcon} aria-label={t('delete')} onClick={() => setDelType(true)} className="hover:text-danger" />
                </div>
              ) : undefined} />
            {type && !q.isLoading && !debounced && (q.data?.total || 0) === 0 ? (
              <EmptyState variant="card" icon={Icon} title={t('records_empty_title', { name: type.label_plural })} description={t('records_empty_desc')}
                action={access.canEdit ? <div className="flex flex-wrap justify-center gap-2"><Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('new_record', { name: type.label })}</Button><Button variant="secondary" icon={ArrowUpTrayIcon} onClick={() => setImportOpen(true)}>{t('import')}</Button></div> : undefined} />
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <div className="w-full sm:w-80"><SearchInput value={search} onChange={setSearch} placeholder={t('search_ph', { name: type?.label_plural || '' })} aria-label={t('search_ph', { name: type?.label_plural || '' })} /></div>
                  <span className="flex-1" />
                  <span className="hidden text-xs tabular text-muted sm:block">{t('records_count', { n: fmtNumber(q.data?.total || 0) })}</span>
                </div>
                <Card padding="none">
                  <DataTable columns={columns} rows={q.isLoading ? undefined : rows} loading={q.isLoading || !type} rowKey={r => r.id} minWidth={0} skeletonRows={5}
                    onRowClick={access.canEdit ? r => setEditing(r) : undefined} empty={<EmptyState title={t('no_results')} size="sm" />} />
                  {pages > 1 && (
                    <div className="flex items-center justify-between gap-3 border-t border-line-soft px-4 py-3">
                      <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t('prev')}</Button>
                      <span className="text-xs tabular text-muted">{t('page_of', { page: fmtNumber(page), pages: fmtNumber(pages) })}</span>
                      <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>{t('next')}</Button>
                    </div>
                  )}
                </Card>
              </>
            )}
          </>
        )}
      </div>
      {type && (
        <>
          <RecordForm open={creating || !!editing} onClose={() => { setCreating(false); setEditing(null); if (router.query.record) router.replace(`/dashboard/crm/objects/${key}`, undefined, { shallow: true }) }} type={type} record={editing} onSaved={refresh} />
          <SchemaEditor open={schemaOpen} onClose={() => setSchemaOpen(false)} type={type} onSaved={refresh} />
          <ImportCsvModal open={importOpen} onClose={() => setImportOpen(false)} endpoint={`/api/crm/objects/${key}/import`} onDone={refresh}
            labels={{ title: t('import_title', { name: type.label_plural }), desc: t('import_desc'), pick: t('import_pick'), rows: n => t('import_rows', { n: fmtNumber(n) }), run: t('import_run'), cancel: t('cancel'), error: t('err_generic'),
              done: r => t('import_done', { created: fmtNumber(r.created), updated: fmtNumber(r.updated), skipped: fmtNumber(r.skipped) }) }} />
          <ConfirmDialog open={delType} onClose={() => setDelType(false)} onConfirm={() => delTypeM.mutate()} title={t('delete_object_title')} description={t('delete_object_desc')} confirmLabel={t('delete')} cancelLabel={t('cancel')} destructive loading={delTypeM.isLoading} />
          <ConfirmDialog open={!!delRecord} onClose={() => setDelRecord(null)} onConfirm={() => { if (delRecord) delRecM.mutate(delRecord.id) }} title={t('delete_record_title')} description={delRecord?.title} confirmLabel={t('delete')} cancelLabel={t('cancel')} destructive loading={delRecM.isLoading} />
        </>
      )}
    </DashboardLayout>
  )
}
