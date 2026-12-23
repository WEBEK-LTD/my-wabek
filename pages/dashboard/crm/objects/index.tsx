// CRM › Custom objects (roadmap #97): the account's object types.
import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import { CubeTransparentIcon, LockClosedIcon, PlusIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { SchemaEditor, type ObjectType } from '@/components/insights/objects/SchemaEditor'
import { iconFor } from '@/components/insights/objects/icons'
import { insErrorText, useAreaAccess, useInsT } from '@/components/insights/shared'
import { errorBody } from '@/components/campaigns/shared'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/insights/objects'

export default function ObjectsPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: ti } = useInsT()
  const router = useRouter()
  const qc = useQueryClient()
  const access = useAreaAccess('b2b')
  const [open, setOpen] = useState(false)
  const q = useQuery<{ types: ObjectType[]; max: number }>('crm-objects', () => axios.get('/api/crm/objects').then(r => r.data), { retry: false })
  const types = q.data?.types || []
  const planLocked = (errorBody(q.error) as { code?: string } | undefined)?.code === 'plan_feature'
  const atLimit = !!q.data && q.data.max >= 0 && types.length >= q.data.max
  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('desc')}
          actions={access.canEdit && !planLocked && types.length > 0 ? <Button icon={PlusIcon} disabled={atLimit} onClick={() => setOpen(true)}>{t('new_object')}</Button> : undefined} />
        {!access.canEdit && <Notice tone="info" icon={LockClosedIcon}>{ti('view_only')}</Notice>}
        {q.isLoading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">{[0, 1, 2].map(i => <Card key={i}><Skeleton className="h-10 w-10 rounded-xl" /><Skeleton className="mt-4 h-4 w-1/2" /><Skeleton className="mt-2 h-3 w-1/3" /></Card>)}</div>
        ) : planLocked ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={ti('locked_title')} description={ti('locked_desc')} action={<Link href="/dashboard/billing"><Button>{ti('upgrade')}</Button></Link>} />
        ) : q.isError ? (
          <Card><LoadError title={t('load_failed')} description={insErrorText(q.error, ti)} onRetry={() => q.refetch()} /></Card>
        ) : types.length === 0 ? (
          <EmptyState variant="card" icon={CubeTransparentIcon} title={t('empty_title')} description={t('empty_desc')}
            action={access.canEdit ? <Button icon={PlusIcon} onClick={() => setOpen(true)}>{t('new_object')}</Button> : undefined} />
        ) : (
          <>
            {q.data && q.data.max >= 0 && <p className="text-xs tabular text-muted">{t('usage', { n: fmtNumber(types.length), max: fmtNumber(q.data.max) })}</p>}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {types.map(x => {
                const Icon = iconFor(x.icon)
                return (
                  <Link key={x.id} href={`/dashboard/crm/objects/${x.key}`} className="group block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal">
                    <Card interactive className="h-full">
                      <div className="flex items-start gap-3">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-ink group-hover:text-link" dir="auto">{x.label_plural}</p>
                          <p className="truncate text-xs text-muted" dir="ltr">{x.key}</p>
                        </div>
                        <Badge size="sm">{t('records_count', { n: fmtNumber(x.records_count || 0) })}</Badge>
                      </div>
                      {x.description && <p className="mt-3 line-clamp-2 text-sm text-body" dir="auto">{x.description}</p>}
                      <p className="mt-3 truncate text-xs text-muted" dir="auto">{x.fields.slice(0, 5).map(f => f.label).join(' · ')}{x.fields.length > 5 ? ' …' : ''}</p>
                    </Card>
                  </Link>
                )
              })}
            </div>
          </>
        )}
      </div>
      <SchemaEditor open={open} onClose={() => setOpen(false)} type={null} takenKeys={types.map(x => x.key)} onSaved={x => { qc.invalidateQueries('crm-objects'); router.push(`/dashboard/crm/objects/${x.key}`) }} />
    </DashboardLayout>
  )
}
