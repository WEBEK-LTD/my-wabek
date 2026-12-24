// Unified customer timeline (messages, campaigns, store, links, notes, tasks,
// stage changes, deals, merges) with type filters and "show older".
import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import { useInfiniteQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import {
  ArrowDownLeftIcon, ArrowUpRightIcon, ArrowsRightLeftIcon, BriefcaseIcon, CheckCircleIcon, CursorArrowRaysIcon, FlagIcon,
  MegaphoneIcon, PencilSquareIcon, ShoppingBagIcon, SparklesIcon, UserPlusIcon, ClipboardDocumentCheckIcon, EyeSlashIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, EmptyState, Skeleton, Tabs, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm/profile'
import { NoteCard, notesChanged } from './Notes'
import { PriorityBadge, StageBadge, crmErrorText, useCrmT, type Person } from './shared'

type Key = keyof typeof dict.en

export interface TimelineEvent {
  id: string
  kind: 'message' | 'campaign' | 'store' | 'link_click' | 'note' | 'task' | 'task_done' | 'lifecycle' | 'merge' | 'deal' | 'created'
  at: string
  direction?: 'inbound' | 'outbound'
  text?: string | null
  status?: string | null
  msg_type?: string | null
  campaign?: { id: string; name: string | null }
  link?: { code: string | null; url: string | null; country: string | null }
  note?: { id: string; body: string; pinned: boolean; author: string | null; author_id: string | null; edited: boolean }
  task?: { id: string; title: string; priority: string; status: string; due_at: string | null; assignee: string | null }
  lifecycle?: { from: string | null; to: string; reason: string; by: string | null }
  deal?: { id: string; title: string; stage: string | null; status: string; value: number | null; currency: string | null }
  merged?: { name: string | null; phone: string | null; by: string | null }
}

const FILTERS = ['all', 'message', 'campaign', 'store', 'note', 'task', 'lifecycle', 'link_click', 'deal'] as const
type Filter = (typeof FILTERS)[number]

const ICON: Record<TimelineEvent['kind'], React.ElementType> = {
  message: ArrowDownLeftIcon, campaign: MegaphoneIcon, store: ShoppingBagIcon, link_click: CursorArrowRaysIcon, note: PencilSquareIcon,
  task: ClipboardDocumentCheckIcon, task_done: CheckCircleIcon, lifecycle: FlagIcon, merge: ArrowsRightLeftIcon, deal: BriefcaseIcon, created: UserPlusIcon,
}
const TONE: Record<TimelineEvent['kind'], string> = {
  message: 'bg-chip text-chip-ink', campaign: 'bg-violet-bg text-violet', store: 'bg-success-bg text-success', link_click: 'bg-chip text-chip-ink',
  note: 'bg-warning-bg text-warning', task: 'bg-surface-3 text-body', task_done: 'bg-success-bg text-success', lifecycle: 'bg-violet-bg text-violet',
  merge: 'bg-surface-3 text-body', deal: 'bg-success-bg text-success', created: 'bg-brand-gradient text-[#04282C]',
}

export function Timeline({ contactId, people, me, canEdit, isManager, hasDeals }: {
  contactId: string
  people: Person[]
  me: string
  canEdit: boolean
  isManager: boolean
  hasDeals: boolean
}) {
  const { t, fmtDate, fmtTime, fmtDateTime } = useT(dict)
  const { t: tc } = useCrmT()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<Filter>('all')
  const q = useInfiniteQuery<{ events: TimelineEvent[]; next_before: string | null; hidden: { messages: boolean } }>(
    ['crm-timeline', contactId, filter],
    ({ pageParam }) => axios.get(`/api/crm/contacts/${contactId}/timeline?${new URLSearchParams({
      ...(pageParam ? { before: pageParam } : {}), ...(filter !== 'all' ? { only: filter } : {}),
    })}`).then(r => r.data),
    { getNextPageParam: last => last.next_before || undefined, retry: false },
  )
  const events = useMemo(() => (q.data?.pages || []).flatMap(p => p.events), [q.data])
  const hidden = q.data?.pages?.[0]?.hidden?.messages

  // Group by day.
  const groups = useMemo(() => {
    const out: Array<{ day: string; items: TimelineEvent[] }> = []
    for (const e of events) {
      const day = fmtDate(e.at)
      const last = out[out.length - 1]
      if (last && last.day === day) last.items.push(e)
      else out.push({ day, items: [e] })
    }
    return out
  }, [events, fmtDate])

  const statusLabel = (s: string | null | undefined) =>
    s === 'read' ? t('status_read') : s === 'delivered' ? t('status_delivered') : s === 'failed' ? t('status_failed') : s ? t('status_sent') : null

  const tabs = FILTERS.filter(f => f !== 'deal' || hasDeals).map(f => ({ id: f, label: t(`tl_${f}` as Key) }))

  const render = (e: TimelineEvent) => {
    const Icon = e.kind === 'message' && e.direction === 'outbound' ? ArrowUpRightIcon : ICON[e.kind]
    let title: React.ReactNode = null
    let body: React.ReactNode = null
    switch (e.kind) {
      case 'message':
        title = e.direction === 'outbound' ? t('ev_outbound') : t('ev_inbound')
        body = e.text ? <p className={cn('mt-1.5 max-w-prose whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm', e.direction === 'outbound' ? 'rounded-se-md bg-chip text-ink' : 'rounded-ss-md bg-surface-2 text-ink')} dir="auto">{e.text}</p> : null
        break
      case 'campaign':
        title = e.campaign?.name
          ? <Link href={`/dashboard/campaigns/${e.campaign.id}`} className="hover:text-brand-ink">{t('ev_campaign', { name: e.campaign.name })}</Link>
          : t('ev_campaign_deleted')
        body = e.text ? <p className="mt-1.5 line-clamp-3 max-w-prose whitespace-pre-wrap rounded-2xl rounded-se-md bg-violet-bg/50 px-3 py-2 text-sm text-ink" dir="auto">{e.text}</p> : null
        break
      case 'store':
        title = t('ev_store')
        body = e.text ? <p className="mt-1.5 line-clamp-4 max-w-prose whitespace-pre-wrap rounded-2xl bg-success-bg/50 px-3 py-2 text-sm text-ink" dir="auto">{e.text}</p> : null
        break
      case 'link_click': {
        const label = e.link?.code ? `/l/${e.link.code}` : e.link?.url || '—'
        title = <>{t('ev_link', { link: '' })}<bdi dir="ltr" className="font-mono text-[12.5px]">{label}</bdi>{e.link?.country ? ` · ${t('ev_link_country', { country: e.link.country })}` : ''}</>
        body = e.link?.url ? <p className="mt-0.5 truncate text-xs text-muted" dir="ltr">{e.link.url}</p> : null
        break
      }
      case 'note':
        return e.note ? (
          <NoteCard note={{ ...e.note, created_at: e.at }} people={people} me={me} canEdit={canEdit} isManager={isManager}
            onChanged={() => notesChanged(qc, contactId)} />
        ) : null
      case 'task':
      case 'task_done':
        title = e.kind === 'task' ? t('ev_task') : t('ev_task_done')
        body = e.task ? (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink">
            <span className={cn(e.task.status === 'done' && e.kind === 'task' && 'line-through text-muted')} dir="auto">{e.task.title}</span>
            <PriorityBadge priority={e.task.priority} />
            {e.task.assignee && <span className="text-xs text-muted">· {tc('task_assigned_to', { name: e.task.assignee })}</span>}
          </p>
        ) : null
        break
      case 'lifecycle':
        title = t('ev_lifecycle')
        body = e.lifecycle ? (
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-sm">
            {e.lifecycle.from && <StageBadge stage={e.lifecycle.from} size="sm" />}
            {e.lifecycle.from && <span className="text-muted rtl:-scale-x-100" aria-hidden="true">→</span>}
            <StageBadge stage={e.lifecycle.to} size="sm" />
            <span className="text-xs text-muted">· {t(`reason_${e.lifecycle.reason}` as Key)}{e.lifecycle.by ? ` · ${t('history_by', { name: e.lifecycle.by })}` : ''}</span>
          </p>
        ) : null
        break
      case 'merge':
        title = t('ev_merge', { name: `\u2068${e.merged?.name || (e.merged?.phone ? `+${e.merged.phone}` : '—')}\u2069` })
        body = e.merged?.by ? <p className="mt-0.5 text-xs text-muted">{t('history_by', { name: e.merged.by })}</p> : null
        break
      case 'deal':
        title = t('ev_deal', { title: e.deal?.title || '' })
        body = e.deal ? (
          <p className="mt-1 flex items-center gap-2 text-sm">
            <Badge tone={e.deal.status === 'won' ? 'success' : e.deal.status === 'lost' ? 'danger' : 'brand'} size="sm">
              {e.deal.status === 'won' ? t('deal_won') : e.deal.status === 'lost' ? t('deal_lost') : e.deal.stage || t('deal_open')}
            </Badge>
          </p>
        ) : null
        break
      case 'created':
        title = t('ev_created')
        break
    }
    return (
      <div className="flex gap-3">
        <span className={cn('relative z-[1] mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-4 ring-surface', TONE[e.kind])}>
          <Icon className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 pb-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-ink">
            <span className="min-w-0">{title}</span>
            <span className="text-xs font-normal text-muted tabular">{fmtTime(e.at)}</span>
            {(e.kind === 'message' || e.kind === 'campaign' || e.kind === 'store') && e.direction === 'outbound' && statusLabel(e.status) && (
              <span className={cn('text-xs font-normal', e.status === 'failed' ? 'text-danger' : 'text-muted')}>· {statusLabel(e.status)}</span>
            )}
          </p>
          {body}
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
        <Tabs variant="pills" size="sm" value={filter} onChange={id => setFilter(id as Filter)} tabs={tabs} className="w-max" />
      </div>
      {hidden && (filter === 'all' || filter === 'message') && (
        <p className="mt-3 flex items-center gap-2 rounded-card bg-surface-2 px-3 py-2 text-xs text-muted"><EyeSlashIcon className="h-4 w-4" aria-hidden="true" />{t('ev_hidden')}</p>
      )}
      <div className="mt-4">
        {q.isLoading ? (
          <div className="space-y-5" aria-busy="true" aria-label={tc('loading')}>
            {[0, 1, 2, 3].map(i => (
              <div key={i} className="flex gap-3"><Skeleton className="h-8 w-8 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-12 w-2/3 rounded-2xl" /></div></div>
            ))}
          </div>
        ) : q.isError ? (
          <LoadError size="sm" title={t('tl_failed')} description={crmErrorText(q.error, tc)} onRetry={() => q.refetch()} />
        ) : events.length === 0 ? (
          <EmptyState size="sm" icon={SparklesIcon} title={filter === 'all' ? t('tl_empty') : t('tl_empty_filtered')} />
        ) : (
          <ol className="space-y-6">
            {groups.map(g => (
              <li key={g.day}>
                <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">{g.day}</p>
                <ol className="relative space-y-4 before:absolute before:bottom-2 before:start-4 before:top-2 before:w-px before:bg-line-soft">
                  {g.items.map(e => <li key={e.id} className="relative">{render(e)}</li>)}
                </ol>
              </li>
            ))}
          </ol>
        )}
        {q.hasNextPage && (
          <div className="mt-5 flex justify-center">
            <Button size="sm" variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{t('load_more')}</Button>
          </div>
        )}
      </div>
    </div>
  )
}
