// @ts-nocheck
// Performance and AI-review panels of the Team page.
import React, { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, ChatBubbleLeftRightIcon, PaperAirplaneIcon, ArrowUturnLeftIcon, ClockIcon,
  SparklesIcon, PencilSquareIcon, InformationCircleIcon, LightBulbIcon, AcademicCapIcon,
} from '@heroicons/react/24/outline'
import {
  Avatar, Button, Card, CardHeader, EmptyState, Modal, Skeleton, StatCard, Table, TBody, TD, TH, THead, TR, Textarea, Tooltip, cn,
} from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/team'
import { Pager } from '@/components/governance/shared'
import { ErrorState, apiError } from './Shared'

const hasScore = (s?: number | string | null) => s !== null && s !== undefined && s !== ''
const fmtScore = (s?: number | string | null) => hasScore(s) ? Number(s).toFixed(1) : '—'
const scoreTone = (s?: number | string | null) => !hasScore(s) ? 'text-muted' : Number(s) >= 8 ? 'text-success' : Number(s) >= 6 ? 'text-warning' : 'text-danger'
const rateTone = (r: number) => r >= 80 ? 'success' : r >= 50 ? 'warning' : 'danger'
const fmtMinutes = (t, m?: number | null) => m === null || m === undefined ? '—' : m < 60 ? t('minutesShort', { n: m }) : t('hoursShort', { n: Math.round(m / 60) })

/* ── Performance ─────────────────────────────────────────── */

