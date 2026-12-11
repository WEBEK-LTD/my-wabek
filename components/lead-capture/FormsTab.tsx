// Lead capture → Forms tab: the account's forms with usage against the plan.
import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ChatBubbleLeftEllipsisIcon, ClipboardDocumentIcon, DocumentTextIcon, EllipsisHorizontalIcon, FunnelIcon, InboxArrowDownIcon, PencilSquareIcon, PlusIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, Dropdown, EmptyState, Skeleton, Switch } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/lead-capture/forms'
import common from '@/locales/dashboard/lead-capture/common'
import { OVERVIEW_KEY, copyText, formCode, useErrText, type LeadForm, type Overview } from './shared'
import ExportDialog from './ExportDialog'

export const FORMS_KEY = 'lead-capture-forms'

export default function FormsTab({ overview, canEdit }: { overview: Overview; canEdit: boolean }) {
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useErrText()
  const qc = useQueryClient()
  const q = useQuery<{ forms: LeadForm[]; limit: number; active: number }>(FORMS_KEY, () => axios.get('/api/lead-capture/forms').then(r => r.data), { retry: 1 })
  const [toDelete, setToDelete] = useState<LeadForm | null>(null)
  const [exporting, setExporting] = useState(false)
  const pipelines = overview.pipelines || []

  const refresh = () => { qc.invalidateQueries(FORMS_KEY); qc.invalidateQueries(OVERVIEW_KEY) }
  const toggle = useMutation((f: LeadForm) => axios.put(`/api/lead-capture/forms/${f.id}`, { is_active: !f.is_active }).then(r => r.data), {
    onSuccess: d => { refresh(); toast.success(d.form.is_active ? t('toggled_on') : t('toggled_off')) },
    onError: (e: unknown) => void toast.error(errText(e, tc('save_failed'))),
  })
  const remove = useMutation((f: LeadForm) => axios.delete(`/api/lead-capture/forms/${f.id}`), {
    onSuccess: () => { refresh(); setToDelete(null); toast.success(t('deleted')) },
    onError: (e: unknown) => void toast.error(errText(e, tc('save_failed'))),
  })

  if (q.isLoading) return <Card><Skeleton lines={6} /></Card>
  if (q.isError || !q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  const { forms, limit, active } = q.data
  const full = limit >= 0 && active >= limit
  const newBtn = canEdit ? <Button href="/dashboard/lead-capture/forms/new" icon={PlusIcon} disabled={full}>{t('new_form')}</Button> : null

  if (!forms.length) {
    return <EmptyState variant="card" icon={DocumentTextIcon} title={t('empty_title')} description={t('empty_desc')} action={newBtn || undefined} />
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span className="font-medium text-ink">{limit < 0 ? t('usage_unlimited', { n: fmtNumber(active) }) : t('usage', { n: fmtNumber(active), max: fmtNumber(limit) })}</span>
          {full && <Badge tone="warning">{t('limit_reached')}</Badge>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" icon={ArrowDownTrayIcon} onClick={() => setExporting(true)}>{t('export_csv')}</Button>
          {newBtn}
        </div>
      </div>
      <ul className="grid gap-3 lg:grid-cols-2">
        {forms.map(f => {
          const pipeline = f.create_deal && f.pipeline_id ? pipelines.find(p => p.id === f.pipeline_id) : null
          return (
            <li key={f.id}>
              <Card padding="none" className="flex h-full flex-col">
                <div className="flex items-start gap-3 px-5 pb-3 pt-4">
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-teal/10 text-brand-teal"><DocumentTextIcon className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/dashboard/lead-capture/forms/${f.id}`} className="truncate text-[15px] font-semibold text-ink hover:text-brand-teal">{f.name}</Link>
                      <Badge tone={f.is_active ? 'success' : 'neutral'} dot size="sm">{f.is_active ? t('active') : t('paused')}</Badge>
                    </div>
                    <p className="mt-1 text-[13px] text-muted">
                      {f.last_submission_at ? t('last_at', { date: fmtDateTime(f.last_submission_at) }) : t('never')}
                    </p>
                  </div>
                  <Dropdown align="end" label={t('more', { name: f.name })}
                    trigger={<span className="flex h-9 w-9 items-center justify-center rounded-btn text-muted hover:bg-surface-2 hover:text-ink"><EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" /></span>}
                    items={[
                      ...(canEdit ? [{ label: t('edit'), icon: PencilSquareIcon, href: `/dashboard/lead-capture/forms/${f.id}` }] : []),
                      { label: t('view_submissions'), icon: InboxArrowDownIcon, href: `/dashboard/lead-capture/forms/${f.id}?tab=submissions` },
                      { label: t('copy_code'), icon: ClipboardDocumentIcon, onClick: async () => { if (await copyText(formCode(f.public_id))) toast.success(t('code_copied')); else toast.error(tc('copy_failed')) } },
                      ...(canEdit ? [{ label: t('delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setToDelete(f) }] : []),
                    ]} />
                </div>
                <div className="flex flex-wrap gap-1.5 px-5 pb-4">
                  <Badge size="sm" icon={InboxArrowDownIcon}>{t('submissions_n', { n: fmtNumber(f.submissions_count) })}</Badge>
                  <Badge size="sm">{t('fields_n', { n: fmtNumber(f.fields.length) })}</Badge>
                  {pipeline && <Badge size="sm" tone="brand" icon={FunnelIcon}>{t('deal_into', { pipeline: pipeline.name })}</Badge>}
                  {f.welcome_enabled && <Badge size="sm" tone="success" icon={ChatBubbleLeftEllipsisIcon}>{t('welcome_on')}</Badge>}
                </div>
                <div className="mt-auto flex items-center justify-between gap-3 border-t border-line-soft px-5 py-3">
                  {canEdit
                    ? <Switch size="sm" checked={f.is_active} disabled={toggle.isLoading || (!f.is_active && full)} onChange={() => toggle.mutate(f)} label={t('toggle_label')} />
                    : <span className="text-[13px] text-muted">{f.is_active ? t('active') : t('paused')}</span>}
                  <Button size="sm" variant="ghost" href={`/dashboard/lead-capture/forms/${f.id}?tab=submissions`}>{t('view_submissions')}</Button>
                </div>
              </Card>
            </li>
          )
        })}
      </ul>
      <ExportDialog open={exporting} onClose={() => setExporting(false)} forms={forms} />
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) remove.mutate(toDelete) }}
        title={t('delete_title')} description={t('delete_desc')} confirmLabel={t('delete')} loading={remove.isLoading} />
    </div>
  )
}
