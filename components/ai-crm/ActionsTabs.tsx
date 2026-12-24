// AI page → Review (turns waiting for a human) and Activity log (every agent action).
import { useMemo, useState } from 'react'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BoltIcon, BriefcaseIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CheckIcon, CreditCardIcon, DocumentTextIcon, HandRaisedIcon,
  InboxIcon, PencilSquareIcon, ShieldExclamationIcon, ShoppingBagIcon, XMarkIcon,
} from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, Card, EmptyState, Select, Skeleton, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/ai-crm/agent'
import { sendErrorText } from '@/lib/send-error-text'
import { contactLabel as contactText } from '@/lib/channels/phone-display'

type Key = keyof typeof messages.en
export interface ActionRow {
  id: string; run_id: string; contact_id: string | null; instance_id: string | null; kind: string; status: string
  payload: Record<string, unknown>; result: Record<string, unknown>; reason: string | null; confidence: number | null
  inbound_excerpt: string | null; reply_text: string | null; error: string | null; created_at: string
}
interface ActionsResp { actions: ActionRow[]; contacts: { id: string; name: string | null; phone: string }[]; pending_reviews: number; has_more: boolean }

const KIND_ICON: Record<string, React.ElementType> = {
  reply: ChatBubbleLeftRightIcon, qualify: ChatBubbleLeftRightIcon, set_field: PencilSquareIcon, offer_slots: CalendarDaysIcon, book: CalendarDaysIcon,
  send_product: ShoppingBagIcon, send_quote: DocumentTextIcon, payment_link: CreditCardIcon, create_deal: BriefcaseIcon, advance_deal: BriefcaseIcon,
  handoff: HandRaisedIcon, blocked: ShieldExclamationIcon,
}
const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'brand' | 'violet'> = {
  done: 'success', approved: 'success', pending_review: 'warning', rejected: 'neutral', failed: 'danger', skipped: 'neutral', expired: 'neutral',
}
const KINDS = ['reply', 'set_field', 'book', 'send_product', 'send_quote', 'payment_link', 'create_deal', 'advance_deal', 'handoff', 'blocked']
const STATUSES = ['done', 'pending_review', 'approved', 'rejected', 'failed', 'skipped', 'expired']

/** One line describing what an action did / will do. */
function useDescribe() {
  const { t, fmtDateTime } = useT(messages)
  const has = (k: string) => (k in messages.en)
  return (a: ActionRow): string => {
    const p = a.payload || {}
    switch (a.kind) {
      case 'set_field': {
        const line = t('field_set', { field: String(p.field || ''), value: String(a.result?.value || p.value || '') })
        return a.result?.suggested ? `${line} · ${t('field_suggested')}` : line
      }
      case 'book': return t('at_time', { time: fmtDateTime(String(p.start || '')) })
      case 'send_quote': {
        const n = Array.isArray(p.items) ? p.items.length : 0
        return [t('items_n', { n }), Number(p.discount_pct) > 0 ? t('discount_n', { n: Number(p.discount_pct) }) : ''].filter(Boolean).join(' · ')
      }
      case 'payment_link': return t('items_n', { n: Array.isArray(p.items) ? p.items.length : 0 })
      case 'create_deal': return String(p.title || '')
      case 'handoff': return a.reason && has(`r_${a.reason}`) ? t(`r_${a.reason}` as Key) : ''
      case 'blocked': return a.reason && has(`r_${a.reason}`) ? t(`r_${a.reason}` as Key) : String(a.reason || '')
      default: return ''
    }
  }
}

/** The reason a step failed: a code of the agent, or what the WhatsApp senders answered. */
function useStepError() {
  const { t, lang } = useT(messages)
  return (error: string) => (`r_${error}` in messages.en ? t(`r_${error}` as Key) : sendErrorText(error, lang))
}

function contactLabel(c: { name: string | null; phone: string } | undefined) {
  return c ? contactText(c, '—') : '—'
}

// ── Review ────────────────────────────────────────────────────────────────────