export function PerformancePanel({ perfData, perfLoading, perfFetching, refetchPerf, rangeLabel }) {
  const { t, fmtDateTime, fmtRelative } = useT(messages)
  if (perfLoading) return <div className="space-y-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-16 w-full rounded-card" />)}</div>
  if (!perfData || (perfData.mode !== 'team' && perfData.mode !== 'self')) {
    return <ErrorState title={t('perfLoadError')} onRetry={() => refetchPerf()} />
  }

  const refresh = (
    <Tooltip content={t('refresh')}>
      <Button size="icon-sm" variant="ghost" icon={ArrowPathIcon} aria-label={t('refreshPerf')} onClick={() => refetchPerf()} disabled={perfFetching} className={cn(perfFetching && '[&_svg]:animate-spin')} />
    </Tooltip>
  )

  if (perfData.mode === 'self') {
    const s = perfData.stats || {}
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[17px] font-semibold text-ink">{t('myPerformance')}</h2>
            <p className="text-sm text-muted">{rangeLabel}</p>
          </div>
          {refresh}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
          <StatCard label={t('statHandled')} value={String(s.conversations_handled ?? 0)} icon={ChatBubbleLeftRightIcon} />
          <StatCard label={t('statSent')} value={String(s.messages_sent ?? 0)} icon={PaperAirplaneIcon} />
          <StatCard label={t('statResponseRate')} value={s.response_rate !== null && s.response_rate !== undefined ? `${s.response_rate}%` : '—'} icon={ArrowUturnLeftIcon}
            progress={s.response_rate ?? undefined} progressMax={100} />
          <StatCard label={t('statAvgResponse')} value={fmtMinutes(t, s.avg_response_minutes)} icon={ClockIcon} />
        </div>
      </div>
    )
  }

  const rows = [...(perfData.members || []), perfData.owner]
    .filter(m => m && m.id)
    .filter((m, idx, arr) => arr.findIndex(x => x.id === m.id) === idx)
  const memberCount = (perfData.members || []).length

  return (
    <div className="space-y-4">
      <Card padding="none">
        <CardHeader
          title={t('teamPerformance')}
          subtitle={memberCount === 0 ? t('noActiveMembers') : t(memberCount === 1 ? 'activeMembersOne' : 'activeMembersMany', { n: memberCount, range: rangeLabel })}
          action={refresh}
          divider
        />
        {rows.length === 0 ? (
          <EmptyState size="sm" icon={ChatBubbleLeftRightIcon} title={t('noActivity')} />
        ) : (
          <Table minWidth={720} caption={t('teamPerformance')}>
            <THead>
              <TR>
                <TH>{t('th_member')}</TH>
                <TH align="center">{t('th_conversations')}</TH>
                <TH align="center">{t('th_sent')}</TH>
                <TH>{t('th_responseRate')}</TH>
                <TH align="center">{t('th_avgResponse')}</TH>
                <TH>{t('th_lastActive')}</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((m, i) => (
                <TR key={m.id || i}>
                  <TD>
                    <div className="flex items-center gap-2.5">
                      <Avatar name={m.name === 'You (Owner)' ? t('youOwner') : (m.name || m.email || '?')} size="sm" />
                      <div className="min-w-0">
                        <p className="max-w-[12rem] truncate font-medium text-ink">{m.name === 'You (Owner)' ? t('youOwner') : (m.name || t('unknown'))}</p>
                        <p className="max-w-[12rem] truncate text-xs text-muted">{m.email ? <span dir="ltr">{m.email}</span> : (m.name === 'You (Owner)' ? t('accountOwner') : '')}</p>
                      </div>
                    </div>
                  </TD>
                  <TD align="center" className="font-semibold text-ink">{m.conversations_handled ?? 0}</TD>
                  <TD align="center" className="font-semibold text-ink">{m.messages_sent ?? 0}</TD>
                  <TD>
                    {m.response_rate !== null && m.response_rate !== undefined ? (
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-track">
                          <div className={cn('h-full rounded-full', { success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger' }[rateTone(m.response_rate)])} style={{ width: `${Math.min(m.response_rate, 100)}%` }} />
                        </div>
                        <span className={cn('text-sm font-semibold tabular', { success: 'text-success', warning: 'text-warning', danger: 'text-danger' }[rateTone(m.response_rate)])}>{m.response_rate}%</span>
                      </div>
                    ) : <span className="text-xs text-muted">—</span>}
                  </TD>
                  <TD align="center">
                    <span className={cn('font-semibold', m.avg_response_minutes === null || m.avg_response_minutes === undefined ? 'text-muted' : m.avg_response_minutes <= 5 ? 'text-success' : m.avg_response_minutes <= 30 ? 'text-warning' : 'text-danger')}>
                      {fmtMinutes(t, m.avg_response_minutes)}
                    </span>
                  </TD>
                  <TD className="text-sm text-muted">
                    {m.last_active ? <span title={fmtDateTime(m.last_active)}>{fmtRelative(m.last_active)}</span> : '—'}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
      <div className="flex flex-wrap gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />{t('legendGood')}</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-warning" aria-hidden="true" />{t('legendMid')}</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-danger" aria-hidden="true" />{t('legendBad')}</span>
      </div>
    </div>
  )
}

/* ── AI reviews ──────────────────────────────────────────── */

export const REVIEWS_PER_PAGE = 20

const SCORE_KEYS = [
  'score_accuracy',
  'score_professionalism',
  'score_clarity',
  'score_empathy',
  'score_helpfulness',
  'score_grammar',
]

function ScoreGrid({ item }) {
  const { t } = useT(messages)
  return (
    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
      {SCORE_KEYS.map(key => (
        <div key={key} className="rounded-xl bg-surface-2 px-2 py-2 text-center">
          <p className="text-[11px] text-muted">{t(key)}</p>
          <p className={cn('text-sm font-bold tabular', scoreTone(item[key]))}>{fmtScore(item[key])}</p>
        </div>
      ))}
    </div>
  )
}

function ItemNotes({ item, member }) {
  const { t } = useT(messages)
  return (
    <>
      {item.strengths?.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold text-success">{t('strengths')}</p>
          <ul className="list-disc space-y-0.5 ps-5 text-xs text-body" dir="auto">{item.strengths.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </div>
      )}
      {item.issues?.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold text-danger">{member ? t('toImprove') : t('notes')}</p>
          <ul className="list-disc space-y-0.5 ps-5 text-xs text-body" dir="auto">{item.issues.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </div>
      )}
      {item.suggested_reply && (
        <div className="rounded-xl border border-brand-teal/20 bg-chip/40 px-3 py-2">
          <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-chip-ink"><LightBulbIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('suggestedReply')}</p>
          <p className="text-xs text-body" dir="auto">{item.suggested_reply}</p>
        </div>
      )}
      {member && item.coaching_notes && (
        <div className="rounded-xl border border-violet/20 bg-violet-bg/60 px-3 py-2">
          <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-violet"><AcademicCapIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('coaching')}</p>
          <p className="text-xs text-body" dir="auto">{item.coaching_notes}</p>
        </div>
      )}
      {item.manual_comment && (
        <div className="rounded-xl border border-warning/20 bg-warning-bg/60 px-3 py-2">
          <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-warning"><PencilSquareIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('managerNote')}</p>
          <p className="whitespace-pre-line text-xs text-body" dir="auto">{item.manual_comment}</p>
        </div>
      )}
    </>
  )
}

/**
 * "Review new chats": the server reviews one batch per request, so ask again
 * until every waiting chat was tried once. `onBatch` reloads the list after each batch.
 */
export function useReviewNow({ onStart, onBatch }) {
  const { t, fmtNumber } = useT(messages)
  const [run, setRun] = useState<{ done: number; total: number } | null>(null)

  const start = async (waiting = 0) => {
    if (run) return
    if (waiting) onStart()
    setRun({ done: 0, total: waiting })
    let reviewed = 0
    let failed = 0
    let last = null
    let progress = false
    let error = null
    try {
      do {
        last = (await axios.post('/api/ai/reviews/run')).data
        reviewed += last.reviewed
        failed += last.failed
        progress = last.reviewed + last.partial > 0
        setRun({ done: reviewed, total: reviewed + last.remaining })
        await onBatch()
        // Chats that failed earlier today come last: go on with those only while they succeed.
      } while (last.status === 'ok' && (progress || last.failed) && last.remaining > failed && (last.untried || progress))
    } catch (e) {
      error = e
      onBatch()
    }
    setRun(null)

    if (reviewed) toast.success(t(reviewed === 1 ? 'reviewedOne' : 'reviewedMany', { n: fmtNumber(reviewed) }))
    if (error) return void toast.error(reviewed ? t('reviewStopped') : apiError(error, t('reviewRunError')))
    const failing = last.remaining - last.untried
    if (last.status === 'disabled') toast.error(t('reviewsOff'))
    else if (last.status === 'unavailable') toast.error(t('reviewUnavailable'))
    else if (last.status === 'limit') toast.error(t('reviewLimit'))
    else if (last.status === 'provider_error') toast.error(t('reviewProviderError'))
    else if (failing) toast.error(t(failing === 1 ? 'reviewFailedOne' : 'reviewFailedMany', { n: fmtNumber(failing) }))
    else if (!reviewed) toast(t(last.running ? 'reviewBusy' : 'reviewNothingNew'))
  }
  return { run, start }
}

export function ReviewsPanel({ isOwner, reviewsData, reviewsLoading, reviewsError, refetchReviews, reviewNow, page, onPage, onEditNote }) {
  const { t, fmtDate, fmtNumber, locale } = useT(messages)
  const msgs = (n) => t(n === 1 ? 'messagesOne' : 'messagesMany', { n: fmtNumber(n) })
  const queue = reviewsData?.queue
  const waiting = queue?.enabled ? queue.pending : 0
  const { run, start } = reviewNow
  // A spinner for a click, not for the refresh that runs every minute.
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => { setRefreshing(true); await refetchReviews(); setRefreshing(false) }
  const quiet = new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay: 'long' }).format(queue?.quiet_hours || 2)
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 rounded-card bg-chip/50 px-4 py-2.5 text-xs leading-relaxed text-chip-ink">
        <InformationCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        {queue && !queue.enabled ? t('reviewsOff') : isOwner ? t('reviewsInfo', { hours: quiet }) : t('reviewsInfoMember')}
      </div>

      {reviewsLoading ? (
        <div className="space-y-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-32 w-full rounded-panel" />)}</div>
      ) : reviewsError && !reviewsData ? (
        <ErrorState title={t('reviewsLoadError')} onRetry={() => refetchReviews()} />
      ) : isOwner ? (
        <div className="space-y-4">
          {(reviewsData?.member_summary || []).length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(reviewsData?.member_summary || []).map(m => (
                <Card key={m.member_user_id} padding="sm">
                  <div className="flex items-center gap-3">
                    <Avatar name={m.member_name || '?'} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink">{m.member_name}</p>
                      <p className="text-xs text-muted">{t(m.review_count === 1 ? 'reviewCountOne' : 'reviewCountMany', { n: m.review_count })}</p>
                    </div>
                    <span className={cn('text-2xl font-bold tabular', scoreTone(m.avg_score))}>{m.avg_score ?? '—'}</span>
                  </div>
                  {(m.top_issues?.length > 0 || m.top_strengths?.length > 0) && (
                    <div className="mt-3 space-y-1 border-t border-line-soft pt-3">
                      {m.top_issues?.slice(0, 2).map(issue => <p key={issue.text} className="text-[11px] text-danger">↓ {issue.text}</p>)}
                      {m.top_strengths?.slice(0, 2).map(s => <p key={s.text} className="text-[11px] text-success">↑ {s.text}</p>)}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 text-sm text-muted">
              <p>{t((reviewsData?.total || 0) === 1 ? 'completedOne' : 'completedMany', { n: fmtNumber(reviewsData?.total || 0) })}</p>
              {waiting > 0 && <p className="text-xs">{t(waiting === 1 ? 'waitingOne' : 'waitingMany', { n: fmtNumber(waiting) })}</p>}
              {queue?.running > 0 && !run && <p className="text-xs">{t('reviewBusy')}</p>}
            </div>
            <Button size="sm" variant={waiting ? 'primary' : 'secondary'} icon={ArrowPathIcon} loading={!!run || refreshing}
              onClick={() => (queue && !queue.enabled ? refresh() : start(waiting))}>
              {run?.total ? t('reviewing', { done: fmtNumber(run.done), total: fmtNumber(run.total) }) : waiting ? t('reviewNew') : t('refresh')}
            </Button>
          </div>

          {(reviewsData?.reviews || []).length === 0 ? (
            <EmptyState variant="card" icon={SparklesIcon} title={t('noReviews')} description={t('noReviewsOwnerDesc')} />
          ) : (reviewsData?.reviews || []).map(review => (
            <Card key={review.id} className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{review.contacts?.name || review.contacts?.phone || t('unknownContact')}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {msgs(review.message_count)} · {t('reviewVersion', { v: fmtNumber(review.review_version) })}{review.reviewed_at ? ` · ${fmtDate(review.reviewed_at)}` : ''}
                  </p>
                </div>
                {hasScore(review.overall_score) && <span className={cn('text-3xl font-bold tabular', scoreTone(review.overall_score))}>{fmtScore(review.overall_score)}</span>}
              </div>
              {review.overall_summary && <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-body" dir="auto">{review.overall_summary}</p>}
              <div className="space-y-3">
                {(review.ai_review_items || []).map(item => (
                  <div key={item.id} className="space-y-3 rounded-card border border-line p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Avatar name={item.member_name || '?'} size="xs" />
                        <div>
                          <p className="text-sm font-medium text-ink">{item.member_name}</p>
                          <p className="text-[11px] text-muted">{msgs(item.messages_count)}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={cn('text-lg font-bold tabular', scoreTone(item.score_overall))}>{hasScore(item.score_overall) ? `${fmtScore(item.score_overall)}/10` : '—'}</span>
                        <Button size="xs" variant="secondary" icon={PencilSquareIcon} onClick={() => onEditNote(item)}>
                          {item.manual_comment ? t('editNote') : t('addNote')}
                        </Button>
                      </div>
                    </div>
                    <ScoreGrid item={item} />
                    <ItemNotes item={item} />
                  </div>
                ))}
              </div>
            </Card>
          ))}
          <Pager page={page} total={reviewsData?.total || 0} limit={REVIEWS_PER_PAGE} onPage={onPage} />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={refreshing} onClick={refresh}>{t('refresh')}</Button>
          </div>
          {reviewsData?.stats && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <StatCard label={t('avgScore')} value={String(reviewsData.stats.avg_score ?? '—')} icon={SparklesIcon} />
                <StatCard label={t('reviewsTotal')} value={String(reviewsData.stats.review_count ?? 0)} icon={ChatBubbleLeftRightIcon} />
              </div>
              <div className="flex flex-wrap gap-2">
                {reviewsData.stats.top_strengths?.slice(0, 3).map(s => <span key={s.text} className="rounded-full bg-success-bg px-3 py-1 text-xs text-success">{s.text}</span>)}
                {reviewsData.stats.top_issues?.slice(0, 3).map(s => <span key={s.text} className="rounded-full bg-danger-bg px-3 py-1 text-xs text-danger">{s.text}</span>)}
              </div>
            </div>
          )}
          {(reviewsData?.items || []).length === 0 ? (
            <EmptyState variant="card" icon={SparklesIcon} title={t('noReviews')} description={t('noReviewsMemberDesc')} />
          ) : (reviewsData?.items || []).map(item => (
            <Card key={item.id} className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-ink">{item.ai_reviews?.contacts?.name || item.ai_reviews?.contacts?.phone || t('customer')}</p>
                  <p className="text-[11px] text-muted">{item.ai_reviews?.reviewed_at ? fmtDate(item.ai_reviews.reviewed_at) : ''} · {msgs(item.messages_count)}</p>
                </div>
                <span className={cn('text-xl font-bold tabular', scoreTone(item.score_overall))}>{hasScore(item.score_overall) ? `${fmtScore(item.score_overall)}/10` : '—'}</span>
              </div>
              <ScoreGrid item={item} />
              <ItemNotes item={item} member />
            </Card>
          ))}
          <Pager page={page} total={reviewsData?.total || 0} limit={REVIEWS_PER_PAGE} onPage={onPage} />
        </div>
      )}
    </div>
  )
}

export function NoteModal({ open, onClose, value, onChange, onSave, saving }) {
  const { t } = useT(messages)
  return (
    <Modal
      open={open}
      onClose={onClose}
      icon={PencilSquareIcon}
      title={t('managerNote')}
      description={t('noteDesc')}
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={saving} onClick={onSave}>{t('saveNote')}</Button></>}
    >
      <Textarea value={value} onChange={e => onChange(e.target.value)} rows={5} aria-label={t('noteText')} placeholder={t('notePlaceholder')} />
    </Modal>
  )
}
