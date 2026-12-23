// Contracts & e-signature (roadmap #78): contracts sent for signing on
// WhatsApp, and the templates they are made from.
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { useInfiniteQuery, useQuery, useQueryClient } from 'react-query'
import toast from 'react-hot-toast'
import {
  DocumentDuplicateIcon, DocumentTextIcon, HashtagIcon, PencilSquareIcon, PlusIcon, TrashIcon, MagnifyingGlassIcon, ChevronRightIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Badge, Button, Card, ConfirmDialog, EmptyState, PageHeader, SearchInput, Skeleton, Tabs, Tooltip } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import ContractDetailModal from '@/components/crm-support/contracts/ContractDetailModal'
import NewContractModal from '@/components/crm-support/contracts/NewContractModal'
import SentLinkModal from '@/components/crm-support/contracts/SentLinkModal'
import TemplateEditorModal from '@/components/crm-support/contracts/TemplateEditorModal'
import { ContractStatusBadge, displayPhone, lastActivity, type ContractSummary, type ContractTemplate, type SendResult } from '@/components/crm-support/contracts/shared'
import { OfficialTemplates } from '@/components/whatsapp/OfficialTemplates'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/contracts'
import crm from '@/locales/dashboard/crm-support/common'
import common from '@/locales/dashboard/common-a'

const PAGE = 50
const FILTERS = ['all', 'awaiting', 'signed', 'draft', 'declined', 'expired', 'void'] as const
type Filter = (typeof FILTERS)[number]

