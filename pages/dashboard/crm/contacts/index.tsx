import React, { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AdjustmentsHorizontalIcon, ArrowsRightLeftIcon, BookmarkIcon, ChevronLeftIcon, ChevronRightIcon, Cog6ToothIcon,
  EllipsisHorizontalIcon, FlagIcon, IdentificationIcon, PencilIcon, PlusIcon, TagIcon, TrashIcon, UserPlusIcon,
  VariableIcon, XMarkIcon, ArrowPathIcon, LockClosedIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, DataTable, Dropdown, EmptyState, Field, Input, Modal, PageHeader,
  SearchInput, Select, cn,
} from '@/components/ui'
import type { Column } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import {
  PersonChip, ScorePill, SourceLabel, StageBadge, contactName, crmErrorText, useCrmAccess, useCrmT, usePeople, usePlanFeatures,
  type CrmKey,
} from '@/components/crm/shared'
import {
  CONTACT_SOURCES, EMPTY_FILTER, LIFECYCLE_STAGES, VIEW_SORTS, countActiveFilters, crmFilterParams, parseCrmFilter,
  type CrmFilter, type FieldOp, type ViewSort,
} from '@/lib/crm/core'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm/contacts'
import { phoneText } from '@/lib/channels/phone-display'
import { useLifecycleLabels } from '@/components/onboarding/useLifecycleLabels'
import { InsightsFilterFields, useInsightsFilterChips } from '@/components/insights/ContactFilterExtras'
import { BranchBulkMenu } from '@/components/insights/branches/BranchBulkMenu'
import { MAX_BULK_TAGS, splitTags } from '@/lib/tags'

type Key = keyof typeof dict.en

interface Row {
  id: string; phone: string; name: string | null; email: string | null; tags: string[] | null
  is_blocked: boolean; opted_out: boolean; created_at: string; lifecycle_stage: string; source: string | null
  lead_score: number; owner_id: string | null
}
interface View { id: string; name: string; filters: CrmFilter; sort: ViewSort }
interface FieldDef { id: string; key: string; label: string; type: string; options: string[] }

const PAGE_SIZE = 50

function useDebounced<T>(v: T, ms = 300) {
  const [d, setD] = useState(v)
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms])
  return d
}

const sameFilter = (a: CrmFilter, b: CrmFilter) => JSON.stringify(crmFilterParams(a)) === JSON.stringify(crmFilterParams(b))

/* ── Filters modal ───────────────────────────────────────── */

