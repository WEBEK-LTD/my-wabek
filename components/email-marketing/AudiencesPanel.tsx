// Audiences overview: RFM groups from orders + saved segments.
import { ArrowTopRightOnSquareIcon, ChartPieIcon, FunnelIcon } from '@heroicons/react/24/outline'
import { Button, Card, Skeleton, cn } from '@/components/ui'
import { SectionHeader } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/email-marketing'
import { RFM_BUCKETS } from '@/lib/email-marketing/rfm'
import { useAudienceOptions } from './AudiencePicker'
import { EmailLoadState } from './shared'

type Key = keyof typeof messages.en
const DOT: Record<string, string> = {
  champions: 'bg-success', loyal: 'bg-brand-teal', potential: 'bg-info', new: 'bg-violet', at_risk: 'bg-warning', hibernating: 'bg-line-strong', lost: 'bg-danger',
}

export function AudiencesPanel() {
  const { t, fmtNumber } = useT(messages)
  const q = useAudienceOptions()
  if (q.error) return <EmailLoadState error={q.error} onRetry={() => q.refetch()} notMigrated={t('err_not_migrated')} />
  const o = q.data
  const totalRfm = o ? Object.values(o.rfm).reduce((a, b) => a + b, 0) : 0

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Card padding="none">
        <SectionHeader title={t('aud_title')} subtitle={t('aud_sub')} icon={ChartPieIcon} />
        <div className="p-5 sm:p-6">
          {q.isLoading || !o ? <Skeleton lines={5} /> : (
            <>
              <p className="mb-4 text-sm text-body">{t('aud_with_email', { n: fmtNumber(o.with_email) })}</p>
              {totalRfm === 0 ? (
                <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">{t('aud_no_orders')}</p>
              ) : (
                <>
                  <div className="mb-5 flex h-2.5 w-full overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
                    {RFM_BUCKETS.map(b => o.rfm[b] ? <span key={b} className={cn('h-full', DOT[b])} style={{ width: `${(o.rfm[b] / totalRfm) * 100}%` }} /> : null)}
                  </div>
                  <ul className="grid gap-3 sm:grid-cols-2">
                    {RFM_BUCKETS.map(b => (
                      <li key={b} className="flex items-start gap-3 rounded-xl border border-line-soft bg-surface-2 px-4 py-3">
                        <span className={cn('mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full', DOT[b])} aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <p className="truncate text-sm font-semibold text-ink">{t(`rfm_${b}` as Key)}</p>
                            <p className="tabular text-sm font-semibold text-ink">{fmtNumber(o.rfm[b] || 0)}</p>
                          </div>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted">{t(`rfm_${b}_d` as Key)}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      </Card>
      <Card padding="none">
        <SectionHeader title={t('aud_segments')} subtitle={t('aud_segments_sub')} icon={FunnelIcon} tone="violet"
          action={<Button size="sm" variant="secondary" href="/dashboard/segments" iconEnd={ArrowTopRightOnSquareIcon}>{t('aud_manage_segments')}</Button>} />
        {q.isLoading || !o ? <div className="p-5"><Skeleton lines={4} /></div> : o.segments.length === 0 ? (
          <p className="px-5 py-6 text-sm text-muted sm:px-6">{t('aud_segments_empty')}</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {o.segments.map(s => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-5 py-3 sm:px-6">
                <span className="min-w-0 truncate text-sm font-medium text-ink" dir="auto">{s.name}</span>
                <span className="shrink-0 text-xs text-muted">{t('aud_contacts', { n: fmtNumber(s.contact_count || 0) })}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
