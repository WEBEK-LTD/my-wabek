// Insights › Segments: the 11 RFM segments with counts, revenue share and
// predicted value; each can open its customers, filter the contacts list or
// become a saved segment (campaign audience, lib/segments.ts rfm_segment).
import React, { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { MegaphoneIcon, UsersIcon } from '@heroicons/react/24/outline'
import { Button, Card, cn } from '@/components/ui'
import type { InsightRun } from '@/lib/insights/compute'
import type { RfmSegment } from '@/lib/insights/core'
import { CustomersTab } from './CustomersTab'
import { SegmentBadge, insErrorText, useInsT, useMoney } from './shared'
import { apiError } from '@/components/settings/Shared'

const ORDER: RfmSegment[] = ['champions', 'loyal', 'potential_loyalists', 'new_customers', 'promising', 'need_attention', 'about_to_sleep', 'at_risk', 'cant_lose', 'hibernating', 'lost']

export function SegmentsTab({ run, canEdit, churn }: { run: InsightRun; canEdit: boolean; churn: boolean }) {
  const { t, fmtNumber } = useInsT()
  const money = useMoney(run.currency)
  const qc = useQueryClient()
  const [open, setOpen] = useState<RfmSegment | null>(null)
  const total = run.stats.revenue_total || 0
  const audience = useMutation((seg: RfmSegment) => {
    const name = t('audience_name', { segment: t(`seg_${seg}`) })
    return axios.post('/api/segments', {
      name, description: t('audience_desc', { segment: t(`seg_${seg}`) }), operator: 'AND',
      conditions: [{ field: 'rfm_segment', operator: 'equals', value: seg }],
    }).then(() => name)
  }, {
    onSuccess: name => { toast.success(t('audience_created', { name })); qc.invalidateQueries('segments') },
    onError: (e: unknown) => { const full = (e as { response?: { data?: { code?: string } } })?.response?.data?.code === 'PLAN_LIMIT'
      toast.error(full ? apiError(e) : insErrorText(e, t)) },
  })
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {ORDER.map(seg => {
          const s = run.segments?.[seg]
          const count = s?.count || 0
          const share = total && s ? Math.round((s.revenue / total) * 100) : 0
          return (
            <Card key={seg} padding="sm" className={cn('flex flex-col gap-3 transition', open === seg && 'ring-2 ring-brand-teal/50', !count && 'opacity-70')}>
              <div className="flex items-start justify-between gap-2">
                <SegmentBadge segment={seg} />
                <span className="text-lg font-bold tabular text-ink">{fmtNumber(count)}</span>
              </div>
              <p className="text-sm text-body">{t(`segd_${seg}`)}</p>
              <dl className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-surface-2 px-2.5 py-2"><dt className="text-muted">{t('col_revenue')}</dt><dd className="mt-0.5 font-semibold tabular text-ink">{money(s?.revenue || 0, true)}{total ? <span className="ms-1 font-normal text-muted">· {fmtNumber(share)}%</span> : null}</dd></div>
                <div className="rounded-lg bg-surface-2 px-2.5 py-2"><dt className="text-muted">{t('col_value')}</dt><dd className="mt-0.5 font-semibold tabular text-ink">{money(s?.clv || 0, true)}</dd></div>
              </dl>
              <div className="mt-auto flex flex-wrap gap-2">
                <Button size="sm" variant={open === seg ? 'primary' : 'secondary'} icon={UsersIcon} disabled={!count} onClick={() => setOpen(open === seg ? null : seg)} aria-expanded={open === seg}>
                  {t('seg_customers', { n: fmtNumber(count) })}
                </Button>
                {canEdit && (
                  <Button size="sm" variant="ghost" icon={MegaphoneIcon} disabled={!count || audience.isLoading} onClick={() => audience.mutate(seg)}>{t('create_audience')}</Button>
                )}
                <Link href={`/dashboard/crm/contacts?rfm=${seg}`} className="inline-flex items-center px-1 text-xs font-medium text-link hover:underline">{t('view_contacts')}</Link>
              </div>
            </Card>
          )
        })}
      </div>
      {open && (
        <section aria-label={t(`seg_${open}`)} className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink"><SegmentBadge segment={open} /></h2>
          <CustomersTab mode="segment" segment={open} currency={run.currency} canEdit={canEdit} churn={churn} />
        </section>
      )}
    </div>
  )
}
