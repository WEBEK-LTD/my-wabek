import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import Papa from 'papaparse'
import toast from 'react-hot-toast'
import { useForm } from 'react-hook-form'
import {
  ArrowDownTrayIcon, ArrowUpTrayIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, EllipsisHorizontalIcon, EnvelopeIcon,
  FunnelIcon, NoSymbolIcon, PhoneIcon, PlusIcon, RectangleGroupIcon, TagIcon, TrashIcon, UserGroupIcon, UserIcon,
  XMarkIcon, CheckCircleIcon, ArrowTopRightOnSquareIcon, DocumentTextIcon, TableCellsIcon, MinusCircleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, DataTable, Dropdown, EmptyState, Field, Input, Modal, PageHeader,
  SearchInput, Spinner, Tabs, buttonClasses, cn,
} from '@/components/ui'
import type { Column, DropdownItem } from '@/components/ui'
import { ImportWizard } from '@/components/contacts/ImportWizard'
import { Segment, segmentTags } from '@/components/contacts/segmentRules'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError, downloadBlob, todayStamp } from '@/components/analytics/format'
import { errorBody, useTeamRole } from '@/components/campaigns/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/contacts'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'
import { cleanEmail, isEmail } from '@/lib/contact-input'
import { phoneProblem } from '@/lib/integrations/util'
import common from '@/locales/dashboard/common-a'
import { MAX_BULK_TAGS, MAX_CONTACT_TAGS, splitTags } from '@/lib/tags'

interface Contact {
  id: string; phone: string; name: string | null; email: string | null; tags: string[] | null
  is_blocked: boolean; opted_out: boolean; created_at: string
}
interface ContactsResponse { contacts: Contact[]; total: number; page: number }
interface TagFacets { tags: Array<{ tag: string; count: number }>; distinct: number; scanned: number; truncated: boolean }
type BulkAction = 'delete' | 'block' | 'unblock' | 'add_tag' | 'remove_tag'
type StatusFilter = 'all' | 'active' | 'blocked' | 'opted_out'
type ExportFormat = 'csv' | 'xlsx'
interface BulkResult { action: BulkAction; matched: number; affected: number; remaining: number; tags?: string[] }

const PAGE_SIZE = 100
const CHIP_LIMIT = 12
/** Must match pages/api/contacts/export.ts */
const EXPORT_MAX = 100_000
const XLSX_MAX = 50_000
const BULK_MAX = 50_000

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

interface ListFilter { search: string; tags: string[]; status: StatusFilter }
function filterParams(f: ListFilter): Record<string, string> {
  const p: Record<string, string> = {}
  if (f.search) p.search = f.search
  if (f.tags.length) p.tags = f.tags.join(',')
  if (f.status !== 'all') p.status = f.status
  return p
}
function contactsUrl(f: ListFilter, page: number) {
  return `/api/contacts?${new URLSearchParams({ ...filterParams(f), limit: String(PAGE_SIZE), page: String(page) }).toString()}`
}

/** Error responses of `responseType: 'blob'` requests arrive as a Blob; parse the JSON so apiError can read it. */
async function readBlobError(e: unknown) {
  const res = (e as { response?: { data?: unknown } })?.response
  if (res && typeof Blob !== 'undefined' && res.data instanceof Blob) {
    try { res.data = JSON.parse(await res.data.text()) } catch { res.data = undefined }
  }
}

/** Join CSV parts (each with its own header row) into one file with the union of columns. */
function mergeCsvParts(parts: string[]): string {
  if (parts.length === 1) return parts[0]
  const fields: string[] = []
  const rows: Record<string, string>[] = []
  for (const part of parts) {
    const res = Papa.parse<Record<string, string>>(part, { header: true, skipEmptyLines: true })
    for (const f of res.meta.fields || []) if (!fields.includes(f)) fields.push(f)
    rows.push(...res.data)
  }
  const core = fields.filter(f => !f.startsWith('var_'))
  const vars = fields.filter(f => f.startsWith('var_')).sort((a, b) => a.localeCompare(b))
  const all = [...core, ...vars]
  return Papa.unparse({ fields: all, data: rows.map(r => all.map(f => r[f] ?? '')) }, { newline: '\r\n' })
}

