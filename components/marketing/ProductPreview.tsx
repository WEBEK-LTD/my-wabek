import React from 'react'
import { LockClosedIcon } from '@heroicons/react/24/solid'
import { AreaChart, AvatarGroup, Badge, ProgressBar } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/marketing'

// Illustrative campaign used in the landing preview (labelled as such on screen).
const FUNNEL = [
  { key: 'mk_preview_sent', value: 8240, pct: 74 },
  { key: 'mk_preview_delivered', value: 8102, pct: 73 },
  { key: 'mk_preview_read', value: 6912, pct: 62 },
  { key: 'mk_preview_replies', value: 1304, pct: 18 },
] as const
const HOURS = ['09:00', '11:00', '13:00', '15:00', '17:00', '19:00', '21:00']
const SENT = [420, 1540, 1520, 1430, 1340, 1320, 670]
const READ = [180, 1130, 1300, 1270, 1190, 1190, 650]

/**
 * ProductPreview — a campaign screen built from UI-kit components, shown at the
 * bottom of the landing hero. Figures are illustrative and marked as such.
 */
export function ProductPreview() {
  const { t, fmtNumber: fmt } = useT(messages)
  return (
    <section aria-label={t('mk_preview_label')} className="relative mx-auto max-w-[1160px] px-4 pt-14 sm:px-8 sm:pt-[70px]">
      <div className="rounded-t-hero border border-b-0 border-white/[0.14] bg-white/[0.06] p-2.5 pb-0 sm:p-3.5 sm:pb-0">
        <div className="flex min-h-[380px] flex-col gap-4 rounded-t-[18px] bg-canvas p-4 text-ink sm:gap-[18px] sm:p-6">
          {/* window bar: traffic lights, address pill, teammates */}
          <div aria-hidden="true" className="flex items-center gap-3" dir="ltr">
            <div className="flex shrink-0 gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
            </div>
            <div className="mx-auto flex h-7 min-w-0 max-w-[340px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-surface-3 px-3 text-[11px] text-muted">
              <LockClosedIcon className="h-3 w-3 shrink-0" />
              <span className="truncate">/campaigns/winter-sale</span>
            </div>
            <div className="hidden shrink-0 sm:block">
              <AvatarGroup size="xs" people={[{ name: 'Sara', src: '/brand/avatars/sara.svg' }, { name: 'Karim', src: '/brand/avatars/karim.svg' }]} />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-lg font-semibold sm:text-xl">{t('mk_preview_campaign')}</span>
              <span className="text-[13px] text-muted">{t('mk_preview_meta')}</span>
            </div>
            <Badge tone="brand" dot pulse>{t('mk_preview_status')}</Badge>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {FUNNEL.map(f => (
              <div key={f.key} className="flex flex-col gap-2.5 rounded-2xl border border-line bg-surface p-4 shadow-card">
                <span className="text-xs text-muted">{t(f.key)}</span>
                <span className="tabular text-2xl font-semibold sm:text-[26px]" dir="ltr">{fmt(f.value)}</span>
                <ProgressBar value={f.pct} size="sm" aria-label={`${t(f.key)} ${f.pct}%`} />
              </div>
            ))}
          </div>

          <div className="rounded-2xl border border-line bg-surface p-3 sm:p-4">
            <AreaChart
              height={170}
              labels={HOURS}
              showYAxis={false}
              gridLines={3}
              ariaLabel={t('mk_preview_chart')}
              series={[
                { name: t('mk_preview_sent'), data: SENT },
                { name: t('mk_preview_read'), data: READ, color: '#8BE07A' },
              ]}
            />
          </div>
          <span className="text-xs text-muted">{t('mk_illustrative')}</span>
        </div>
      </div>
    </section>
  )
}

export default ProductPreview
