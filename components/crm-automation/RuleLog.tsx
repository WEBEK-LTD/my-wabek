// Execution log of one automation rule (one row per run, one line per action).
import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { useInfiniteQuery } from 'react-query'
import axios from 'axios'
import { ClipboardDocumentListIcon, CheckCircleIcon, XCircleIcon, MinusCircleIcon } from '@heroicons/react/24/outline'
import { Badge, Button, EmptyState, Modal, Skeleton, Tabs } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm-automation/rules'
import { autoErrorText, autoRetry, STATUS_TONE, useAutoT } from './shared'

type K = keyof typeof dict.en
interface Run {
  id: string; trigger: string; status: 'success' | 'partial' | 'failed' | 'skipped'; created_at: string; error: string | null
  detail: { type: string; ok: boolean; code?: string; info?: string }[]
  deal_id: string | null; contact_id: string | null; task_id: string | null; deal_title: string | null; contact_label: string | null
}

export function outcomeText(t: (k: K, v?: Record<string, string | number>) => string, code: string | undefined, info?: string) {
  if (!code) return t('oc_ok')
  const key = `oc_${code}` as K
  return (dict.en as Record<string, string>)[key] ? t(key, { info: info || '' }) : t('oc_error')
}

export function RuleLog({ rule, onClose }: { rule: { id: string; name: string } | null; onClose: () => void }) {
  const { t, fmtDateTime, fmtRelative } = useT(dict)
  const { t: tc } = useAutoT()
  const [status, setStatus] = useState('default')
  useEffect(() => { if (rule) setStatus('default') }, [rule])
  const q = useInfiniteQuery<{ runs: Run[] }>(['crm-automation', 'runs', rule?.id, status],
    ({ pageParam }) => axios.get(`/api/crm/automation/rules/${rule!.id}`, { params: { ...(status !== 'default' ? { status } : {}), ...(pageParam ? { before: pageParam } : {}) } }).then(r => r.data),
    { enabled: !!rule, retry: autoRetry, getNextPageParam: last => (last.runs.length === 50 ? last.runs[last.runs.length - 1].created_at : undefined) })
  const runs = (q.data?.pages || []).flatMap(p => p.runs)

  return (
    <Modal open={!!rule} onClose={onClose} size="lg" icon={ClipboardDocumentListIcon} title={t('log_title')} description={rule ? t('log_desc', { name: rule.name }) : undefined}
      footer={<Button variant="secondary" onClick={onClose}>{tc('close')}</Button>}>
      <div className="flex flex-col gap-4">
        <Tabs variant="pills" size="sm" value={status} onChange={setStatus} tabs={[
          { id: 'default', label: t('filter_all') }, { id: 'failed', label: tc('run_failed') }, { id: 'partial', label: tc('run_partial') }, { id: 'skipped', label: t('filter_skipped') },
        ]} />
        {q.isLoading ? (
          <div className="flex flex-col gap-3" aria-busy="true" aria-label={tc('loading')}>{[0, 1, 2].map(i => <Skeleton key={i} className="h-16" />)}</div>
        ) : q.isError ? (
          <LoadError size="sm" title={t('log_load_failed')} description={autoErrorText(q.error, tc)} onRetry={() => q.refetch()} />
        ) : !runs.length ? (
          <EmptyState size="sm" icon={ClipboardDocumentListIcon} title={status === 'default' ? t('log_empty') : t('log_empty_filtered')} />
        ) : (
          <ol className="flex flex-col divide-y divide-line-soft rounded-card border border-line-soft">
            {runs.map(r => (
              <li key={r.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={STATUS_TONE[r.status]} size="sm" dot>{tc(`run_${r.status}` as 'run_success')}</Badge>
                  <time className="text-xs text-muted" dateTime={r.created_at} title={fmtDateTime(r.created_at)}>{fmtRelative(r.created_at)}</time>
                  <span className="flex-1" />
                  {r.deal_id && <Link href={`/dashboard/crm/deals?deal=${r.deal_id}`} className="max-w-[220px] truncate text-xs text-link hover:text-link-hover" dir="auto">{t('subject_deal')}: {r.deal_title || '—'}</Link>}
                  {!r.deal_id && r.contact_id && <Link href={`/dashboard/crm/contacts/${r.contact_id}`} className="max-w-[220px] truncate text-xs text-link hover:text-link-hover" dir="auto">{t('subject_contact')}: {r.contact_label || '—'}</Link>}
                  {r.task_id && <Link href={`/dashboard/crm/tasks?task=${r.task_id}`} className="text-xs text-link hover:text-link-hover">{t('subject_task')}</Link>}
                </div>
                {r.status === 'skipped' ? (
                  <p className="text-xs text-muted">{outcomeText(t, r.error || 'conditions')}</p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {r.detail.map((d, i) => (
                      <li key={i} className="flex items-start gap-2 text-[13px]">
                        {d.ok ? (d.code === 'unchanged' ? <MinusCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /> : <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />)
                          : <XCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />}
                        <span className="text-ink">{t(`action_${d.type}` as K)}</span>
                        <span className="text-muted">· {d.ok && d.code !== 'unchanged' ? t('oc_ok') : outcomeText(t, d.code, d.info)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        )}
        {q.hasNextPage && <Button variant="secondary" size="sm" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{tc('load_more')}</Button>}
      </div>
    </Modal>
  )
}
