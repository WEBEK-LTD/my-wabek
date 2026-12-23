// AI insights of one contact: sentiment + buying intent, conversation summary
// with the suggested next step, and values found in the chat to accept.
// Used on the CRM contact profile and in the inbox customer panel.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, ArrowRightIcon, CheckIcon, ChevronDownIcon, DocumentTextIcon, PencilIcon, SparklesIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, Input, Skeleton, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { useTranslation } from '@/hooks/useTranslation'
import common from '@/locales/dashboard/ai-crm/common'
import { AiPlanLock, IntentBadge, SentimentBadge, aiOn, useAiErrorText, useAiSettings, type CommonKey } from './shared'

interface Summary { id: string; summary: string; next_step: string | null; key_points: string[]; trigger: 'manual' | 'auto' | 'api'; created_at: string }
interface Insight { sentiment: string | null; intent: string | null; intent_score: number | null; reasons: string[]; analyzed_at: string }
interface Suggestion { id: string; field_key: string; field_label: string | null; value: string; previous_value: string | null; confidence: number; evidence: string | null; status: string; created_at: string }

function Shell({ bare, compact, className, children }: { bare?: boolean; compact?: boolean; className?: string; children: React.ReactNode }) {
  if (bare) return <section className={cn('border-b border-line-soft px-5 py-4', className)}>{children}</section>
  return <Card className={className} padding={compact ? 'sm' : 'md'}>{children}</Card>
}