function StatusBadge({ c }: { c: Contact }) {
  const { t } = useT(messages)
  if (c.is_blocked) return <Badge tone="danger" dot>{t('st_blocked')}</Badge>
  if (c.opted_out) return <Badge tone="warning" dot>{t('st_opted_out')}</Badge>
  return <Badge tone="success" dot>{t('st_active')}</Badge>
}

function TagChip({ tag, count, on, onClick }: { tag: string; count?: number; on: boolean; onClick: () => void }) {
  const { fmtNumber } = useT(messages)
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={cn('inline-flex h-7 max-w-[220px] items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition',
        on ? 'border-transparent bg-brand-gradient text-[#04282C]' : 'border-line bg-surface text-muted hover:border-line-strong hover:text-ink')}>
      {on ? <CheckCircleIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <TagIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <span className="truncate" dir="auto">{tag}</span>
      {count !== undefined && <span className={cn('tabular', on ? 'opacity-70' : 'text-muted/80')}>{fmtNumber(count)}</span>}
    </button>
  )
}

export default function ContactsPage() {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const formatNumber = (n: number) => fmtNumber(Number(n) || 0)
  const qc = useQueryClient()
  const router = useRouter()
  const { canWrite } = useTeamRole()
  const canEdit = canWrite('contacts')
  const [search, setSearch] = useState('')
  const debounced = useDebounced(search.trim())
  const [tagFilter, setTagFilter] = useState<string[]>([])
  const [status, setStatus] = useState<StatusFilter>('all')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // Gmail-style "select all N matching": bulk actions and export use the filter, not ids.
  const [allMatching, setAllMatching] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [tagModal, setTagModal] = useState<null | 'add_tag' | 'remove_tag'>(null)
  const [bulkTag, setBulkTag] = useState('')
  const [segmentOpen, setSegmentOpen] = useState(false)
  const [allTagsOpen, setAllTagsOpen] = useState(false)
  const [tagSearch, setTagSearch] = useState('')
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [toDelete, setToDelete] = useState<Contact | null>(null)
  const [exporting, setExporting] = useState<null | { format: ExportFormat; done: number; total: number }>(null)

  const filter: ListFilter = useMemo(() => ({ search: debounced, tags: tagFilter, status }), [debounced, tagFilter, status])

  // ?tag=vip (e.g. from the segments page) pre-filters the list.
  useEffect(() => {
    const q = router.query.tag
    if (typeof q === 'string' && q) setTagFilter(splitTags(q))
  }, [router.query.tag])

  const clearSelection = () => { setSelected(new Set()); setAllMatching(false) }
  useEffect(() => { setPage(1); clearSelection() }, [debounced, tagFilter, status])
  // A page change keeps "all matching" (it spans pages) but drops a per-page selection.
  useEffect(() => { setSelected(new Set()) }, [page])

  const { data, isLoading, isFetching, isError, refetch } = useQuery<ContactsResponse>(
    ['contacts', debounced, tagFilter.join(','), status, page],
    () => axios.get(contactsUrl(filter, page)).then(r => r.data),
    { keepPreviousData: true },
  )
  const contacts = data?.contacts || []
  const total = data?.total || 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  // After deleting the last rows of the last page, step back to a page that exists.
  useEffect(() => {
    if (data && !isFetching && page > pages) setPage(pages)
  }, [data, isFetching, page, pages])

  // Every tag of the account with its contact count (not only the loaded page).
  const { data: facets } = useQuery<TagFacets>(
    'contacts-tags', () => axios.get('/api/contacts?facets=1').then(r => r.data),
    { staleTime: 60_000 },
  )
  const facetTags = facets?.tags || []
  const tagCount = useMemo(() => new Map(facetTags.map(f => [f.tag, f.count])), [facetTags])
  const chipTags = useMemo(() => {
    const top = facetTags.slice(0, CHIP_LIMIT).map(f => f.tag)
    return [...tagFilter.filter(tg => !top.includes(tg)), ...top]
  }, [facetTags, tagFilter])
  const hiddenTagCount = Math.max(0, facetTags.length - facetTags.slice(0, CHIP_LIMIT).length)
  const tagSearchTerm = tagSearch.trim().toLowerCase()
  const modalTags = facetTags.filter(f => !tagSearchTerm || f.tag.toLowerCase().includes(tagSearchTerm))

  const { data: segData } = useQuery<{ segments: Segment[] }>('segments', () => axios.get('/api/segments').then(r => r.data), { enabled: segmentOpen })
  const segments = segData?.segments || []

  const invalidate = () => { qc.invalidateQueries('contacts'); qc.invalidateQueries('contacts-tags'); qc.invalidateQueries('segments') }

  /* ── Single contact ─────────────────────────────── */
  const { register, handleSubmit, reset, setError, formState: { errors } } = useForm<{ phone: string; name: string; email: string; tags: string }>()
  const createMut = useMutation(
    (body: object) => axios.post('/api/contacts', body),
    {
      onSuccess: () => { invalidate(); reset(); setShowAdd(false); toast.success(t('added_toast')) },
      onError: (e: unknown) => {
        const d = errorBody(e)
        if (d?.field === 'phone' || d?.field === 'email') setError(d.field, { type: d.code }, { shouldFocus: true })
        else toast.error(apiError(e, t('add_failed')))
      },
    },
  )
  const onSubmit = (f: { phone: string; name: string; email: string; tags: string }) => {
    createMut.mutate({
      phone: f.phone.trim(), name: f.name.trim() || undefined, email: cleanEmail(f.email) || undefined,
      tags: splitTags(f.tags).slice(0, MAX_CONTACT_TAGS),
    })
  }

  const deleteMut = useMutation(
    (id: string) => axios.delete(`/api/contacts/${id}`),
    {
      onSuccess: (_r, id) => {
        invalidate(); setToDelete(null); toast.success(t('deleted_toast'))
        setSelected(prev => { if (!prev.has(id)) return prev; const s = new Set(prev); s.delete(id); return s })
      },
      onError: (e: unknown) => { toast.error(apiError(e, t('delete_failed'))) },
    },
  )

  /* ── Selection ──────────────────────────────────── */
  const pageIds = contacts.map(c => c.id)
  const isSelected = (id: string) => allMatching || selected.has(id)
  const allOnPage = pageIds.length > 0 && pageIds.every(isSelected)
  const someOnPage = pageIds.some(isSelected)
  const selectedCount = allMatching ? total : selected.size
  const toggle = (id: string) => {
    if (allMatching) { setAllMatching(false); setSelected(new Set(pageIds.filter(x => x !== id))); return }
    setSelected(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s })
  }
  const toggleAll = () => {
    if (allMatching || allOnPage) clearSelection()
    else setSelected(new Set(pageIds))
  }
  const selectedContacts = contacts.filter(c => selected.has(c.id))
  // Which of Block / Unblock make sense for the selection.
  const showBlock = allMatching ? status !== 'blocked' : selectedContacts.some(c => !c.is_blocked)
  const showUnblock = allMatching ? (status === 'all' || status === 'blocked') : selectedContacts.some(c => c.is_blocked)

  /* ── Bulk ───────────────────────────────────────── */
  const bulkTarget = () => (allMatching ? { filter: { search: debounced, tags: tagFilter, status: status === 'all' ? undefined : status } } : { ids: Array.from(selected) })
  const bulkMut = useMutation(
    async ({ action, tags }: { action: BulkAction; tags?: string[] }): Promise<BulkResult> => {
      const { data: r } = await axios.post('/api/contacts/bulk', { action, tags, ...bulkTarget() })
      return { action, matched: Number(r.matched) || 0, affected: Number(r.affected ?? r.deleted) || 0, remaining: Number(r.remaining) || 0, tags }
    },
    {
      onSuccess: ({ action, affected, remaining, tags }) => {
        invalidate()
        const n = formatNumber(affected)
        const list = (tags || []).join(t('list_sep'))
        const msg: Record<BulkAction, string> = {
          delete: remaining ? t('bulk_deleted_part', { n, rest: formatNumber(remaining) }) : t('bulk_deleted', { n }), block: t('bulk_blocked', { n }), unblock: t('bulk_unblocked', { n }),
          add_tag: t('bulk_tagged', { tags: list, n }), remove_tag: t('bulk_untagged', { tags: list, n }),
        }
        toast.success(msg[action])
        if (action === 'delete') clearSelection()
        setTagModal(null); setBulkTag(''); setSegmentOpen(false); setConfirmBulkDelete(false)
      },
      onError: (e: unknown) => {
        const body = errorBody(e) as { code?: string } | undefined
        toast.error(body?.code === 'bulk_too_many' ? t('bulk_too_many', { n: formatNumber(BULK_MAX) }) : apiError(e, t('action_failed')))
      },
    },
  )
  const bulkBusy = (a: BulkAction) => bulkMut.isLoading && bulkMut.variables?.action === a

  /* ── Export (server-side file; CSV in parts, XLSX in one go) ── */
  const runExport = async (format: ExportFormat, scope: 'selected' | 'all') => {
    if (exporting) return
    const base: Record<string, string> = { format }
    if (scope === 'selected') base.ids = Array.from(selected).join(',')
    else Object.assign(base, filterParams(filter))
    const expected = scope === 'selected' ? selected.size : total
    const toastId = 'contacts-export'
    setExporting({ format, done: 0, total: expected })
    toast.loading(t('exporting_progress', { done: formatNumber(0), total: formatNumber(expected) }), { id: toastId })
    try {
      const parts: Blob[] = []
      let done = 0
      let all = expected
      let cursor = ''
      let truncated = false
      for (let i = 0; i < 20; i++) {
        const res = await axios.get<Blob>('/api/contacts/export', {
          params: cursor ? { ...base, cursor, done: String(done) } : base,
          responseType: 'blob',
        })
        parts.push(res.data)
        done += Number(res.headers['x-export-rows']) || 0
        if (res.headers['x-export-total']) all = Number(res.headers['x-export-total']) || all
        truncated = res.headers['x-export-truncated'] === '1'
        cursor = String(res.headers['x-export-next'] || '')
        setExporting({ format, done, total: all })
        if (!cursor) break
        toast.loading(t('exporting_progress', { done: formatNumber(done), total: formatNumber(all) }), { id: toastId })
      }
      let blob = parts[0]
      if (parts.length > 1) {
        const texts = await Promise.all(parts.map(p => p.text().then(s => s.replace(/^﻿/, ''))))
        blob = new Blob(['﻿' + mergeCsvParts(texts)], { type: 'text/csv;charset=utf-8' })
      }
      downloadBlob(`wabek-contacts-${todayStamp()}.${format}`, blob)
      if (truncated || done < all) {
        const msg = format === 'xlsx' && done >= XLSX_MAX
          ? t('export_partial_xlsx', { n: formatNumber(done), total: formatNumber(all), max: formatNumber(XLSX_MAX) })
          : t('export_partial', { n: formatNumber(done), total: formatNumber(all), max: formatNumber(EXPORT_MAX) })
        toast(msg, { id: toastId, duration: 10000 })
      } else {
        toast.success(t('exported', { n: formatNumber(done) }), { id: toastId })
      }
    } catch (e) {
      await readBlobError(e)
      toast.error(apiError(e, t('export_failed')), { id: toastId })
    } finally {
      setExporting(null)
    }
  }

  const exportItems: DropdownItem[] = []
  const hasIdSelection = !allMatching && selected.size > 0
  if (hasIdSelection) {
    const n = formatNumber(selected.size)
    exportItems.push(
      { label: t('export_csv'), icon: DocumentTextIcon, hint: t('export_scope_selected', { n }), onClick: () => runExport('csv', 'selected') },
      { label: t('export_xlsx'), icon: TableCellsIcon, hint: t('export_scope_selected', { n }), onClick: () => runExport('xlsx', 'selected') },
    )
  }
  {
    const n = formatNumber(total)
    exportItems.push(
      { label: t('export_csv'), icon: DocumentTextIcon, hint: t('export_scope_all', { n }), divider: hasIdSelection, onClick: () => runExport('csv', 'all') },
      { label: t('export_xlsx'), icon: TableCellsIcon, hint: t('export_scope_all', { n }), onClick: () => runExport('xlsx', 'all') },
    )
  }
  const exportPct = exporting && exporting.total > 0 ? Math.min(100, Math.round((exporting.done / exporting.total) * 100)) : 0

  const toggleTag = (tag: string) => setTagFilter(prev => (prev.includes(tag) ? prev.filter(x => x !== tag) : [...prev, tag]))
  const clearFilters = () => {
    setSearch(''); setTagFilter([]); setStatus('all')
    if (router.query.tag) router.replace('/dashboard/contacts', undefined, { shallow: true })
  }
  const filtering = !!debounced || tagFilter.length > 0 || status !== 'all'

  const columns: Column<Contact>[] = [
    {
      key: 'select',
      header: (
        <Checkbox aria-label={t('select_all_aria')} checked={allOnPage}
          ref={el => { if (el) el.indeterminate = !allOnPage && someOnPage }} onChange={toggleAll} />
      ),
      headerClassName: 'w-12',
      cell: c => (
        <div onClick={e => e.stopPropagation()}>
          <Checkbox aria-label={t('select_x', { name: contactLabel(c, t('no_name')) })} checked={isSelected(c.id)} onChange={() => toggle(c.id)} />
        </div>
      ),
    },
    {
      key: 'name', header: t('col_contact'),
      cell: c => (
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={contactLabel(c)} size="sm" />
          <div className="min-w-0">
            <p className={cn('truncate font-medium', c.name ? 'text-ink' : 'text-muted')} dir="auto">{c.name || t('no_name')}</p>
            {c.email && <p className="truncate text-xs text-muted" dir="ltr">{c.email}</p>}
          </div>
        </div>
      ),
    },
    { key: 'phone', header: t('col_phone'), cell: c => <span dir="ltr" className="tabular font-mono text-[13px]">{phoneText(c.phone) || <span className="text-muted">—</span>}</span> },
    {
      key: 'tags', header: t('col_tags'),
      cell: c => {
        const tags = c.tags || []
        if (!tags.length) return <span className="text-muted">—</span>
        return (
          <div className="flex max-w-[240px] flex-wrap gap-1">
            {tags.slice(0, 3).map(tag => <Badge key={tag} tone="brand" size="sm"><span dir="auto">{tag}</span></Badge>)}
            {tags.length > 3 && <Badge tone="neutral" size="sm"><span dir="ltr">+{tags.length - 3}</span></Badge>}
          </div>
        )
      },
    },
    { key: 'status', header: t('col_status'), cell: c => <StatusBadge c={c} /> },
    { key: 'created', header: t('col_added'), cell: c => <span className="text-[13px] text-muted">{fmtDate(c.created_at)}</span> },
    {
      key: 'actions', header: <span className="sr-only">{t('col_actions')}</span>, align: 'end',
      cell: c => (
        <div onClick={e => e.stopPropagation()}>
          <Dropdown label={t('options_for', { name: contactLabel(c, t('no_name')) })} triggerClassName="h-9 w-9 justify-center text-muted hover:bg-surface-3 hover:text-ink"
            trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
            items={[
              { label: t('open_profile'), icon: ArrowTopRightOnSquareIcon, href: `/dashboard/contacts/${c.id}` },
              ...(canEdit ? [{ label: tc('delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setToDelete(c) }] : []),
            ]} />
        </div>
      ),
    },
  ]

  const statusTabs = [
    { id: 'all', label: t('st_all') },
    { id: 'active', label: t('st_active') },
    { id: 'blocked', label: t('st_blocked') },
    { id: 'opted_out', label: t('st_opted_out') },
  ]

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow={t('eyebrow')}
          title={t('title')}
          description={t('description')}
          actions={(
            <>
              {exporting || !total ? (
                <Button variant="secondary" icon={ArrowDownTrayIcon} loading={!!exporting} disabled aria-live="polite">
                  {exporting ? t('exporting_pct', { pct: formatNumber(exportPct) }) : t('export')}
                </Button>
              ) : (
                <Dropdown label={t('export_menu_aria')} width="w-72" align="start"
                  triggerClassName={buttonClasses({ variant: 'secondary' })}
                  trigger={<><ArrowDownTrayIcon className="h-5 w-5" aria-hidden="true" />{t('export')}<ChevronDownIcon className="h-4 w-4 opacity-70" aria-hidden="true" /></>}
                  header={<p className="text-xs text-muted">{t('export_menu_hint')}</p>}
                  items={exportItems} />
              )}
              {canEdit && <Button variant="secondary" icon={ArrowUpTrayIcon} onClick={() => setShowImport(true)}>{t('import_csv')}</Button>}
              {canEdit && <Button icon={PlusIcon} onClick={() => setShowAdd(true)}>{t('new_contact')}</Button>}
            </>
          )}
        />

        <Card padding="none" className="overflow-visible">
          {/* Toolbar */}
          <div className="flex flex-col gap-3 px-5 py-4 sm:px-6">
            <div className="flex flex-wrap items-center gap-3">
              <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} wrapperClassName="w-full sm:max-w-sm sm:flex-1" aria-label={t('search_aria')} />
              <Tabs variant="segmented" size="sm" value={status} onChange={v => setStatus(v as StatusFilter)} tabs={statusTabs}
                idPrefix="contacts-status" aria-label={t('status_filter_aria')} />
              <p className="text-sm text-muted" aria-live="polite">
                {isLoading ? <Spinner className="h-4 w-4" /> : <span className="tabular">{t(filtering ? 'count_match' : 'count', { n: formatNumber(total) })}</span>}
              </p>
              {filtering && <Button variant="ghost" size="sm" icon={XMarkIcon} onClick={clearFilters}>{t('clear_filters')}</Button>}
            </div>
            {chipTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('tag_filter_aria')}>
                <FunnelIcon className="h-4 w-4 text-muted" aria-hidden="true" />
                <span className="me-1 text-xs text-muted">{t('tags_label')}</span>
                {chipTags.map(tag => <TagChip key={tag} tag={tag} count={tagCount.get(tag)} on={tagFilter.includes(tag)} onClick={() => toggleTag(tag)} />)}
                {hiddenTagCount > 0 && (
                  <button type="button" onClick={() => { setTagSearch(''); setAllTagsOpen(true) }}
                    className="inline-flex h-7 items-center rounded-full px-2.5 text-xs font-medium text-brand-ink underline-offset-2 hover:underline">
                    {t('more_tags', { n: formatNumber(hiddenTagCount) })}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Bulk action bar */}
          {selectedCount > 0 && (
            <div className="border-y border-line bg-chip/70 backdrop-blur">
              <div className="flex flex-wrap items-center gap-2 px-5 py-2.5 sm:px-6">
                <span className="text-sm font-semibold text-chip-ink tabular">{t('selected_n', { n: formatNumber(selectedCount) })}</span>
                {canEdit && (
                  <>
                    <span className="mx-1 h-5 w-px bg-line-strong" aria-hidden="true" />
                    <Button size="sm" variant="secondary" icon={TagIcon} onClick={() => { setBulkTag(''); setTagModal('add_tag') }}>{t('add_tag')}</Button>
                    <Button size="sm" variant="secondary" icon={MinusCircleIcon} onClick={() => { setBulkTag(''); setTagModal('remove_tag') }}>{t('remove_tag')}</Button>
                    <Button size="sm" variant="secondary" icon={RectangleGroupIcon} onClick={() => setSegmentOpen(true)}>{t('add_to_segment')}</Button>
                    {showBlock && <Button size="sm" variant="secondary" icon={NoSymbolIcon} loading={bulkBusy('block')} onClick={() => bulkMut.mutate({ action: 'block' })}>{t('block')}</Button>}
                    {showUnblock && <Button size="sm" variant="secondary" icon={CheckCircleIcon} loading={bulkBusy('unblock')} onClick={() => bulkMut.mutate({ action: 'unblock' })}>{t('unblock')}</Button>}
                    <Button size="sm" variant="danger-soft" icon={TrashIcon} onClick={() => setConfirmBulkDelete(true)}>{tc('delete')}</Button>
                  </>
                )}
                <Button size="sm" variant="ghost" className="ms-auto" onClick={clearSelection}>{t('clear_selection')}</Button>
              </div>
              {(allMatching || (allOnPage && total > pageIds.length)) && (
                <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t border-line-soft px-5 py-2 text-center text-sm text-ink sm:px-6" role="status">
                  {allMatching ? (
                    <>
                      <span>{t('all_matching_selected', { n: formatNumber(total) })}</span>
                      <button type="button" className="font-semibold text-brand-ink underline-offset-2 hover:underline" onClick={clearSelection}>{t('clear_selection')}</button>
                    </>
                  ) : (
                    <>
                      <span>{t('page_all_selected', { n: formatNumber(pageIds.length) })}</span>
                      <button type="button" className="font-semibold text-brand-ink underline-offset-2 hover:underline" onClick={() => setAllMatching(true)}>
                        {t('select_all_matching', { n: formatNumber(total) })}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {isError ? <LoadError onRetry={() => refetch()} /> : (
            <div className={cn('transition-opacity', isFetching && !isLoading && 'opacity-60')} aria-busy={isFetching}>
              <DataTable<Contact>
                rows={contacts}
                loading={isLoading}
                skeletonRows={8}
                rowKey={c => c.id}
                minWidth={720}
                caption={t('table_caption')}
                onRowClick={c => router.push(`/dashboard/contacts/${c.id}`)}
                columns={columns}
                empty={filtering ? (
                  <EmptyState size="sm" icon={UserGroupIcon} title={t('no_match_title')} description={t('no_match_desc')}
                    action={<Button size="sm" variant="secondary" onClick={clearFilters}>{t('clear_filters')}</Button>} />
                ) : canEdit ? (
                  <EmptyState icon={UserGroupIcon} title={t('empty_title')}
                    description={t('empty_desc')}
                    action={<><Button icon={ArrowUpTrayIcon} onClick={() => setShowImport(true)}>{t('import_csv')}</Button><Button variant="secondary" icon={PlusIcon} onClick={() => setShowAdd(true)}>{t('add_manually')}</Button></>} />
                ) : (
                  <EmptyState icon={UserGroupIcon} title={t('empty_title')} description={t('empty_desc_view')} />
                )}
              />
            </div>
          )}

          {total > PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-5 py-3 text-sm text-muted sm:px-6">
              <span className="tabular">{t('range', { from: formatNumber(Math.min((page - 1) * PAGE_SIZE + 1, total)), to: formatNumber(Math.min(page * PAGE_SIZE, total)), total: formatNumber(total) })}</span>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="secondary" icon={ChevronRightIcon} disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))} className="[&>svg]:ltr:rotate-180">{t('prev')}</Button>
                <span className="tabular px-2">{formatNumber(page)} / {formatNumber(pages)}</span>
                <Button size="sm" variant="secondary" iconEnd={ChevronLeftIcon} disabled={page >= pages} onClick={() => setPage(p => Math.min(pages, p + 1))} className="[&>svg]:ltr:rotate-180">{t('next')}</Button>
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Add contact */}
      <Modal open={showAdd} onClose={() => setShowAdd(false)} icon={UserIcon} title={t('new_contact')}
        footer={<><Button variant="secondary" onClick={() => setShowAdd(false)}>{tc('cancel')}</Button><Button type="submit" form="add-contact" loading={createMut.isLoading}>{t('add')}</Button></>}>
        <form id="add-contact" noValidate onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-4">
          <Field label={t('f_phone')} required hint={t('f_phone_hint')} error={errors.phone ? t(errors.phone.type === 'contact_exists' ? 'exists' : 'f_phone_error') : undefined}>
            <Input dir="ltr" type="tel" icon={PhoneIcon} placeholder="+966501234567"
              {...register('phone', { validate: v => !phoneProblem(v) })} />
          </Field>
          <Field label={t('f_name')}><Input icon={UserIcon} placeholder={t('f_name_ph')} maxLength={200} {...register('name')} /></Field>
          <Field label={t('f_email')} error={errors.email ? t('f_email_error') : undefined}>
            <Input dir="ltr" type="email" icon={EnvelopeIcon} placeholder="ahmed@example.com"
              {...register('email', { validate: v => !cleanEmail(v) || isEmail(cleanEmail(v)) })} />
          </Field>
          <Field label={t('f_tags')} hint={t('f_tags_hint')}><Input icon={TagIcon} placeholder={t('f_tags_ph')} {...register('tags')} /></Field>
        </form>
      </Modal>

      <ImportWizard open={showImport} onClose={() => setShowImport(false)} onImported={invalidate} />

      {/* All tags (filter) */}
      <Modal open={allTagsOpen} onClose={() => setAllTagsOpen(false)} icon={TagIcon} title={t('all_tags_title')}
        description={t('all_tags_desc')}
        footer={<Button variant="secondary" onClick={() => setAllTagsOpen(false)}>{tc('close')}</Button>}>
        <div className="flex flex-col gap-3">
          <SearchInput value={tagSearch} onChange={setTagSearch} placeholder={t('tag_search_ph')} aria-label={t('tag_search_ph')} />
          {modalTags.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">{t('no_tags_match')}</p>
          ) : (
            <div className="flex max-h-[50vh] flex-wrap content-start gap-1.5 overflow-y-auto" role="group" aria-label={t('tag_filter_aria')}>
              {modalTags.map(f => <TagChip key={f.tag} tag={f.tag} count={f.count} on={tagFilter.includes(f.tag)} onClick={() => toggleTag(f.tag)} />)}
            </div>
          )}
          {facets?.truncated && <p className="text-xs text-muted">{t('tags_partial', { n: formatNumber(facets.scanned) })}</p>}
        </div>
      </Modal>

      {/* Bulk: add / remove tag */}
      <Modal open={!!tagModal} onClose={() => setTagModal(null)} size="sm" icon={tagModal === 'remove_tag' ? MinusCircleIcon : TagIcon}
        title={tagModal === 'remove_tag' ? t('remove_tag') : t('add_tag')}
        description={t(tagModal === 'remove_tag' ? 'bulk_untag_desc' : 'bulk_tag_desc', { n: formatNumber(selectedCount) })}
        footer={<><Button variant="secondary" onClick={() => setTagModal(null)}>{tc('cancel')}</Button><Button type="submit" form="bulk-tag" variant={tagModal === 'remove_tag' ? 'danger-soft' : 'primary'} loading={bulkMut.isLoading} disabled={!splitTags(bulkTag).length}>{tagModal === 'remove_tag' ? t('remove') : t('add')}</Button></>}>
        <form id="bulk-tag" className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); const tags = splitTags(bulkTag).slice(0, MAX_BULK_TAGS); if (tags.length && tagModal) bulkMut.mutate({ action: tagModal, tags }) }}>
          <Field label={t('f_tag')}><Input value={bulkTag} maxLength={500} dir="auto" onChange={e => setBulkTag(e.target.value)} placeholder="vip" autoFocus list="contacts-known-tags" /></Field>
          <datalist id="contacts-known-tags">{facetTags.slice(0, 200).map(f => <option key={f.tag} value={f.tag} />)}</datalist>
          {facetTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {facetTags.slice(0, 12).map(({ tag }) => (
                <button key={tag} type="button" onClick={() => setBulkTag(tag)} className={cn('rounded-full border px-2.5 py-1 text-xs transition', bulkTag === tag ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line text-muted hover:text-ink')}><span dir="auto">{tag}</span></button>
              ))}
            </div>
          )}
        </form>
      </Modal>

      {/* Bulk: add to segment */}
      <Modal open={segmentOpen} onClose={() => setSegmentOpen(false)} icon={RectangleGroupIcon} title={t('add_to_segment')}
        description={t('seg_desc')}
        footer={<Button variant="secondary" onClick={() => setSegmentOpen(false)}>{tc('close')}</Button>}>
        {segments.length === 0 ? (
          <EmptyState size="sm" icon={RectangleGroupIcon} title={t('seg_empty_title')} description={t('seg_empty_desc')}
            action={<Button size="sm" href="/dashboard/segments">{t('create_segment')}</Button>} />
        ) : (
          <ul className="flex flex-col gap-2">
            {segments.map(seg => {
              const tags = segmentTags(seg)
              return (
                <li key={seg.id} className="flex items-center gap-3 rounded-card border border-line p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink" dir="auto">{seg.name}</p>
                    <p className="text-xs text-muted">
                      {tags ? <>{t('seg_tags_added')} {tags.map(tag => <Badge key={tag} tone="brand" size="sm" className="ms-1">{tag}</Badge>)}</> : t('seg_not_tags')}
                    </p>
                  </div>
                  <Button size="sm" disabled={!tags || bulkMut.isLoading}
                    loading={bulkBusy('add_tag') && JSON.stringify(bulkMut.variables?.tags) === JSON.stringify(tags)}
                    onClick={() => tags && bulkMut.mutate({ action: 'add_tag', tags })}>{t('add')}</Button>
                </li>
              )
            })}
          </ul>
        )}
      </Modal>

      <ConfirmDialog destructive open={confirmBulkDelete} onClose={() => setConfirmBulkDelete(false)} onConfirm={() => bulkMut.mutate({ action: 'delete' })}
        title={t('bulk_delete_title', { n: formatNumber(selectedCount) })} description={allMatching ? t('bulk_delete_all_desc') : t('bulk_delete_desc')}
        confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={bulkBusy('delete')} />

      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) deleteMut.mutate(toDelete.id) }}
        title={t('delete_title')} description={toDelete ? t('delete_desc', { name: contactLabel(toDelete, t('no_name')) }) : undefined}
        confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={deleteMut.isLoading} />
    </DashboardLayout>
  )
}
