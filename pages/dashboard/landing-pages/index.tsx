// CRM → Landing pages & link-in-bio (#115): list, totals, new page from an industry template.
import { useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, BuildingStorefrontIcon, CursorArrowRaysIcon, DocumentPlusIcon, EyeIcon, LinkIcon, PlusIcon, ScissorsIcon,
  ShoppingBagIcon, HomeModernIcon, AcademicCapIcon, BriefcaseIcon, UserCircleIcon, UserPlusIcon, WindowIcon, ClipboardDocumentIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Skeleton, StatCard, Tabs, cn } from '@/components/ui'
import { GateFor, errorCode, useJourneyError } from '@/components/journeys/Gate'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/journeys/landing'
import common from '@/locales/dashboard/journeys/common'

interface Row { id: string; kind: 'landing' | 'bio'; published_kind?: 'landing' | 'bio' | null; slug: string; title: string; status: 'draft' | 'published' | 'unpublished'; views: number; clicks: number; leads: number; updated_at: string; theme: { color?: string } }
const TEMPLATES = [
  { id: 'restaurant', icon: BuildingStorefrontIcon }, { id: 'salon', icon: ScissorsIcon }, { id: 'retail', icon: ShoppingBagIcon }, { id: 'real_estate', icon: HomeModernIcon },
  { id: 'education', icon: AcademicCapIcon }, { id: 'services', icon: BriefcaseIcon }, { id: 'creator', icon: UserCircleIcon }, { id: 'blank', icon: DocumentPlusIcon },
] as const
const LANGS = ['en', 'ar', 'fr', 'tr'] as const

