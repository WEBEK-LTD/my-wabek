// CRM → Industry templates (#46): one-click setup packs with a preview.
import { useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { ArrowPathIcon, CheckBadgeIcon, ExclamationTriangleIcon, LockClosedIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui'
import { PackIcon } from '@/components/onboarding/PackIcon'
import { PackPreview } from '@/components/onboarding/PackPreview'
import { LifecycleWording } from '@/components/onboarding/LifecycleWording'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/onboarding/templates'
import type { PackSummary } from '@/lib/onboarding/packs'
import type { PackId, PackLang } from '@/lib/onboarding/packs/types'

type Key = keyof typeof messages.en
interface ListResponse { migrated: boolean; allowed: boolean; packs: (PackSummary & { install: { status: string } | null })[] }

const COUNT_KEYS = ['pipelines', 'stages', 'fields', 'quick_replies', 'message_templates', 'automations', 'services', 'articles'] as const

export default function IndustryTemplatesPage() {
  const { t, lang, fmtNumber } = useT(messages)
  const { me, isOwner, can } = usePermissions()
  const canManage = isOwner || (me as { member_role?: string } | null)?.member_role === 'admin'
  const uiLang: PackLang = lang === 'ar' || lang === 'fr' || lang === 'tr' ? lang : 'en'
  const [open, setOpen] = useState<PackId | null>(null)
  const q = useQuery<ListResponse>(['onboarding-templates', uiLang], () => axios.get('/api/onboarding/templates', { params: { lang: uiLang } }).then(r => r.data), { retry: false })

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-5">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')} />
        {q.isLoading ? (
          <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-52 rounded-panel" />)}</div>
        ) : q.isError || !q.data ? (
          <EmptyState variant="card" icon={ExclamationTriangleIcon} title={t('load_error')} action={<Button variant="secondary" icon={ArrowPathIcon} onClick={() => q.refetch()}>{t('retry')}</Button>} />
        ) : !q.data.migrated ? (
          <EmptyState variant="card" icon={WrenchScrewdriverIcon} title={t('not_migrated_t')} description={t('not_migrated_d')} />
        ) : !q.data.allowed ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={t('locked_t')} description={t('locked_d')} action={<Button href="/dashboard/billing">{t('upgrade')}</Button>} />
        ) : (
          <ul className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
            {q.data.packs.map(p => {
              const installed = p.install?.status === 'installed'
              const counts = COUNT_KEYS.filter(k => p.counts[k] > 0)
              return (
                <Card as="li" key={p.id} padding="none" interactive className="group relative flex flex-col overflow-hidden">
                  <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ background: p.accent }} />
                  <button type="button" onClick={() => setOpen(p.id as PackId)} className="flex flex-1 flex-col gap-3 p-5 text-start focus-visible:outline-none">
                    <div className="flex items-start gap-3">
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl" style={{ background: `${p.accent}1F`, color: p.accent }}>
                        <PackIcon name={p.icon} className="h-6 w-6" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 className="text-[15px] font-bold text-ink">{p.name}</h2>
                        {installed && <Badge size="sm" tone="success" icon={CheckBadgeIcon} className="mt-1">{t('installed')}</Badge>}
                      </div>
                    </div>
                    <p className="line-clamp-3 text-[13px] leading-relaxed text-body">{p.description}</p>
                    <ul className="mt-auto flex flex-wrap gap-1.5">
                      {counts.map(k => (
                        <li key={k} className="rounded-full bg-surface-2 px-2 py-0.5 text-[11.5px] text-muted">{t(`c_${k}` as Key, { n: fmtNumber(p.counts[k]) })}</li>
                      ))}
                    </ul>
                  </button>
                  <div className="flex items-center justify-end border-t border-line-soft px-5 py-3">
                    <Button size="sm" variant={installed ? 'secondary' : 'dark'} onClick={() => setOpen(p.id as PackId)}>{installed ? t('view') : t('preview')}</Button>
                  </div>
                </Card>
              )
            })}
          </ul>
        )}
        {q.data?.migrated && <LifecycleWording canEdit={can('crm', 'edit')} />}
      </div>
      <PackPreview packId={open} open={!!open} onClose={() => setOpen(null)} canManage={canManage} defaultLang={uiLang} />
    </DashboardLayout>
  )
}