export default function ContractsPage() {
  const { t, fmtRelative, fmtNumber, fmtDate } = useT(messages)
  const { t: tcrm } = useT(crm)
  const { t: tc } = useT(common)
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('support', 'edit')
  const [tab, setTab] = useState<'contracts' | 'templates'>('contracts')
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [composer, setComposer] = useState(false)
  const [composerTemplate, setComposerTemplate] = useState<string | null>(null)
  const [editing, setEditing] = useState<ContractTemplate | null | 'new'>(null)
  const [sent, setSent] = useState<SendResult | null>(null)
  const [toDelete, setToDelete] = useState<ContractTemplate | null>(null)

  useEffect(() => { const id = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(id) }, [search])
  useEffect(() => {
    if (router.query.tab === 'templates') setTab('templates')
    if (typeof router.query.open === 'string') setOpenId(router.query.open)
  }, [router.query.tab, router.query.open])

  const contactId = typeof router.query.contact === 'string' ? router.query.contact : '' // from the customer's page
  const list = useInfiniteQuery(['contracts', filter, q, contactId],
    ({ pageParam = 1 }) => axios.get('/api/crm/contracts', { params: { status: filter === 'all' ? undefined : filter, q: q || undefined, contact_id: contactId || undefined, page: pageParam, limit: PAGE } })
      .then(r => r.data as { contracts: ContractSummary[]; total: number; counts?: Record<string, number> }),
    { keepPreviousData: true, retry: false, getNextPageParam: (last, all) => (last.contracts.length && all.length * PAGE < last.total ? all.length + 1 : undefined) })
  const templates = useQuery('contract-templates', () => axios.get('/api/crm/contracts/templates').then(r => r.data.templates as ContractTemplate[]), { retry: false })
  const tpls = templates.data || []
  const counts = list.data?.pages[0].counts
  const refresh = () => { qc.invalidateQueries('contracts'); qc.invalidateQueries('contract-templates') }

  const deleteTemplate = async () => {
    if (!toDelete) return
    try {
      await axios.delete(`/api/crm/contracts/templates/${toDelete.id}`)
      toast.success(t('tpl_deleted')); qc.invalidateQueries('contract-templates')
    } catch (e) { toast.error(apiError(e, t('action_failed'))) } finally { setToDelete(null) }
  }

  const loadError = (list.isFetchingNextPage || list.data ? null : list.error) || templates.error
  const noData = !list.isLoading && !contactId && (counts?.all || 0) === 0

  const contractsView = useMemo(() => {
    if (list.isLoading) return <Card padding="none"><div className="flex flex-col divide-y divide-line-soft">{[0, 1, 2, 3].map(i => <div key={i} className="px-5 py-4"><Skeleton lines={2} /></div>)}</div></Card>
    if (noData) {
      return <EmptyState variant="card" icon={DocumentTextIcon} title={t('empty_title')} description={t('empty_desc')}
        action={canEdit ? (tpls.length
          ? <Button icon={PlusIcon} onClick={() => setComposer(true)}>{t('new_contract')}</Button>
          : <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('empty_action')}</Button>) : undefined} />
    }
    // A contract made meanwhile moves the pages by one: every contract once.
    const rows = Array.from(new Map((list.data?.pages || []).flatMap(p => p.contracts).map(c => [c.id, c])).values())
    const more = () => list.fetchNextPage().then(r => { if (r.isError) toast.error(apiError(r.error, t('action_failed'))) })
    const name = contactId ? rows[0]?.signer_name : ''
    return (
      <Card padding="none">
        {contactId && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft bg-surface-2 px-4 py-2.5 text-sm text-ink sm:px-5">
            <span className="min-w-0 truncate" dir="auto">{name ? t('for_customer', { name }) : t('for_one_customer')}</span>
            <Button size="xs" variant="secondary" onClick={() => router.replace({ pathname: router.pathname }, undefined, { shallow: true })}>{t('all_customers')}</Button>
          </div>
        )}
        <div className="flex flex-col gap-3 border-b border-line-soft px-4 py-3 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="-mx-1 overflow-x-auto px-1 pb-0.5">
            <Tabs variant="segmented" size="sm" value={filter} onChange={id => setFilter(id as Filter)} aria-label={t('col_status')}
              tabs={FILTERS.map(f => ({ id: f, label: t(`f_${f}` as 'f_all'), count: counts ? fmtNumber(counts[f] || 0) : undefined }))} />
          </div>
          <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} size="sm" wrapperClassName="w-full lg:w-72" aria-label={t('search_ph')} />
        </div>
        {rows.length === 0 ? (
          <EmptyState size="sm" icon={MagnifyingGlassIcon} title={t('empty_filter')} />
        ) : (
          <ul className="divide-y divide-line-soft">
            {rows.map(c => (
              <li key={c.id}>
                <button type="button" onClick={() => setOpenId(c.id)} className="flex w-full items-center gap-3 px-4 py-3.5 text-start transition hover:bg-surface-2 sm:px-5">
                  <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-chip text-brand-ink sm:flex">
                    <DocumentTextIcon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink" dir="auto">{c.title}</span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted">
                      <Avatar name={c.signer_name || c.signer_phone} size="xs" />
                      <span className="truncate" dir="auto">{c.signer_name || ''}</span>
                      <span className="shrink-0" dir="ltr">{displayPhone(c.signer_phone)}</span>
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <ContractStatusBadge status={c.status} />
                    <span className="text-[11px] text-muted">{fmtRelative(lastActivity(c))}</span>
                  </span>
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted rtl:rotate-180" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="flex justify-center border-t border-line-soft px-4 py-3">
            <Button size="sm" variant="secondary" loading={list.isFetchingNextPage} onClick={more}>{t('load_more')}</Button>
          </div>
        )}
      </Card>
    )
  }, [list.isLoading, list.data, list.hasNextPage, list.isFetchingNextPage, noData, filter, search, contactId, counts, tpls.length, canEdit, t, fmtNumber, fmtRelative])

  const templatesView = templates.isLoading
    ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={4} /></Card>)}</div>
    : tpls.length === 0
      ? <EmptyState variant="card" icon={DocumentDuplicateIcon} title={t('tpl_empty_title')} description={t('tpl_empty_desc')}
          action={canEdit ? <Button icon={PlusIcon} onClick={() => setEditing('new')}>{t('new_template')}</Button> : undefined} />
      : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {tpls.map(tp => (
            <Card key={tp.id} className="flex flex-col gap-3">
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-brand-gradient text-[#04282C]"><DocumentDuplicateIcon className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-semibold text-ink" dir="auto">{tp.name}</h3>
                  <p className="text-xs text-muted">{t(`lang_${tp.language}` as 'lang_en')} · {tcrm('updated')} {fmtDate(tp.updated_at)}</p>
                </div>
              </div>
              <p dir={tp.language === 'ar' ? 'rtl' : 'ltr'} className="line-clamp-3 whitespace-pre-wrap text-[13px] leading-6 text-body">{tp.body}</p>
              <div className="flex flex-wrap gap-1">
                {tp.variables.slice(0, 6).map(v => <Badge key={v} size="sm" tone="neutral"><span dir="ltr" className="font-mono">{v}</span></Badge>)}
                {tp.variables.length > 6 && <Badge size="sm" tone="neutral">+{tp.variables.length - 6}</Badge>}
              </div>
              {canEdit && (
                <div className="mt-auto flex items-center gap-1 border-t border-line-soft pt-3">
                  <Button size="sm" variant="secondary" icon={PlusIcon} onClick={() => { setComposerTemplate(tp.id); setComposer(true) }}>{t('new_contract')}</Button>
                  <span className="flex-1" />
                  <Tooltip content={t('copy_id')}><Button size="icon-sm" variant="ghost" icon={HashtagIcon} aria-label={t('copy_id')} onClick={() => navigator.clipboard?.writeText(tp.id).then(() => toast.success(t('id_copied')), () => undefined)} /></Tooltip>
                  <Tooltip content={tc('edit')}><Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={tc('edit')} onClick={() => setEditing(tp)} /></Tooltip>
                  <Tooltip content={tc('delete')}><Button size="icon-sm" variant="ghost" icon={TrashIcon} className="hover:text-danger" aria-label={tc('delete')} onClick={() => setToDelete(tp)} /></Tooltip>
                </div>
              )}
            </Card>
          ))}
        </div>
      )

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tcrm('eyebrow')} title={t('title')} description={t('description')}
          actions={canEdit && !loadError ? <>
            <Button variant="secondary" icon={DocumentDuplicateIcon} onClick={() => setEditing('new')}>{t('new_template')}</Button>
            <Button icon={PlusIcon} onClick={() => setComposer(true)}>{t('new_contract')}</Button>
          </> : undefined}>
          {!loadError && (
            <Tabs idPrefix="contracts" value={tab} onChange={id => setTab(id as 'contracts' | 'templates')}
              tabs={[
                { id: 'contracts', label: t('tab_contracts'), icon: DocumentTextIcon, count: counts ? fmtNumber(counts.all || 0) : undefined },
                { id: 'templates', label: t('tab_templates'), icon: DocumentDuplicateIcon, count: templates.data ? fmtNumber(tpls.length) : undefined },
              ]} />
          )}
        </PageHeader>

        {loadError ? <Card><CrmErrorState error={loadError} onRetry={() => { list.refetch(); templates.refetch() }} /></Card>
          : <div role="tabpanel" id={`contracts-panel-${tab}`} aria-labelledby={`contracts-tab-${tab}`}>{tab === 'contracts' ? contractsView : templatesView}</div>}
        {!loadError && <OfficialTemplates area="contracts" />}
      </div>

      <NewContractModal open={composer} onClose={() => { setComposer(false); setComposerTemplate(null) }} templates={tpls} initialTemplateId={composerTemplate}
        onCreateTemplate={() => { setComposer(false); setEditing('new') }}
        onDone={r => { setComposer(false); refresh(); if (r.sent) setSent(r); else setOpenId(r.contract.id) }} />
      <TemplateEditorModal open={!!editing} template={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); qc.invalidateQueries('contract-templates') }} />
      <ContractDetailModal id={openId} canEdit={canEdit} onClose={() => setOpenId(null)} onChanged={refresh} onSent={r => setSent(r)} />
      <SentLinkModal result={sent} onClose={() => setSent(null)} />
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={deleteTemplate}
        title={t('tpl_delete_title')} description={toDelete ? t('tpl_delete_desc', { name: toDelete.name }) : undefined} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
    </DashboardLayout>
  )
}