export default function LandingPagesPage() {
  const { t, fmtNumber, fmtRelative, lang } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useJourneyError()
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('journeys', 'edit')
  const [open, setOpen] = useState(false)
  const [tpl, setTpl] = useState<string>('restaurant')
  const [title, setTitle] = useState('')
  const [pageLang, setPageLang] = useState<string>(lang)
  const q = useQuery<{ pages: Row[]; base_url: string; access: { max: number } }>('landing-pages', () => axios.get('/api/landing-pages').then(r => r.data), { retry: false })
  const create = useMutation(() => axios.post('/api/landing-pages', { title: title.trim() || t(`tpl_${tpl}` as 'tpl_restaurant'), template: tpl === 'blank' ? undefined : tpl, language: pageLang }).then(r => r.data as { page: { id: string } }), {
    onSuccess: d => { qc.invalidateQueries('landing-pages'); router.push(`/dashboard/landing-pages/${d.page.id}`) },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const [toDelete, setToDelete] = useState<Row | null>(null)
  const remove = useMutation((r: Row) => axios.delete(`/api/landing-pages/${r.id}`), {
    onSuccess: () => { setToDelete(null); toast.success(t('deleted_ok')); return qc.invalidateQueries('landing-pages') },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const gated = q.isError && ['plan_feature', 'not_migrated'].includes(errorCode(q.error) || '')
  const rows = q.data?.pages || []
  const sum = (k: 'views' | 'clicks' | 'leads') => rows.reduce((s, r) => s + (r[k] || 0), 0)
  const views = sum('views'), leads = sum('leads')
  const kindOf = (r: Row) => (r.status === 'published' && r.published_kind) || r.kind
  const path = (r: Row) => `/${kindOf(r) === 'bio' ? 'bio' : 'p'}/${r.slug}`
  const url = (r: Row) => `${q.data?.base_url || ''}${path(r)}`
  const atLimit = !!q.data && q.data.access.max >= 0 && rows.length >= q.data.access.max
  const openNew = () => { setTpl('restaurant'); setTitle(''); setPageLang(lang); setOpen(true) }

  return (
    <DashboardLayout title={t('page_title')}>
      {gated ? <GateFor error={q.error} feature="landing" /> : (
        <div className="flex flex-col gap-6">
          <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
            actions={canEdit ? <Button icon={PlusIcon} onClick={openNew} disabled={atLimit} title={atLimit ? tc('err_plan_limit') : undefined}>{t('new_page')}</Button> : undefined} />
          {!q.isError && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard label={t('stat_pages')} value={fmtNumber(rows.length)} icon={WindowIcon} loading={q.isLoading}
                sub={q.data && q.data.access.max >= 0 ? t('of_plan', { n: fmtNumber(q.data.access.max) }) : undefined} />
              <StatCard label={t('stat_views')} value={fmtNumber(views)} icon={EyeIcon} loading={q.isLoading} />
              <StatCard label={t('stat_clicks')} value={fmtNumber(sum('clicks'))} icon={CursorArrowRaysIcon} loading={q.isLoading} />
              <StatCard label={t('stat_leads')} value={fmtNumber(leads)} icon={UserPlusIcon} loading={q.isLoading}
                sub={views ? t('conv_rate', { n: fmtNumber(Math.round((leads / views) * 1000) / 10) }) : undefined} subTone="success" />
            </div>
          )}
          {q.isLoading ? <Card><Skeleton lines={6} /></Card> : q.isError ? <GateFor error={q.error} feature="landing" onRetry={() => q.refetch()} /> : !rows.length ? (
            <EmptyState variant="card" icon={WindowIcon} title={t('empty_title')} description={t('empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={openNew}>{t('new_page')}</Button> : undefined} />
          ) : (
            <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {rows.map(r => (
                <li key={r.id}>
                  <Card padding="none" interactive className="flex h-full flex-col overflow-hidden">
                    <button type="button" onClick={() => router.push(`/dashboard/landing-pages/${r.id}`)} className="flex flex-1 flex-col text-start">
                      <div className="h-2" style={{ background: r.theme?.color || '#12B5BE' }} aria-hidden="true" />
                      <div className="flex flex-1 flex-col gap-3 p-5">
                        <div className="flex items-start gap-3">
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-chip-ink">{r.kind === 'bio' ? <LinkIcon className="h-5 w-5" aria-hidden="true" /> : <WindowIcon className="h-5 w-5" aria-hidden="true" />}</span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[15px] font-semibold text-ink" dir="auto">{r.title}</p>
                            <p className="truncate text-xs text-muted" dir="ltr">{path(r)}</p>
                          </div>
                          <Badge size="sm" dot tone={r.status === 'published' ? 'success' : 'neutral'}>{tc(`status_${r.status === 'published' ? 'published' : r.status === 'unpublished' ? 'unpublished' : 'draft'}`)}</Badge>
                        </div>
                        <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-line-soft pt-3">
                          <div><dt className="text-2xs text-muted">{t('views')}</dt><dd className="text-sm font-semibold tabular-nums text-ink">{fmtNumber(r.views)}</dd></div>
                          <div><dt className="text-2xs text-muted">{t('clicks')}</dt><dd className="text-sm font-semibold tabular-nums text-ink">{fmtNumber(r.clicks)}</dd></div>
                          <div><dt className="text-2xs text-muted">{t('leads')}</dt><dd className="text-sm font-semibold tabular-nums text-ink">{fmtNumber(r.leads)}</dd></div>
                        </dl>
                        <p className="text-2xs text-muted">{t('edited', { when: fmtRelative(r.updated_at) })}</p>
                      </div>
                    </button>
                    {(r.status === 'published' || canEdit) && (
                      <div className="flex items-center gap-1 border-t border-line-soft px-3 py-1.5">
                        {r.status === 'published' && <Button size="xs" variant="ghost" icon={ClipboardDocumentIcon} onClick={() => { navigator.clipboard?.writeText(url(r)); toast.success(tc('copied')) }}>{tc('copy')}</Button>}
                        {r.status === 'published' && <Button size="xs" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={url(r)} external>{t('open_page')}</Button>}
                        {canEdit && <Button size="xs" variant="ghost" className="ms-auto" icon={TrashIcon} onClick={() => setToDelete(r)}>{tc('delete')}</Button>}
                      </div>
                    )}
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) remove.mutate(toDelete) }} loading={remove.isLoading}
        title={t('delete_title', { name: toDelete?.title || '' })} description={t('delete_desc')} confirmLabel={t('delete_page')} cancelLabel={tc('cancel')} />
      <Modal open={open} onClose={() => setOpen(false)} size="lg" icon={WindowIcon} title={t('create_title')} description={t('create_desc')}
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{tc('cancel')}</Button><Button icon={PlusIcon} loading={create.isLoading} onClick={() => create.mutate()}>{tc('create')}</Button></>}>
        <div className="space-y-4">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={t('industry')}>
            {TEMPLATES.map(x => (
              <li key={x.id}>
                <button type="button" role="radio" aria-checked={tpl === x.id} onClick={() => setTpl(x.id)}
                  className={cn('flex h-full w-full flex-col items-center gap-2 rounded-xl border p-3 text-center transition', tpl === x.id ? 'border-brand-teal bg-chip/40 ring-2 ring-brand-teal/20' : 'border-line hover:bg-surface-2')}>
                  <x.icon className="h-6 w-6 text-ink" aria-hidden="true" />
                  <span className="text-xs font-medium text-ink">{t(`tpl_${x.id}`)}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">{t(`tpl_${tpl}_desc` as 'tpl_restaurant_desc')}</p>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
            <Field label={t('page_name')}><Input value={title} maxLength={120} dir="auto" placeholder={t(`tpl_${tpl}` as 'tpl_restaurant')} onChange={e => setTitle(e.target.value)} /></Field>
            <Field label={t('page_language')}>
              <Tabs variant="segmented" size="sm" value={pageLang} onChange={setPageLang} idPrefix="lp-lang" aria-label={t('page_language')} tabs={LANGS.map(l => ({ id: l, label: l.toUpperCase() }))} />
            </Field>
          </div>
        </div>
      </Modal>
    </DashboardLayout>
  )
}