function FiltersModal({ open, onClose, value, onApply, fields, people, me }: {
  open: boolean; onClose: () => void; value: CrmFilter; onApply: (f: CrmFilter) => void; fields: FieldDef[]; people: { id: string; name: string }[]; me: string
}) {
  const { t } = useT(dict)
  const { t: tc } = useCrmT()
  const { label: lcl } = useLifecycleLabels()
  const [f, setF] = useState<CrmFilter>(value)
  const [tags, setTags] = useState('')
  useEffect(() => { if (open) { setF(value); setTags(value.tags.join(', ')) } }, [open, value])
  const toggle = <K extends 'lifecycle' | 'source'>(k: K, v: CrmFilter[K][number]) =>
    setF(x => ({ ...x, [k]: (x[k] as string[]).includes(v) ? (x[k] as string[]).filter(y => y !== v) : [...(x[k] as string[]), v] }))
  const def = fields.find(d => d.key === f.field?.key)
  const ops: FieldOp[] = !def ? [] : def.type === 'date' ? ['eq', 'gt', 'lt', 'set', 'not_set'] : def.type === 'select' ? ['eq', 'set', 'not_set'] : def.type === 'text' ? ['eq', 'contains', 'set', 'not_set'] : ['eq', 'set', 'not_set']
  const apply = () => {
    onApply({ ...f, tags: splitTags(tags).slice(0, 50) })
    onClose()
  }
  const chipBtn = (on: boolean) => cn('rounded-full border px-3 py-1.5 text-xs font-medium transition', on ? 'border-transparent bg-brand-gradient text-[#04282C]' : 'border-line bg-surface text-body hover:border-line-strong')
  return (
    <Modal open={open} onClose={onClose} title={t('filters_title')} icon={AdjustmentsHorizontalIcon} size="lg" sheetOnMobile
      footer={<>
        <Button variant="ghost" onClick={() => { setF(EMPTY_FILTER); setTags('') }}>{t('clear_filters')}</Button>
        <span className="flex-1" />
        <Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button>
        <Button onClick={apply}>{t('apply')}</Button>
      </>}>
      <div className="space-y-5">
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('f_stage')}</legend>
          <div className="flex flex-wrap gap-2">
            {LIFECYCLE_STAGES.map(s => <button key={s} type="button" aria-pressed={f.lifecycle.includes(s)} onClick={() => toggle('lifecycle', s)} className={chipBtn(f.lifecycle.includes(s))}>{lcl(s, tc(`stage_${s}` as CrmKey))}</button>)}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('f_source')}</legend>
          <div className="flex flex-wrap gap-2">
            {CONTACT_SOURCES.map(s => <button key={s} type="button" aria-pressed={f.source.includes(s)} onClick={() => toggle('source', s)} className={chipBtn(f.source.includes(s))}>{tc(`src_${s}` as CrmKey)}</button>)}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_owner')}>
            <Select value={f.owner || ''} onChange={e => setF(x => ({ ...x, owner: e.target.value || null }))}
              options={[{ value: '', label: t('f_owner_any') }, { value: 'none', label: t('f_owner_none') }, ...people.map(p => ({ value: p.id, label: p.id === me ? tc('me_suffix', { name: p.name }) : p.name }))]} />
          </Field>
          <Field label={t('f_status')}>
            <Select value={f.status || ''} onChange={e => setF(x => ({ ...x, status: (e.target.value || null) as CrmFilter['status'] }))}
              options={[{ value: '', label: t('f_status_any') }, { value: 'active', label: t('f_status_active') }, { value: 'opted_out', label: t('f_status_opted_out') }, { value: 'blocked', label: t('f_status_blocked') }]} />
          </Field>
          <Field label={t('f_score')}>
            <div className="flex items-center gap-2">
              <Input type="number" min={0} max={100} inputMode="numeric" aria-label={t('f_score_min')} placeholder={t('f_score_min')} value={f.scoreMin ?? ''}
                onChange={e => setF(x => ({ ...x, scoreMin: e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value))) }))} />
              <span className="text-muted">–</span>
              <Input type="number" min={0} max={100} inputMode="numeric" aria-label={t('f_score_max')} placeholder={t('f_score_max')} value={f.scoreMax ?? ''}
                onChange={e => setF(x => ({ ...x, scoreMax: e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value))) }))} />
            </div>
          </Field>
          <Field label={t('f_tags')}>
            <Input icon={TagIcon} value={tags} onChange={e => setTags(e.target.value)} placeholder={t('f_tags_ph')} dir="auto" />
          </Field>
        </div>
        {fields.length > 0 && (
          <Field label={t('f_field')}>
            <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr]">
              <Select value={f.field?.key || ''} onChange={e => setF(x => ({ ...x, field: e.target.value ? { key: e.target.value, op: 'eq', value: '' } : null }))}
                options={[{ value: '', label: t('f_field_none') }, ...fields.map(d => ({ value: d.key, label: d.label }))]} aria-label={t('f_field')} />
              {f.field && (
                <Select value={f.field.op} aria-label={t('f_field')} onChange={e => setF(x => ({ ...x, field: x.field ? { ...x.field, op: e.target.value as FieldOp } : null }))}
                  options={ops.map(o => ({ value: o, label: t(`f_op_${o}` as Key) }))} />
              )}
              {f.field && f.field.op !== 'set' && f.field.op !== 'not_set' && (
                def?.type === 'select'
                  ? <Select value={f.field.value} aria-label={t('f_value')} onChange={e => setF(x => ({ ...x, field: x.field ? { ...x.field, value: e.target.value } : null }))}
                      options={[{ value: '', label: '—' }, ...(def.options || []).map(o => ({ value: o, label: o }))]} />
                  : <Input type={def?.type === 'date' ? 'date' : 'text'} aria-label={t('f_value')} value={f.field.value} dir="auto"
                      onChange={e => setF(x => ({ ...x, field: x.field ? { ...x.field, value: e.target.value } : null }))} />
              )}
            </div>
          </Field>
        )}
        <InsightsFilterFields value={f} onChange={setF} />
      </div>
    </Modal>
  )
}

