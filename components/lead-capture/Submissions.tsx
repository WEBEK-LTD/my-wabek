// Submissions of one lead form (newest first, paged).
import Link from 'next/link'
import { useInfiniteQuery } from 'react-query'
import axios from 'axios'
import { ArrowTopRightOnSquareIcon, CheckBadgeIcon, FunnelIcon, InboxArrowDownIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, EmptyState, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/lead-capture/forms'
import type { LeadForm } from './shared'

interface Submission {
  id: string; contact_id: string | null; deal_id: string | null; data: Record<string, string | boolean>; utm: Record<string, string>
  page_url: string | null; referrer: string | null; consent: boolean; welcome_status: 'none' | 'sent' | 'failed' | 'skipped'; created_at: string
  contact?: { id: string; name: string | null; phone: string } | null
}
interface Page { submissions: Submission[]; next_before: string | null }

const WELCOME_TONE = { sent: 'success', failed: 'danger', skipped: 'warning', none: 'neutral' } as const

export default function Submissions({ form }: { form: LeadForm }) {
  const { t, fmtDateTime } = useT(messages)
  const q = useInfiniteQuery<Page>(['lead-form-subs', form.id], ({ pageParam }) =>
    axios.get(`/api/lead-capture/forms/${form.id}/submissions`, { params: { before: pageParam || undefined } }).then(r => r.data), {
    getNextPageParam: last => last.next_before || undefined, retry: 1,
  })
  const rows = (q.data?.pages || []).flatMap(p => p.submissions)
  const label = (key: string) => form.fields.find(f => f.key === key)?.label || key
  const phoneKey = form.fields.find(f => f.map === 'phone')?.key
  const nameKey = form.fields.find(f => f.map === 'name')?.key
  const valueText = (v: string | boolean) => (typeof v === 'boolean' ? (v ? t('yes') : t('no')) : v)

  if (q.isLoading) return <Card><Skeleton lines={6} /></Card>
  if (q.isError) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  if (!rows.length) {
    return (
      <div className="flex flex-col gap-3">
        {!form.is_active && <p role="note" className="rounded-panel border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-ink">{t('sub_inactive')}</p>}
        <EmptyState variant="card" icon={InboxArrowDownIcon} title={t('sub_empty_title')} description={t('sub_empty_desc')} />
      </div>
    )
  }
  return (
    <Card padding="none">
      <ul className="divide-y divide-line-soft">
        {rows.map(s => {
          const name = s.contact?.name || (nameKey ? String(s.data[nameKey] || '') : '')
          const phone = s.contact?.phone || (phoneKey ? String(s.data[phoneKey] || '') : '')
          const answers = Object.entries(s.data).filter(([k]) => k !== phoneKey && k !== nameKey)
          const source = s.utm?.utm_source || s.utm?.referrer || null
          return (
            <li key={s.id} className="grid gap-3 px-5 py-4 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)_auto] lg:gap-6">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">{name || <span dir="ltr">+{phone}</span>}</p>
                {name && phone && <p dir="ltr" className="text-start text-[13px] text-muted">+{phone}</p>}
                <p className="mt-1 text-xs text-muted">{fmtDateTime(s.created_at)}</p>
              </div>
              <dl className="grid min-w-0 gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-2">
                {answers.map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-xs text-muted">{label(k)}</dt>
                    <dd dir="auto" className="whitespace-pre-wrap break-words text-ink">{valueText(v)}</dd>
                  </div>
                ))}
                <div className="min-w-0">
                  <dt className="text-xs text-muted">{t('col_source')}</dt>
                  <dd className="truncate text-ink" dir="ltr">{source || t('direct')}{s.utm?.utm_campaign ? ` · ${s.utm.utm_campaign}` : ''}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap items-start gap-1.5 lg:max-w-[220px] lg:flex-col lg:items-end">
                {s.contact_id
                  ? <Link href={`/dashboard/contacts/${s.contact_id}`} className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand-teal hover:underline">
                      {t('open_contact')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
                    </Link>
                  : <Badge size="sm" tone="warning">{t('no_contact')}</Badge>}
                {s.deal_id && <Badge size="sm" tone="brand" icon={FunnelIcon}>{t('deal_created')}</Badge>}
                {s.consent && <Badge size="sm" tone="info" icon={CheckBadgeIcon}>{t('consented')}</Badge>}
                {s.welcome_status !== 'none' && <Badge size="sm" tone={WELCOME_TONE[s.welcome_status]}>{t('col_welcome')}: {t(`welcome_${s.welcome_status}` as 'welcome_sent')}</Badge>}
              </div>
            </li>
          )
        })}
      </ul>
      {q.hasNextPage && (
        <div className="border-t border-line-soft p-4 text-center">
          <Button variant="secondary" size="sm" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>{t('load_more')}</Button>
        </div>
      )}
    </Card>
  )
}
