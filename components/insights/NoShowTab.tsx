// Insights › No-show risk (#95): the rule-based risk the appointments module
// already stores (lib/appointments/core.ts noShowRisk) — shown, not rebuilt.
import React from 'react'
import Link from 'next/link'
import { CalendarDaysIcon, CheckBadgeIcon, BanknotesIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, EmptyState } from '@/components/ui'
import { riskLevel } from '@/lib/appointments/core'
import { LEVEL_TONE, RiskMeter, contactLabel, useInsT } from './shared'

export interface NoShowRow {
  id: string; customer_name: string | null; customer_phone: string | null; starts_at: string; status: string
  risk_score: number; deposit_status: string; customer_confirmed_at: string | null
  service: { name: string } | { name: string }[] | null
}

export function NoShowTab({ rows }: { rows: NoShowRow[] }) {
  const { t, fmtDateTime, fmtNumber } = useInsT()
  if (!rows.length) {
    return <EmptyState variant="card" icon={CalendarDaysIcon} title={t('no_show_empty_title')} description={t('no_show_empty_desc')}
      action={<Link href="/dashboard/appointments"><Button variant="secondary">{t('open_appointments')}</Button></Link>} />
  }
  return (
    <Card padding="none">
      <div className="p-5 pb-3">
        <CardHeader title={t('no_show_title')} action={<Link href="/dashboard/appointments" className="whitespace-nowrap text-sm font-medium text-link">{t('open_appointments')}</Link>} />
        <p className="mt-1 text-sm text-muted">{t('no_show_desc')}</p>
      </div>
      <ul className="divide-y divide-line-soft">
        {rows.map(a => {
          const level = riskLevel(a.risk_score)
          const service = Array.isArray(a.service) ? a.service[0]?.name : a.service?.name
          return (
            <li key={a.id} className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:gap-4">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink" dir="auto">{contactLabel({ name: a.customer_name, phone: a.customer_phone })}</p>
                <p className="truncate text-xs text-muted">{fmtDateTime(a.starts_at)}{service ? ` · ${service}` : ''}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {a.customer_confirmed_at && <Badge tone="success" size="sm" icon={CheckBadgeIcon}>{t('confirmed')}</Badge>}
                {a.deposit_status === 'paid' && <Badge tone="info" size="sm" icon={BanknotesIcon}>{t('deposit_paid')}</Badge>}
              </div>
              <div className="w-full space-y-1 sm:w-40">
                <Badge tone={LEVEL_TONE[level]} size="sm"><span className="tabular">{fmtNumber(a.risk_score)}</span> · {t(`level_${level}`)}</Badge>
                <RiskMeter score={a.risk_score} />
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