/* ── Page ─────────────────────────────────────────────────── */

export default function CrmContactsPage() {
  const { t, fmtNumber, fmtDate } = useT(dict)
  const { t: tc } = useCrmT()
  const { label: lcl } = useLifecycleLabels()
  const router = useRouter()
  const qc = useQueryClient()
  const access = useCrmAccess()
  const plan = usePlanFeatures()
  const { people, me } = usePeople()

  const [search, setSearch] = useState('')
  const debounced = useDebounced(search.trim())
  const [filter, setFilter] = useState<CrmFilter>(EMPTY_FILTER)
  const insightChips = useInsightsFilterChips(filter, setFilter)
  const [sort, setSort] = useState<ViewSort>('created_desc')
  const [viewId, setViewId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [allMatching, setAllMatching] = useState(false)
  const [showFilters, setShowFilters] = useState(false)
  const [saveOpen, setSaveOpen] = useState<null | 'new' | 'rename'>(null)
  const [viewName, setViewName] = useState('')
  const [deleteView, setDeleteView] = useState<View | null>(null)
  const [bulkModal, setBulkModal] = useState<null | 'field' | 'add_tag' | 'remove_tag'>(null)
  const [bulkField, setBulkField] = useState('')
  const [bulkValue, setBulkValue] = useState('')
  const [busy, setBusy] = useState(false)

  const effective: CrmFilter = useMemo(() => ({ ...filter, search: debounced }), [filter, debounced])
  const params = useMemo(() => crmFilterParams(effective), [effective])
  const clearSel = () => { setSelected(new Set()); setAllMatching(false) }
  const paramsKey = JSON.stringify(params)
  useEffect(() => { setPage(1); clearSel() }, [paramsKey, sort]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSelected(new Set()) }, [page])

  // ?stage=vip / ?view=<id> deep links
  useEffect(() => {
    const st = router.query.stage
    if (typeof st === 'string' && st) setFilter(f => ({ ...f, lifecycle: parseCrmFilter({ lifecycle: st }).lifecycle }))
  }, [router.query.stage])
  // ?rfm=champions / ?company=<id> / ?branch=<id> deep links (crm/insights-b2b)
  useEffect(() => {
    const { rfm, company, branch } = router.query
    if (rfm || company || branch) setFilter(f => { const x = parseCrmFilter({ rfm, company, branch }); return { ...f, rfm: x.rfm, company: x.company, branch: x.branch } })
  }, [router.query.rfm, router.query.company, router.query.branch]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = useQuery<{ contacts: Row[]; total: number }>(['crm-contacts', params, sort, page],
    () => axios.get(`/api/crm/customers?${new URLSearchParams({ ...params, sort, page: String(page), limit: String(PAGE_SIZE) })}`).then(r => r.data),
    { keepPreviousData: true, retry: false })
  const viewsQ = useQuery<{ views: View[]; limit: number }>('crm-views', () => axios.get('/api/crm/views').then(r => r.data), { retry: false })
  const fieldsQ = useQuery<{ fields: FieldDef[] }>('crm-fields', () => axios.get('/api/crm/fields').then(r => r.data), { retry: false, staleTime: 60_000 })
  // A view saved before a filter existed has no value for it.
  const views = useMemo(() => (viewsQ.data?.views || []).map(v => ({ ...v, filters: parseCrmFilter((v.filters || {}) as unknown as Record<string, unknown>) })), [viewsQ.data])
  const fields = fieldsQ.data?.fields || []
  const rows = list.data?.contacts || []
  const total = list.data?.total || 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  // A bulk change can empty the last page: step back to one that exists.
  useEffect(() => { if (list.data && !list.isFetching && page > pages) setPage(pages) }, [list.data, list.isFetching, page, pages])
  const activeView = views.find(v => v.id === viewId) || null
  const dirty = activeView ? !sameFilter(activeView.filters, effective) || activeView.sort !== sort : countActiveFilters(effective) > 0 || sort !== 'created_desc'
  const filtered = countActiveFilters(effective) > 0
  const viewsMax = viewsQ.data?.limit ?? plan.maxViews
  const canSaveView = access.canEdit && (viewsMax < 0 || views.length < viewsMax)

  const openView = (v: View | null) => {
    setViewId(v?.id || null)
    const f = v ? parseCrmFilter(v.filters as unknown as Record<string, unknown>) : EMPTY_FILTER
    setFilter(f)
    setSearch(f.search)
    setSort(v?.sort || 'created_desc')
  }

  const pageIds = rows.map(r => r.id)
  const allOnPage = pageIds.length > 0 && pageIds.every(id => selected.has(id) || allMatching)
  const selCount = allMatching ? total : selected.size
  const target = () => (allMatching ? { filter: effective } : { ids: Array.from(selected) })

  const runBulk = async (body: Record<string, unknown>) => {
    setBusy(true)
    try {
      const { data } = await axios.post('/api/crm/customers/bulk', { ...body, ...target() })
      toast.success(data.affected ? t('bulk_done', { n: fmtNumber(data.affected) }) : t('bulk_nothing'))
      qc.invalidateQueries('crm-contacts')
      clearSel()
      setBulkModal(null)
    } catch (e) {
      toast.error(crmErrorText(e, tc))
    } finally {
      setBusy(false)
    }
  }

  const saveView = async () => {
    const name = viewName.trim()
    if (!name) return
    setBusy(true)
    try {
      if (saveOpen === 'rename' && activeView) {
        await axios.patch(`/api/crm/views/${activeView.id}`, { name })
        toast.success(t('view_updated'))
      } else {
        const { data } = await axios.post('/api/crm/views', { name, filters: effective, sort })
        setViewId(data.view.id)
        toast.success(t('view_saved'))
      }
      qc.invalidateQueries('crm-views')
      setSaveOpen(null)
    } catch (e) {
      toast.error(crmErrorText(e, tc))
    } finally {
      setBusy(false)
    }
  }
  const updateView = async () => {
    if (!activeView) return
    try {
      await axios.patch(`/api/crm/views/${activeView.id}`, { filters: effective, sort })
      qc.invalidateQueries('crm-views')
      toast.success(t('view_updated'))
    } catch (e) { toast.error(crmErrorText(e, tc)) }
  }
  const removeView = async () => {
    if (!deleteView) return
    setBusy(true)
    try {
      await axios.delete(`/api/crm/views/${deleteView.id}`)
      if (viewId === deleteView.id) openView(null)
      qc.invalidateQueries('crm-views')
      toast.success(t('view_deleted'))
      setDeleteView(null)
    } catch (e) { toast.error(crmErrorText(e, tc)) } finally { setBusy(false) }
  }

  // Active-filter chips
  const nameOf = (id: string | null) => (id === 'none' ? t('f_owner_none') : people.find(p => p.id === id)?.name || '—')
  const chips: Array<{ id: string; label: string; clear: () => void }> = []
  if (filter.lifecycle.length) chips.push({ id: 'stage', label: t('chip_stage', { v: filter.lifecycle.map(s => lcl(s, tc(`stage_${s}` as CrmKey))).join(', ') }), clear: () => setFilter(f => ({ ...f, lifecycle: [] })) })
  if (filter.source.length) chips.push({ id: 'source', label: t('chip_source', { v: filter.source.map(s => tc(`src_${s}` as CrmKey)).join(', ') }), clear: () => setFilter(f => ({ ...f, source: [] })) })
  if (filter.owner) chips.push({ id: 'owner', label: t('chip_owner', { v: filter.owner === me ? tc('you') : nameOf(filter.owner) }), clear: () => setFilter(f => ({ ...f, owner: null })) })
  if (filter.scoreMin !== null || filter.scoreMax !== null) chips.push({ id: 'score', label: t('chip_score', { min: filter.scoreMin ?? 0, max: filter.scoreMax ?? 100 }), clear: () => setFilter(f => ({ ...f, scoreMin: null, scoreMax: null })) })
  if (filter.status) chips.push({ id: 'status', label: t('chip_status', { v: t(`f_status_${filter.status}` as Key) }), clear: () => setFilter(f => ({ ...f, status: null })) })
  if (filter.tags.length) chips.push({ id: 'tags', label: t('chip_tags', { v: filter.tags.join(', ') }), clear: () => setFilter(f => ({ ...f, tags: [] })) })
  if (filter.field) {
    const d = fields.find(x => x.key === filter.field!.key)
    chips.push({ id: 'field', label: t('chip_field', { field: d?.label || filter.field.key, op: t(`f_op_${filter.field.op}` as Key), v: filter.field.op === 'set' || filter.field.op === 'not_set' ? '' : filter.field.value }).trim(), clear: () => setFilter(f => ({ ...f, field: null })) })
  }
  chips.push(...insightChips)

  const columns: Column<Row>[] = [
    ...(access.canEdit ? [{
      key: 'sel', className: 'w-10', headerClassName: 'w-10',
      header: <Checkbox aria-label={t('select_all_aria')} checked={allOnPage} onChange={() => { if (allOnPage) clearSel(); else setSelected(new Set(pageIds)) }} />,
      cell: (r: Row) => (
        <span onClick={e => e.stopPropagation()}>
          <Checkbox aria-label={t('select_x', { name: contactName(r) })} checked={allMatching || selected.has(r.id)}
            onChange={() => {
              if (allMatching) { setAllMatching(false); setSelected(new Set(pageIds.filter(x => x !== r.id))); return }
              setSelected(s => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n })
            }} />
        </span>
      ),
    }] : []),
    {
      key: 'customer', header: t('col_customer'),
      cell: r => (
        <Link href={`/dashboard/crm/contacts/${r.id}`} onClick={e => e.stopPropagation()} className="flex min-w-0 items-center gap-3" aria-label={t('open', { name: contactName(r) })}>
          <Avatar name={contactName(r)} size="sm" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-ink" dir="auto">{r.name || tc('no_name')}</span>
            {phoneText(r.phone) && <span className="block truncate text-xs text-muted tabular" dir="ltr">{phoneText(r.phone)}</span>}
            <span className="mt-1 flex items-center gap-1.5 sm:hidden"><StageBadge stage={r.lifecycle_stage} size="sm" />{plan.allowScoring && <ScorePill score={r.lead_score || 0} />}</span>
          </span>
        </Link>
      ),
    },
    { key: 'stage', header: t('col_stage'), hideBelow: 'sm', cell: r => <StageBadge stage={r.lifecycle_stage} size="sm" /> },
    ...(plan.allowScoring ? [{ key: 'score', header: t('col_score'), hideBelow: 'sm' as const, cell: (r: Row) => <ScorePill score={r.lead_score || 0} /> }] : []),
    { key: 'source', header: t('col_source'), hideBelow: 'md', cell: r => <span className="text-sm text-body"><SourceLabel source={r.source} /></span> },
    { key: 'owner', header: t('col_owner'), hideBelow: 'lg', cell: r => <PersonChip person={people.find(p => p.id === r.owner_id) || null} me={me} /> },
    {
      key: 'tags', header: t('col_tags'), hideBelow: 'lg',
      cell: r => (r.tags?.length ? (
        <span className="flex max-w-[200px] flex-wrap gap-1">
          {r.tags.slice(0, 2).map(tag => <Badge key={tag} tone="brand" size="sm"><bdi className="max-w-[90px] truncate">{tag}</bdi></Badge>)}
          {r.tags.length > 2 && <Badge tone="neutral" size="sm">+{fmtNumber(r.tags.length - 2)}</Badge>}
        </span>
      ) : <span className="text-muted">—</span>),
    },
    { key: 'added', header: t('col_added'), hideBelow: 'md', align: 'end', cell: r => <span className="whitespace-nowrap text-xs text-muted">{fmtDate(r.created_at)}</span> },
  ]

  const err = list.isError ? list.error : null

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('desc')}
          actions={<>
            {plan.allowDedupe && <Button variant="secondary" icon={ArrowsRightLeftIcon} href="/dashboard/crm/duplicates" className="hidden sm:inline-flex">{t('duplicates')}</Button>}
            <Button variant="secondary" icon={Cog6ToothIcon} href="/dashboard/crm/settings" className="hidden sm:inline-flex">{t('settings')}</Button>
            <Button icon={UserPlusIcon} href="/dashboard/contacts">{t('manage_contacts')}</Button>
          </>} />

        {!access.canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}

        {/* Views */}
        <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="tablist" aria-label={t('views_label')}>
          <div className="flex w-max items-center gap-2 pb-1">
            {[{ id: null as string | null, name: t('all_customers') }, ...views].map(v => {
              const on = viewId === v.id
              return (
                <button key={v.id || 'all'} type="button" role="tab" aria-selected={on} onClick={() => openView((v.id ? v : null) as View | null)}
                  className={cn('inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition',
                    on ? 'border-transparent bg-ink text-canvas' : 'border-line bg-surface text-body hover:border-line-strong hover:text-ink')}>
                  {v.id ? <BookmarkIcon className="h-4 w-4" aria-hidden="true" /> : <IdentificationIcon className="h-4 w-4" aria-hidden="true" />}
                  <span className="max-w-[180px] truncate" dir="auto">{v.name}</span>
                </button>
              )
            })}
            {activeView && access.canEdit && (
              <Dropdown label={t('view_menu')} align="start"
                trigger={<span className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-muted hover:text-ink"><EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" /></span>}
                items={[
                  { label: t('view_update'), icon: ArrowPathIcon, onClick: updateView, disabled: !dirty },
                  { label: t('view_rename'), icon: PencilIcon, onClick: () => { setViewName(activeView.name); setSaveOpen('rename') } },
                  { label: t('view_delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setDeleteView(activeView) },
                ]} />
            )}
            {canSaveView && dirty && !activeView && (
              <Button size="sm" variant="ghost" icon={PlusIcon} onClick={() => { setViewName(''); setSaveOpen('new') }}>{t('save_view')}</Button>
            )}
          </div>
        </div>

        {/* Search, filters, sort */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} wrapperClassName="sm:max-w-sm sm:flex-1" />
          <div className="flex items-center gap-2">
            <Button variant="secondary" icon={AdjustmentsHorizontalIcon} onClick={() => setShowFilters(true)}>
              {t('filters')}{chips.length > 0 && <span className="ms-1 rounded-full bg-brand-gradient px-1.5 text-[11px] font-bold text-[#04282C] tabular">{fmtNumber(chips.length)}</span>}
            </Button>
            <div className="w-44">
              <Select aria-label={t('sort')} value={sort} onChange={e => setSort(e.target.value as ViewSort)}
                options={VIEW_SORTS.filter(s => s !== 'score_desc' || plan.allowScoring).map(s => ({ value: s, label: t(`sort_${s}` as Key) }))} />
            </div>
          </div>
          <span className="hidden flex-1 sm:block" />
          {!list.isLoading && !err && <p className="text-sm text-muted tabular">{t('total', { n: fmtNumber(total) })}</p>}
        </div>

        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {chips.map(c => (
              <span key={c.id} className="inline-flex items-center gap-1 rounded-full bg-chip py-1 pe-1 ps-3 text-xs font-medium text-chip-ink">
                <bdi>{c.label}</bdi>
                <button type="button" onClick={c.clear} aria-label={t('chip_remove', { name: c.label })} className="flex h-5 w-5 items-center justify-center rounded-full hover:bg-surface/70"><XMarkIcon className="h-3.5 w-3.5" aria-hidden="true" /></button>
              </span>
            ))}
            <Button size="xs" variant="ghost" onClick={() => { setFilter(EMPTY_FILTER); setSearch('') }}>{t('clear_filters')}</Button>
          </div>
        )}

        {/* Bulk bar */}
        {access.canEdit && selCount > 0 && (
          <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface px-3 py-2 shadow-dropdown">
            <span className="px-1 text-sm font-semibold text-ink tabular">{t('n_selected', { n: fmtNumber(selCount) })}</span>
            <Dropdown label={t('bulk_stage')} align="start"
              trigger={<span className="inline-flex h-9 items-center gap-1.5 rounded-btn border border-line px-3 text-[13px] font-medium text-ink hover:border-line-strong"><FlagIcon className="h-4 w-4" aria-hidden="true" />{t('bulk_stage')}</span>}
              items={LIFECYCLE_STAGES.map(s => ({ label: lcl(s, tc(`stage_${s}` as CrmKey)), onClick: () => runBulk({ action: 'set_lifecycle', stage: s }), disabled: busy }))} />
            <Dropdown label={t('bulk_owner')} align="start"
              trigger={<span className="inline-flex h-9 items-center gap-1.5 rounded-btn border border-line px-3 text-[13px] font-medium text-ink hover:border-line-strong"><UserPlusIcon className="h-4 w-4" aria-hidden="true" />{t('bulk_owner')}</span>}
              items={[{ label: tc('unassigned'), onClick: () => runBulk({ action: 'set_owner', owner_id: null }) }, ...people.map(p => ({ label: p.id === me ? tc('me_suffix', { name: p.name }) : p.name, onClick: () => runBulk({ action: 'set_owner', owner_id: p.id }), disabled: busy }))]} />
            {!allMatching && <BranchBulkMenu ids={Array.from(selected)} disabled={busy} onDone={clearSel} />}
            <Dropdown label={t('bulk_field')} align="start"
              trigger={<span className="inline-flex h-9 items-center gap-1.5 rounded-btn border border-line px-3 text-[13px] font-medium text-ink hover:border-line-strong"><EllipsisHorizontalIcon className="h-4 w-4" aria-hidden="true" /></span>}
              items={[
                { label: t('bulk_field'), icon: VariableIcon, onClick: () => { setBulkField(fields[0]?.key || ''); setBulkValue(''); setBulkModal('field') } },
                { label: t('bulk_tag_add'), icon: TagIcon, onClick: () => { setBulkValue(''); setBulkModal('add_tag') } },
                { label: t('bulk_tag_remove'), icon: TagIcon, onClick: () => { setBulkValue(''); setBulkModal('remove_tag') } },
              ]} />
            <span className="flex-1" />
            <Button size="sm" variant="ghost" icon={XMarkIcon} onClick={clearSel}>{t('clear_selection')}</Button>
            {(allMatching || (allOnPage && total > pageIds.length)) && (
              <p className="w-full border-t border-line-soft px-1 pt-2 text-xs text-muted">
                {allMatching ? t('all_matching_selected', { n: fmtNumber(total) }) : (
                  <button type="button" className="font-medium text-brand-ink hover:underline" onClick={() => setAllMatching(true)}>{t('select_all_matching', { n: fmtNumber(total) })}</button>
                )}
              </p>
            )}
          </div>
        )}

        {/* Table */}
        <Card padding="none" className="overflow-hidden">
          {err ? (
            <LoadError title={t('load_failed')} description={crmErrorText(err, tc)} onRetry={() => list.refetch()} />
          ) : (
            <DataTable<Row>
              columns={columns}
              rows={rows}
              rowKey={r => r.id}
              loading={list.isLoading}
              skeletonRows={8}
              onRowClick={r => router.push(`/dashboard/crm/contacts/${r.id}`)}
              empty={filtered
                ? <EmptyState icon={AdjustmentsHorizontalIcon} title={t('empty_filtered_title')} description={t('empty_filtered_desc')}
                    action={<Button variant="secondary" onClick={() => { setFilter(EMPTY_FILTER); setSearch('') }}>{t('clear_filters')}</Button>} />
                : <EmptyState icon={IdentificationIcon} title={t('empty_title')} description={t('empty_desc')}
                    action={<Button icon={UserPlusIcon} href="/dashboard/contacts">{t('manage_contacts')}</Button>} />}
            />
          )}
          {pages > 1 && !err && (
            <div className="flex items-center justify-between gap-3 border-t border-line-soft px-4 py-3">
              <Button size="sm" variant="secondary" icon={ChevronRightIcon} disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))} className="[&>svg]:ltr:rotate-180">{t('prev')}</Button>
              <span className="text-xs text-muted tabular">{t('page_of', { page: fmtNumber(page), pages: fmtNumber(pages) })}</span>
              <Button size="sm" variant="secondary" iconEnd={ChevronLeftIcon} disabled={page >= pages} onClick={() => setPage(p => Math.min(pages, p + 1))} className="[&>svg]:ltr:rotate-180">{t('next')}</Button>
            </div>
          )}
        </Card>
      </div>

      <FiltersModal open={showFilters} onClose={() => setShowFilters(false)} value={filter} onApply={f => setFilter(f)} fields={fields} people={people} me={me} />

      <Modal open={!!saveOpen} onClose={() => setSaveOpen(null)} title={saveOpen === 'rename' ? t('view_rename') : t('save_view_title')}
        description={saveOpen === 'new' ? t('save_view_desc') : undefined} icon={BookmarkIcon} size="sm"
        footer={<>
          <Button variant="secondary" onClick={() => setSaveOpen(null)}>{tc('cancel')}</Button>
          <Button loading={busy} disabled={!viewName.trim()} onClick={saveView}>{tc('save')}</Button>
        </>}>
        <form onSubmit={e => { e.preventDefault(); saveView() }} className="space-y-2">
          <Field label={t('view_name')}><Input value={viewName} onChange={e => setViewName(e.target.value)} maxLength={60} placeholder={t('view_name_ph')} autoFocus dir="auto" /></Field>
          {saveOpen === 'new' && viewsMax >= 0 && <p className="text-xs text-muted">{t('views_limit', { n: fmtNumber(views.length + 1), max: fmtNumber(viewsMax) })}</p>}
        </form>
      </Modal>

      <ConfirmDialog destructive open={!!deleteView} onClose={() => setDeleteView(null)} onConfirm={removeView} loading={busy}
        title={t('view_delete_title', { name: deleteView?.name || '' })} description={t('view_delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />

      <Modal open={!!bulkModal} onClose={() => setBulkModal(null)} size="sm"
        icon={bulkModal === 'field' ? VariableIcon : TagIcon}
        title={bulkModal === 'field' ? t('bulk_field_title') : bulkModal === 'add_tag' ? t('bulk_tag_title_add') : t('bulk_tag_title_remove')}
        description={bulkModal === 'field' ? t('bulk_field_desc', { n: fmtNumber(selCount) }) : t('bulk_tag_desc', { n: fmtNumber(selCount) })}
        footer={<>
          <Button variant="secondary" onClick={() => setBulkModal(null)}>{tc('cancel')}</Button>
          <Button loading={busy} disabled={bulkModal === 'field' ? !bulkField : !splitTags(bulkValue).length}
            onClick={() => runBulk(bulkModal === 'field'
              ? { action: 'set_field', key: bulkField, value: bulkValue }
              : { action: bulkModal, tags: splitTags(bulkValue).slice(0, MAX_BULK_TAGS) })}>
            {t('bulk_apply', { n: fmtNumber(selCount) })}
          </Button>
        </>}>
        {bulkModal === 'field' ? (
          fields.length === 0 ? <p className="text-sm text-muted">{t('no_fields')}</p> : (
            <div className="space-y-4">
              <Field label={t('field')}>
                <Select value={bulkField} onChange={e => { setBulkField(e.target.value); setBulkValue('') }} options={fields.map(f => ({ value: f.key, label: f.label }))} />
              </Field>
              {(() => {
                const d = fields.find(f => f.key === bulkField)
                if (!d) return null
                return (
                  <Field label={t('f_value')}>
                    {d.type === 'select'
                      ? <Select value={bulkValue} onChange={e => setBulkValue(e.target.value)} options={[{ value: '', label: '—' }, ...d.options.map(o => ({ value: o, label: o }))]} />
                      : <Input type={d.type === 'date' ? 'date' : d.type === 'number' || d.type === 'currency' ? 'number' : 'text'} value={bulkValue} onChange={e => setBulkValue(e.target.value)} dir="auto" />}
                  </Field>
                )
              })()}
            </div>
          )
        ) : (
          <Field label={t('f_tags')}><Input icon={TagIcon} value={bulkValue} onChange={e => setBulkValue(e.target.value)} placeholder={t('f_tags_ph')} autoFocus dir="auto" /></Field>
        )}
      </Modal>
    </DashboardLayout>
  )
}
