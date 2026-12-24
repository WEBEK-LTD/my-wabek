import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { AcademicCapIcon, ArrowTopRightOnSquareIcon, CheckBadgeIcon, NoSymbolIcon, PlusIcon, ShieldCheckIcon } from '@heroicons/react/24/outline'
import AdminLayout from '@/components/layout/AdminLayout'
import { Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, Field, Input, PageHeader, Tabs } from '@/components/ui'
import { pgError } from '@/components/platform-growth/shared'
import { LoadError } from '@/components/analytics/LoadError'
import { AdminCourseEditor } from '@/components/platform-growth/academy/AdminCourseEditor'
import { useT } from '@/lib/i18n-local'
import { pickText, type LangText } from '@/lib/platform-growth/academy/core'
import messages from '@/locales/admin/platform-growth-academy'

interface CourseRow {
  id: string; slug: string; title: LangText; is_published: boolean; is_certification: boolean; audience: string
  lessons: number; questions: number; learners: number; passed: number; updated_at: string
}
interface CertRow { id: string; serial: string; holder_name: string; company: string | null; email: string | null; issued_at: string; revoked_at: string | null; verify_url: string }

export default function AdminAcademyPage() {
  const { t, lang } = useT(messages)
  const [tab, setTab] = useState<'courses' | 'certificates'>('courses')
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  // A new course keeps its editor (and the open lesson) when its first save gives it an id.
  const [editorKey, setEditorKey] = useState('')
  const open = (id: string | 'new') => { setEditorKey(id); setEditing(id) }

  return (
    <AdminLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={editing === 'new' ? t('new_course') : t('title')} description={editing ? undefined : t('description')}
          actions={!editing && tab === 'courses' ? <Button icon={PlusIcon} onClick={() => open('new')}>{t('new_course')}</Button> : undefined}>
          {!editing && <Tabs value={tab} onChange={id => setTab(id as 'courses' | 'certificates')} tabs={[{ id: 'courses', label: t('tab_courses'), icon: AcademicCapIcon }, { id: 'certificates', label: t('tab_certificates'), icon: CheckBadgeIcon }]} />}
        </PageHeader>
        {editing ? (
          <AdminCourseEditor key={editorKey} courseId={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={id => setEditing(id)} />
        ) : tab === 'courses' ? <CoursesTable onEdit={open} lang={lang} /> : <CertificatesTable />}
      </div>
    </AdminLayout>
  )
}

function CoursesTable({ onEdit, lang }: { onEdit: (id: string) => void; lang: string }) {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const { data, isLoading, error, refetch } = useQuery<{ courses: CourseRow[] }>('admin-academy-courses', () => axios.get('/api/admin/academy/courses').then(r => r.data))
  if (error) return <LoadError onRetry={() => refetch()} description={pgError(error)} />
  return (
    <Card padding="none">
      <DataTable<CourseRow> rows={data?.courses} loading={isLoading} rowKey={c => c.id} minWidth={720} caption={t('tab_courses')} onRowClick={c => onEdit(c.id)}
        empty={<EmptyState icon={AcademicCapIcon} title={t('empty_title')} description={t('empty_desc')} />}
        columns={[
          { key: 'course', header: t('col_course'), cell: c => (
            <div className="min-w-0">
              <p className="truncate font-medium text-ink">{pickText(c.title, lang)}</p>
              <p dir="ltr" className="truncate text-start text-xs text-muted rtl:text-end">/{c.slug}</p>
            </div>
          ) },
          { key: 'status', header: t('col_status'), cell: c => (
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={c.is_published ? 'success' : 'neutral'} dot>{c.is_published ? t('published') : t('draft')}</Badge>
              {c.is_certification && <Badge tone="violet" icon={ShieldCheckIcon}>{t('certification')}</Badge>}
              {c.audience === 'resellers' && <Badge tone="info">{t('resellers')}</Badge>}
            </div>
          ) },
          { key: 'lessons', header: t('col_lessons'), align: 'end', hideBelow: 'md', cell: c => <span className="tabular">{fmtNumber(c.lessons)}</span> },
          { key: 'questions', header: t('col_questions'), align: 'end', hideBelow: 'md', cell: c => <span className="tabular">{fmtNumber(c.questions)}</span> },
          { key: 'learners', header: t('col_learners'), align: 'end', hideBelow: 'lg', cell: c => <span className="tabular">{fmtNumber(c.learners)}</span> },
          { key: 'passed', header: t('col_passed'), align: 'end', hideBelow: 'lg', cell: c => <span className="tabular text-success">{fmtNumber(c.passed)}</span> },
          { key: 'updated', header: t('col_updated'), hideBelow: 'lg', cell: c => <span className="whitespace-nowrap text-muted">{fmtDate(c.updated_at)}</span> },
          { key: 'edit', header: <span className="sr-only">{t('edit')}</span>, align: 'end', cell: c => <Button size="sm" variant="secondary" onClick={e => { e.stopPropagation(); onEdit(c.id) }}>{t('edit')}</Button> },
        ]} />
    </Card>
  )
}

function CertificatesTable() {
  const { t, fmtDate } = useT(messages)
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<{ certificates: CertRow[] }>('admin-academy-certs', () => axios.get('/api/admin/academy/certificates').then(r => r.data))
  const [revoke, setRevoke] = useState<CertRow | null>(null)
  const [reason, setReason] = useState('')
  const m = useMutation(() => axios.post(`/api/admin/academy/certificates/${revoke!.id}`, { action: 'revoke', reason }), {
    onSuccess: () => { toast.success(t('cert_revoked_ok')); setRevoke(null); setReason(''); qc.invalidateQueries('admin-academy-certs') },
    onError: (e: unknown) => void toast.error(pgError(e)),
  })
  if (error) return <LoadError onRetry={() => refetch()} description={pgError(error)} />
  return (
    <>
      <Card padding="none">
        <DataTable<CertRow> rows={data?.certificates} loading={isLoading} rowKey={c => c.id} minWidth={680} caption={t('tab_certificates')}
          empty={<EmptyState icon={CheckBadgeIcon} title={t('cert_empty')} description={t('cert_empty_desc')} />}
          columns={[
            { key: 'holder', header: t('cert_col_holder'), cell: c => (
              <div className="min-w-0">
                <p className="truncate font-medium text-ink"><bdi>{c.holder_name}</bdi></p>
                <p className="truncate text-xs text-muted"><bdi>{c.company || c.email || '—'}</bdi></p>
              </div>
            ) },
            { key: 'serial', header: t('cert_col_serial'), cell: c => <code dir="ltr" className="rounded-lg bg-surface-2 px-2 py-1 font-mono text-xs font-semibold text-ink">{c.serial}</code> },
            { key: 'issued', header: t('cert_col_issued'), hideBelow: 'md', cell: c => <span className="text-muted">{fmtDate(c.issued_at)}</span> },
            { key: 'status', header: t('cert_col_status'), cell: c => <Badge tone={c.revoked_at ? 'danger' : 'success'} dot>{c.revoked_at ? t('cert_revoked') : t('cert_valid')}</Badge> },
            { key: 'actions', header: <span className="sr-only">{t('cert_revoke')}</span>, align: 'end', cell: c => (
              <div className="flex justify-end gap-1">
                <Button size="icon-sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={c.verify_url} external aria-label={t('cert_open')} title={t('cert_open')} />
                {!c.revoked_at && <Button size="sm" variant="danger-soft" icon={NoSymbolIcon} onClick={() => setRevoke(c)}>{t('cert_revoke')}</Button>}
              </div>
            ) },
          ]} />
      </Card>
      <ConfirmDialog open={!!revoke} onClose={() => setRevoke(null)} onConfirm={() => m.mutate()} title={t('cert_revoke_title')} destructive loading={m.isLoading} confirmLabel={t('cert_revoke')}
        description={
          <div className="flex flex-col gap-3 text-start">
            <p>{t('cert_revoke_desc')}</p>
            <Field label={t('cert_reason')}><Input value={reason} maxLength={300} onChange={e => setReason(e.target.value)} /></Field>
          </div>
        } />
    </>
  )
}
