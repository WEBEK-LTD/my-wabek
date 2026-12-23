import { useState } from 'react'
import { useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BeakerIcon, BoltIcon, InformationCircleIcon, MagnifyingGlassIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, EmptyState, ProgressBar, Textarea } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/kb'

interface TestHit { id: string; title: string; snippet: string; score: number; coverage: number; used_by_ai: boolean; ai_text: string | null }
interface TestResult { ai_enabled: boolean; direct_answer_id: string | null; hits: TestHit[] }

export function TestPanel() {
  const { t, fmtNumber } = useT(messages)
  const [q, setQ] = useState('')
  const run = useMutation((question: string) => axios.post<TestResult>('/api/crm/kb/test', { q: question }).then(r => r.data), {
    onError: (e: unknown) => void toast.error(apiError(e)),
  })
  const res = run.data
  const top = res?.hits[0]?.score || 1

  return (
    <Card padding="none">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={BeakerIcon} title={t('test_title')} subtitle={t('test_desc')} />
      <form className="flex flex-col gap-3 px-5 pt-4 sm:flex-row sm:items-end sm:px-6" onSubmit={e => { e.preventDefault(); if (q.trim()) run.mutate(q.trim()) }}>
        <div className="min-w-0 flex-1"><Textarea rows={2} dir="auto" value={q} maxLength={1000} placeholder={t('test_ph')} aria-label={t('test_title')} onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (q.trim()) run.mutate(q.trim()) } }} /></div>
        <Button type="submit" icon={MagnifyingGlassIcon} loading={run.isLoading} disabled={!q.trim()} className="sm:mb-0.5">{t('test_run')}</Button>
      </form>
      <div className="px-5 pb-5 pt-4 sm:px-6">
        {res && !res.ai_enabled && (
          <p className="mb-3 flex items-start gap-2 rounded-card bg-warning-bg px-3 py-2 text-sm text-warning">
            <InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('test_ai_off')}
          </p>
        )}
        {res && res.hits.length === 0 && (
          <EmptyState size="sm" icon={MagnifyingGlassIcon} title={t('test_empty')} description={t('test_empty_desc')} />
        )}
        {res && res.hits.length > 0 && (
          <ol className="flex flex-col gap-3">
            {res.hits.map((h, i) => (
              <li key={h.id} className="rounded-card border border-line bg-surface-2/50 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chip text-xs font-semibold text-chip-ink tabular">{fmtNumber(i + 1)}</span>
                  <span className="min-w-0 flex-[1_1_60%] break-words font-semibold text-ink sm:flex-1" dir="auto">{h.title}</span>
                  {res.direct_answer_id === h.id && <Badge size="sm" tone="success" icon={BoltIcon}>{t('test_direct')}</Badge>}
                  {h.used_by_ai ? <Badge size="sm" tone="violet" icon={SparklesIcon}>{t('test_used')}</Badge> : <Badge size="sm" tone="neutral">{t('test_weak')}</Badge>}
                </div>
                <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-muted" dir="auto">{h.snippet}</p>
                {h.ai_text && (
                  <details className="mt-2 text-sm">
                    <summary className="cursor-pointer text-xs font-medium text-link">{t('test_ai_reads')}</summary>
                    <p className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-line-soft bg-surface px-3 py-2 leading-relaxed text-body" dir="auto">{h.ai_text}</p>
                  </details>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted">
                  <span className="shrink-0">{t('test_match')}</span>
                  <ProgressBar value={(h.score / top) * 100} size="xs" tone={h.used_by_ai ? 'brand' : 'warning'} className="w-32" aria-label={t('test_match')} />
                  <span className="tabular">{t('test_coverage', { n: fmtNumber(h.coverage) })}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </Card>
  )
}