export function ReviewTab({ canEdit }: { canEdit: boolean }) {
  const { t, fmtRelative } = useT(messages)
  const describe = useDescribe()
  const stepError = useStepError()
  const qc = useQueryClient()
  const q = useQuery<ActionsResp>('ai-review', () => axios.get('/api/ai-crm/actions', { params: { status: 'pending_review', limit: 100 } }).then(r => r.data), { retry: false, refetchInterval: 30_000 })
  const [drafts, setDrafts] = useState<Record<string, string>>({})

  const runs = useMemo(() => {
    const m = new Map<string, ActionRow[]>()
    for (const a of q.data?.actions || []) m.set(a.run_id, [...(m.get(a.run_id) || []), a])
    return Array.from(m.entries()).map(([id, rows]) => ({ id, reply: rows.find(r => r.kind === 'reply') || null, actions: rows.filter(r => r.kind !== 'reply'), first: rows[rows.length - 1], excerpt: rows.find(r => r.inbound_excerpt)?.inbound_excerpt || null }))
  }, [q.data])

  const review = useMutation((p: { run_id: string; decision: 'approve' | 'reject'; reply?: string }) => axios.post('/api/ai-crm/actions/review', p), {
    onSuccess: (_r, p) => {
      toast.success(p.decision === 'approve' ? t('approved') : t('rejected'))
      setDrafts(({ [p.run_id]: _done, ...rest }) => rest)
      qc.invalidateQueries('ai-activity')
    },
    onError: (e: unknown) => {
      const { code, reason } = (e as { response?: { data?: { code?: string; reason?: string } } })?.response?.data || {}
      toast.error(code === 'expired' ? t('expired') : code === 'already_decided' || code === 'not_found' ? t('already') : code === 'gone' ? t('review_gone')
        : code === 'reply_limit' ? t('review_limit') : code === 'send_failed' && reason ? t('review_not_sent', { reason: stepError(reason) }) : t('review_failed'))
    },
    onSettled: () => { qc.invalidateQueries('ai-review'); qc.invalidateQueries('ai-review-count') },
  })

  if (q.isLoading) return <div className="space-y-3"><Card><Skeleton lines={4} /></Card><Card><Skeleton lines={4} /></Card></div>
  if (q.isError) return <Card><LoadError title={t('load_failed')} onRetry={() => q.refetch()} /></Card>
  if (!runs.length) return <EmptyState variant="card" icon={InboxIcon} title={t('review_empty')} description={t('review_empty_desc')} />
  const contacts = q.data?.contacts || []

  return (
    <ul className="space-y-4">
      {runs.map(run => {
        const c = contacts.find(x => x.id === run.first.contact_id)
        const draft = drafts[run.id] ?? run.reply?.reply_text ?? ''
        const busy = review.isLoading && review.variables?.run_id === run.id
        return (
          <li key={run.id}>
            <Card padding="none" className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 border-b border-line-soft px-5 py-3">
                <Avatar name={contactLabel(c)} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink" dir="auto">{contactLabel(c)}</p>
                  <p className="text-xs text-muted">{fmtRelative(run.first.created_at)}</p>
                </div>
                {run.first.confidence !== null && <Badge size="sm" tone="neutral">{t('confidence_n', { n: Math.round(Number(run.first.confidence) * 100) })}</Badge>}
                {run.first.contact_id && <Button size="xs" variant="ghost" icon={ChatBubbleLeftRightIcon} href={`/dashboard/chat?contact=${run.first.contact_id}`}>{t('open_chat')}</Button>}
              </div>
              <div className="grid gap-4 p-5 lg:grid-cols-2">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('customer_wrote')}</p>
                  <p className="mt-2 rounded-[18px] rounded-ss-md border border-line bg-surface px-3.5 py-2 text-sm text-ink" dir="auto">{run.excerpt || '—'}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('proposed_reply')}</p>
                  {run.reply ? (
                    <Textarea className="mt-2" rows={4} value={draft} disabled={!canEdit} onChange={e => setDrafts(d => ({ ...d, [run.id]: e.target.value }))} dir="auto" aria-label={t('proposed_reply')} />
                  ) : <p className="mt-2 text-sm text-muted">—</p>}
                  {run.reply?.error && <p role="status" className="mt-2 text-xs text-danger">{t('review_not_sent', { reason: stepError(run.reply.error) })}</p>}
                  {run.actions.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('proposed_actions')}</p>
                      <ul className="mt-2 space-y-1.5">
                        {run.actions.map(a => {
                          const Icon = KIND_ICON[a.kind] || BoltIcon
                          return (
                            <li key={a.id} className="flex items-center gap-2 text-sm">
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-chip text-brand-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                              <span className="font-medium text-ink">{t(`k_${a.kind}` as Key)}</span>
                              <span className="min-w-0 truncate text-muted" dir="auto">{describe(a)}</span>
                            </li>
                          )
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              </div>
              {canEdit && (
                <div className="flex flex-wrap justify-end gap-2 border-t border-line-soft bg-surface-2 px-5 py-3">
                  <Button size="sm" variant="ghost" icon={XMarkIcon} disabled={busy} onClick={() => review.mutate({ run_id: run.id, decision: 'reject' })}>{t('reject')}</Button>
                  <Button size="sm" icon={CheckIcon} loading={busy && review.variables?.decision === 'approve'} disabled={busy || (!!run.reply && !draft.trim())}
                    onClick={() => review.mutate({ run_id: run.id, decision: 'approve', reply: run.reply ? draft : undefined })}>{t('approve')}</Button>
                </div>
              )}
            </Card>
          </li>
        )
      })}
    </ul>
  )
}

// ── Activity log ──────────────────────────────────────────────────────────────

export function ActivityTab() {
  const { t, fmtDateTime } = useT(messages)
  const describe = useDescribe()
  const stepError = useStepError()
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const q = useInfiniteQuery<ActionsResp>(['ai-activity', kind, status],
    ({ pageParam }) => axios.get('/api/ai-crm/actions', { params: { kind: kind || undefined, status: status || undefined, ...pageParam, limit: 50 } }).then(r => r.data),
    {
      getNextPageParam: last => {
        const end = last.has_more ? last.actions[last.actions.length - 1] : undefined
        return end && { before: end.created_at, before_id: end.id }
      },
      retry: false,
    })
  const rows = (q.data?.pages || []).flatMap(p => p.actions)
  const contacts = (q.data?.pages || []).flatMap(p => p.contacts)

  return (
    <Card padding="none">
      <div className="flex flex-col gap-3 border-b border-line-soft p-4 sm:flex-row">
        <Select size="sm" aria-label={t('all_kinds')} value={kind} onChange={e => setKind(e.target.value)} options={[{ value: '', label: t('all_kinds') }, ...KINDS.map(k => ({ value: k, label: t(`k_${k}` as Key) }))]} className="sm:w-56" />
        <Select size="sm" aria-label={t('all_statuses')} value={status} onChange={e => setStatus(e.target.value)} options={[{ value: '', label: t('all_statuses') }, ...STATUSES.map(s => ({ value: s, label: t(`st_${s}` as Key) }))]} className="sm:w-56" />
      </div>
      {q.isLoading ? <div className="p-5"><Skeleton lines={6} /></div>
        : q.isError ? <LoadError title={t('load_failed')} onRetry={() => q.refetch()} />
        : !rows.length ? <EmptyState icon={BoltIcon} title={t('act_empty')} description={t('act_empty_desc')} />
        : (
          <>
            <ol className="divide-y divide-line-soft">
              {rows.map(a => {
                const Icon = KIND_ICON[a.kind] || BoltIcon
                const c = contacts.find(x => x.id === a.contact_id)
                const detail = describe(a)
                return (
                  <li key={a.id} className="flex gap-3 px-4 py-3 sm:px-5">
                    <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', a.kind === 'handoff' || a.kind === 'blocked' ? 'bg-warning-bg text-warning' : 'bg-chip text-brand-ink')}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-sm font-semibold text-ink">{t(`k_${a.kind}` as Key)}</span>
                        <Badge size="sm" tone={STATUS_TONE[a.status] || 'neutral'}>{t(`st_${a.status}` as Key)}</Badge>
                        {a.contact_id && <a href={`/dashboard/crm/contacts/${a.contact_id}`} className="min-w-0 truncate text-xs font-medium text-link hover:underline" dir="auto">{contactLabel(c)}</a>}
                      </div>
                      <time dateTime={a.created_at} className="block text-2xs text-muted tabular sm:hidden">{fmtDateTime(a.created_at)}</time>
                      {detail && <p className="mt-0.5 text-sm text-body" dir="auto">{detail}</p>}
                      {a.reply_text && <p className="mt-1 line-clamp-2 rounded-xl bg-surface-2 px-3 py-1.5 text-sm text-body" dir="auto">{a.reply_text}</p>}
                      {a.kind === 'handoff' && typeof a.payload?.draft === 'string' && a.payload.draft && (
                        <p className="mt-1 line-clamp-2 text-xs text-muted" dir="auto">{t('draft')}: {String(a.payload.draft)}</p>
                      )}
                      {a.error && <p className="mt-0.5 text-xs text-danger">{stepError(a.error)}</p>}
                    </div>
                    <time dateTime={a.created_at} className="hidden shrink-0 text-xs text-muted tabular sm:block">{fmtDateTime(a.created_at)}</time>
                  </li>
                )
              })}
            </ol>
            {q.hasNextPage && <div className="flex justify-center border-t border-line-soft p-3"><Button size="sm" variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{t('load_more')}</Button></div>}
          </>
        )}
    </Card>
  )
}
