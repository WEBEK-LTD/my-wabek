import React, { forwardRef } from 'react'
import { CalendarDaysIcon, UserIcon } from '@heroicons/react/24/outline'
import { Avatar, Badge, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import type { CrmDeal, CrmStage } from '@/lib/crm/types'
import { effectiveProbability } from '@/lib/crm/logic'
import { contactLabel } from '@/lib/channels/phone-display'
import { useMoney, isOverdue, dateOnly } from './format'
import { SampleBadge } from '@/components/onboarding/SampleBadge'

export interface DealCardProps extends React.HTMLAttributes<HTMLDivElement> {
  deal: CrmDeal
  stage?: Pick<CrmStage, 'probability' | 'name' | 'color'> | null
  /** Placeholder in the drop position while dragging. */
  ghost?: boolean
  /** Picked up with the keyboard. */
  lifted?: boolean
  /** Floating copy under the pointer. */
  overlay?: boolean
}

/** One deal on the board (also used for the floating drag preview). */
export const DealCard = forwardRef<HTMLDivElement, DealCardProps>(function DealCard(
  { deal, stage, ghost, lifted, overlay, className, ...rest }, ref,
) {
  const { t, fmtDate } = useT(messages)
  const { money } = useMoney()
  const overdue = isOverdue(deal.expected_close_date, deal.status)
  const prob = effectiveProbability(deal, stage)
  const contactName = contactLabel(deal.contact) || null
  const owner = deal.owner_member?.name || deal.owner_member?.email || null

  return (
    <div
      ref={ref}
      {...rest}
      className={cn(
        'group relative select-none rounded-[14px] border bg-surface p-3.5 text-start shadow-card outline-none transition-[box-shadow,border-color,opacity,transform] duration-150',
        'focus-visible:border-brand-teal focus-visible:shadow-ring',
        ghost ? 'border-dashed border-brand-teal/60 bg-chip/40 opacity-60 shadow-none' : 'border-line hover:border-line-strong hover:shadow-card-hover',
        lifted && 'z-10 -rotate-1 scale-[1.02] border-brand-teal shadow-dropdown ring-2 ring-brand-teal/40',
        overlay && 'pointer-events-none rotate-2 border-brand-teal shadow-dropdown',
        deal.status !== 'open' && !ghost && 'bg-surface-2',
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <p className="line-clamp-2 min-w-0 flex-1 text-[13.5px] font-semibold leading-snug text-ink" dir="auto">{deal.title}</p>
        {deal.is_sample && <SampleBadge />}
        {deal.status === 'won' && <Badge tone="success" size="sm">{t('status_won')}</Badge>}
        {deal.status === 'lost' && <Badge tone="danger" size="sm">{t('status_lost')}</Badge>}
      </div>

      {contactName && (
        <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-muted">
          <UserIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate" dir="auto">{contactName}</span>
        </p>
      )}

      <p className="tabular mt-2.5 text-[15px] font-bold text-ink" dir="ltr" style={{ textAlign: 'start' }}>
        <bdi>{money(deal.value, deal.currency)}</bdi>
      </p>

      <div className="mt-2.5 flex items-center gap-1.5">
        {owner ? <Avatar name={owner} size="xs" /> : (
          <span className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-line-strong text-muted" title={t('unassigned')}>
            <UserIcon className="h-3 w-3" aria-hidden="true" />
          </span>
        )}
        {deal.expected_close_date && (
          <span className={cn('tabular inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium',
            overdue ? 'bg-danger-bg text-danger' : 'bg-surface-3 text-body')}>
            <CalendarDaysIcon className="h-3 w-3" aria-hidden="true" />
            {overdue ? t('overdue') : fmtDate(dateOnly(deal.expected_close_date))}
          </span>
        )}
        <span className="tabular ms-auto rounded-full bg-chip px-2 py-0.5 text-[11px] font-semibold text-chip-ink" title={t('th_probability')}>
          {t('pct', { n: prob })}
        </span>
      </div>
    </div>
  )
})
