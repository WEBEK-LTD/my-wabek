// CRM → Website lead capture → one form: builder + submissions (id = "new" to create).
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import { DocumentTextIcon, InboxArrowDownIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Card, EmptyState, PageHeader, Skeleton, Tabs } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/lead-capture/forms'
import common from '@/locales/dashboard/lead-capture/common'
import { LeadCaptureGate, LockedPanel, ViewOnlyNotice, type LeadForm } from '@/components/lead-capture/shared'
import FormBuilder from '@/components/lead-capture/FormBuilder'
import Submissions from '@/components/lead-capture/Submissions'

export default function LeadFormPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const isNew = id === 'new'
  const canEdit = usePermissions().can('lead_capture', 'edit')
  const tab = router.query.tab === 'submissions' && !isNew ? 'submissions' : 'build'
  const setTab = (v: string) => router.replace({ query: { ...router.query, tab: v } }, undefined, { shallow: true })
  const q = useQuery<{ form: LeadForm }>(['lead-form', id], () => axios.get(`/api/lead-capture/forms/${id}`).then(r => r.data), { enabled: !!id && !isNew, retry: false })
  const form = q.data?.form || null
  const back = { href: '/dashboard/lead-capture', label: t('back') }

  return (
    <DashboardLayout title={form?.name || (isNew ? t('new_title') : tc('page_title'))}>
      <LeadCaptureGate>
        {o => {
          if (!o.plan.features.allow_lead_forms) return <LockedPanel title={tc('locked_forms')} />
          if (!id || (!isNew && q.isLoading)) return <div className="flex flex-col gap-6" aria-busy="true"><Skeleton className="h-10 w-72" /><Card><Skeleton lines={10} /></Card></div>
          if (!isNew && q.isError) {
            const status = (q.error as { response?: { status?: number } })?.response?.status
            return status === 404
              ? <EmptyState variant="card" icon={DocumentTextIcon} title={tc('err_not_found')} action={undefined} />
              : <Card><LoadError onRetry={() => q.refetch()} /></Card>
          }
          if (isNew && !canEdit) return <Card><EmptyState icon={WrenchScrewdriverIcon} title={tc('view_only')} /></Card>
          return (
            <div className="flex flex-col gap-6">
              <PageHeader back={back} eyebrow={tc('title')} title={form?.name || t('new_title')}
                actions={form ? <Badge tone={form.is_active ? 'success' : 'neutral'} dot>{form.is_active ? t('active') : t('paused')}</Badge> : undefined}>
                {form && (
                  <Tabs idPrefix="lead-form" value={tab} onChange={setTab} aria-label={form.name}
                    tabs={[
                      { id: 'build', label: t('tab_build'), icon: WrenchScrewdriverIcon },
                      { id: 'submissions', label: t('tab_submissions'), icon: InboxArrowDownIcon, count: fmtNumber(form.submissions_count) },
                    ]} />
                )}
              </PageHeader>
              {!canEdit && tab === 'build' && <ViewOnlyNotice />}
              {tab === 'submissions' && form ? <Submissions form={form} /> : <FormBuilder key={form?.id || 'new'} overview={o} form={form} canEdit={canEdit} />}
            </div>
          )
        }}
      </LeadCaptureGate>
    </DashboardLayout>
  )
}