/** `bare` renders it as a plain section (inbox customer panel). */
export function ContactAiCard({ contactId, instanceId, canEdit, compact, bare, className, onAccepted }: { contactId: string; instanceId?: string | null; canEdit: boolean; compact?: boolean; bare?: boolean; className?: string
  /** A value found in the chat was saved on the contact. */
  onAccepted?: () => void
}) {
  const { t, fmtDateTime, fmtRelative } = useT(common)
  const { lang } = useTranslation()
  const errText = useAiErrorText()
  const qc = useQueryClient()
  const settings = useAiSettings()
  const d = settings.data
  const summaryOn = aiOn(d, 'summary')
  const insightsOn = aiOn(d, 'sentiment')
  const extractOn = aiOn(d, 'extraction')
  const [showOlder, setShowOlder] = useState(false)
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null)

  const summaries = useQuery<{ summaries: Summary[] }>(['ai-summary', contactId], () => axios.get('/api/ai-crm/summary', { params: { contact_id: contactId } }).then(r => r.data), { enabled: !!d && summaryOn, retry: false })
  const insight = useQuery<{ insights: Record<string, Insight> }>(['ai-insight', contactId], () => axios.get('/api/ai-crm/insights', { params: { contact_ids: contactId } }).then(r => r.data), { enabled: !!d && insightsOn, retry: false })
  const sugg = useQuery<{ pending: Suggestion[]; recent: Suggestion[] }>(['ai-suggestions', contactId], () => axios.get('/api/ai-crm/suggestions', { params: { contact_id: contactId } }).then(r => r.data), { enabled: !!d && extractOn, retry: false })

  const summarise = useMutation(() => axios.post('/api/ai-crm/summary', { contact_id: contactId, instance_id: instanceId || undefined, lang }), {
    onSuccess: () => qc.invalidateQueries(['ai-summary', contactId]),
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const analyse = useMutation(() => axios.post('/api/ai-crm/insights', { contact_id: contactId }), {
    onSuccess: ({ data }: { data: { skipped: string | null } }) => {
      const why = data.skipped
      if (!why || why === 'unchanged') toast.success(t('analysed'))
      else toast.error(t(why === 'no_messages' ? 'no_messages' : why === 'off' ? 'off_note' : 'failed'))
      qc.invalidateQueries(['ai-insight', contactId]); qc.invalidateQueries(['ai-suggestions', contactId]); qc.invalidateQueries('ai-insights-list')
    },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const decide = useMutation((p: { id: string; accept: boolean; value?: string }) => axios.post('/api/ai-crm/suggestions', p), {
    onSuccess: (_r, p) => {
      toast.success(p.accept ? t('accepted') : t('dismissed'))
      setEditing(null)
      qc.invalidateQueries(['ai-suggestions', contactId]); qc.invalidateQueries(['crm-contact', contactId]); qc.invalidateQueries(['crm-timeline', contactId])
      if (p.accept) onAccepted?.()
    },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })

  if (settings.isLoading) return <Shell bare={bare} className={className}><Skeleton lines={4} /></Shell>
  if (!d) return null
  const anyPlan = d.access.features.summary || d.access.features.sentiment || d.access.features.extraction
  if (!anyPlan) return compact ? null : <AiPlanLock compact title={t('upgrade_summary')} className={className} />

  const ins = insight.data?.insights?.[contactId]
  const list = summaries.data?.summaries || []
  const latest = list[0]
  const pending = sugg.data?.pending || []
  const autoApplied = (sugg.data?.recent || []).filter(s => s.status === 'auto_applied').slice(0, 3)
  const fieldLabel = (s: Suggestion) => s.field_key === 'email' ? t('field_email') : s.field_key === 'name' ? t('field_name') : s.field_label || s.field_key

  return (
    <Shell bare={bare} compact={compact} className={className}>
      <CardHeader className="!p-0" title={t('card_title')} subtitle={compact ? undefined : t('card_sub')} icon={SparklesIcon}
        action={canEdit && (insightsOn || extractOn) ? (
          <Button size="xs" variant="ghost" icon={ArrowPathIcon} loading={analyse.isLoading} onClick={() => analyse.mutate()}>{analyse.isLoading ? t('analysing') : t('analyse')}</Button>
        ) : undefined} />

      {!d.settings.enabled && <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">{t('off_note')} <a href="/dashboard/ai-agent" className="font-medium text-link hover:underline">{t('settings_link')}</a></p>}

      {/* Mood + intent */}
      {insightsOn && (insight.isLoading ? <Skeleton className="mt-4 h-6 w-48" /> : ins && (ins.sentiment || ins.intent) ? (
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <SentimentBadge value={ins.sentiment} />
            <IntentBadge value={ins.intent} />
            <span className="text-2xs text-muted">{t('analysed_at', { when: fmtRelative(ins.analyzed_at) })}</span>
          </div>
          {ins.reasons?.length > 0 && (
            <ul className="space-y-0.5 text-xs text-muted">
              {ins.reasons.slice(0, 3).map((r, i) => <li key={i} className="flex gap-1.5" dir="auto"><span aria-hidden="true">•</span><span>{r}</span></li>)}
            </ul>
          )}
        </div>
      ) : null)}

      {/* Summary */}
      <div className={cn('mt-4', (insightsOn) && 'border-t border-line-soft pt-4')}>
        {!d.access.features.summary ? (
          <p className="text-xs text-muted">{t('upgrade_summary')} <a href="/dashboard/billing" className="font-medium text-link hover:underline">{t('upgrade')}</a></p>
        ) : !summaryOn ? null : summaries.isLoading ? <Skeleton lines={3} /> : latest ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted"><DocumentTextIcon className="h-4 w-4" aria-hidden="true" />{t('summary')}</p>
              <span className="text-2xs text-muted">{t(`summary_${latest.trigger}` as CommonKey)} · {fmtDateTime(latest.created_at)}</span>
            </div>
            <p className="text-sm leading-relaxed text-body" dir="auto">{latest.summary}</p>
            {latest.next_step && (
              <div className="flex items-start gap-2 rounded-xl bg-chip px-3 py-2.5 text-sm text-chip-ink">
                <ArrowRightIcon className="mt-0.5 h-4 w-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
                <p><span className="font-semibold">{t('next_step')}: </span><span dir="auto">{latest.next_step}</span></p>
              </div>
            )}
            {latest.key_points?.length > 0 && (
              <div className="flex flex-wrap gap-1">{latest.key_points.map((k, i) => <Badge key={i} size="sm" tone="neutral"><bdi>{k}</bdi></Badge>)}</div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {canEdit && <Button size="xs" variant="secondary" icon={SparklesIcon} loading={summarise.isLoading} onClick={() => summarise.mutate()}>{summarise.isLoading ? t('summarising') : t('resummarise')}</Button>}
              {list.length > 1 && (
                <button type="button" onClick={() => setShowOlder(v => !v)} aria-expanded={showOlder} className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline">
                  {showOlder ? t('hide_older') : t('older', { n: list.length - 1 })}
                  <ChevronDownIcon className={cn('h-3.5 w-3.5 transition-transform', showOlder && 'rotate-180')} aria-hidden="true" />
                </button>
              )}
            </div>
            {showOlder && (
              <ol className="space-y-2 border-s-2 border-line-soft ps-3">
                {list.slice(1).map(s => (
                  <li key={s.id} className="text-xs text-muted">
                    <p className="font-medium text-body">{fmtDateTime(s.created_at)}</p>
                    <p dir="auto">{s.summary}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted">{t('summary_empty')}</p>
            {canEdit && <Button size="sm" variant="secondary" icon={SparklesIcon} loading={summarise.isLoading} onClick={() => summarise.mutate()}>{summarise.isLoading ? t('summarising') : t('summarise')}</Button>}
          </div>
        )}
      </div>

      {/* Found in the chat */}
      {extractOn && (
        <div className="mt-4 border-t border-line-soft pt-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('found_title')}</p>
          {sugg.isLoading ? <Skeleton className="mt-2" lines={2} /> : pending.length === 0 && autoApplied.length === 0 ? (
            <p className="mt-2 text-sm text-muted">{t('found_empty')}</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {pending.map(s => (
                <li key={s.id} className="rounded-xl border border-line-soft bg-surface-2 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 text-sm"><span className="text-muted">{fieldLabel(s)}: </span>
                      {editing?.id === s.id ? null : <bdi className="font-semibold text-ink">{s.value}</bdi>}
                    </p>
                    <Badge size="sm" tone={s.confidence >= 0.85 ? 'success' : 'neutral'}>{t('confidence', { n: Math.round(s.confidence * 100) })}</Badge>
                  </div>
                  {editing?.id === s.id && (
                    <Input size="sm" className="mt-2" value={editing.value} onChange={e => setEditing({ id: s.id, value: e.target.value })} aria-label={fieldLabel(s)} dir="auto" autoFocus />
                  )}
                  {s.evidence && <p className="mt-1 text-xs italic text-muted" dir="auto">{t('evidence', { text: s.evidence })}</p>}
                  {s.previous_value && <p className="mt-0.5 text-2xs text-muted">{t('was', { value: s.previous_value })}</p>}
                  {canEdit && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {editing?.id === s.id ? (
                        <>
                          <Button size="xs" icon={CheckIcon} loading={decide.isLoading} onClick={() => decide.mutate({ id: s.id, accept: true, value: editing.value })}>{t('save')}</Button>
                          <Button size="xs" variant="ghost" onClick={() => setEditing(null)}>{t('cancel')}</Button>
                        </>
                      ) : (
                        <>
                          <Button size="xs" icon={CheckIcon} loading={decide.isLoading && decide.variables?.id === s.id && decide.variables.accept} onClick={() => decide.mutate({ id: s.id, accept: true })}>{t('accept')}</Button>
                          <Button size="xs" variant="ghost" icon={PencilIcon} onClick={() => setEditing({ id: s.id, value: s.value })}>{t('edit')}</Button>
                          <Button size="xs" variant="ghost" icon={XMarkIcon} onClick={() => decide.mutate({ id: s.id, accept: false })}>{t('dismiss')}</Button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              ))}
              {autoApplied.map(s => (
                <li key={s.id} className="flex items-center justify-between gap-2 px-1 text-xs text-muted">
                  <span className="min-w-0 truncate">{fieldLabel(s)}: <bdi className="text-body">{s.value}</bdi></span>
                  <span className="shrink-0">{t('auto_applied')}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!compact && !d.access.features.sentiment && d.access.features.summary && (
        <p className="mt-4 border-t border-line-soft pt-3 text-xs text-muted">{t('upgrade_insights')} <a href="/dashboard/billing" className="font-medium text-link hover:underline">{t('upgrade')}</a></p>
      )}
    </Shell>
  )
}
