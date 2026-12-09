import React, { useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useInfiniteQuery, useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { isToday, isYesterday } from 'date-fns'
import {
  BellIcon, CheckCircleIcon, TrashIcon, ExclamationTriangleIcon, InformationCircleIcon,
  ChatBubbleLeftRightIcon, MegaphoneIcon, Cog6ToothIcon, CheckIcon, ArrowPathIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Button, Card, EmptyState, PageHeader, Skeleton, Tabs, Tooltip } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/notifications'
import { notificationText } from '@/lib/notification-text'

interface Notification { id: string; type?: string; title: string; body?: string; link?: string; is_read?: boolean; created_at: string; code?: string | null; params?: Record<string, unknown> | null }
interface NotifPage { notifications: Notification[]; unread_count?: number; next_before?: string | null }

const TYPE_STYLE: Record<string, { icon: React.ElementType; tone: string }> = {
  info: { icon: InformationCircleIcon, tone: 'bg-chip text-chip-ink' },
  success: { icon: CheckCircleIcon, tone: 'bg-success-bg text-success' },
  warning: { icon: ExclamationTriangleIcon, tone: 'bg-warning-bg text-warning' },
  error: { icon: XCircleIcon, tone: 'bg-danger-bg text-danger' },
  message: { icon: ChatBubbleLeftRightIcon, tone: 'bg-violet-bg text-violet' },
  campaign: { icon: MegaphoneIcon, tone: 'bg-chip text-chip-ink' },
  system: { icon: Cog6ToothIcon, tone: 'bg-surface-3 text-muted' },
}

export default function NotificationsPage() {
  const qc = useQueryClient()
  const router = useRouter()
  const { t, lang, locale, fmtRelative } = useT(messages)
  const [filter, setFilter] = useState('all')

  // The Unread tab is filtered on the server (own pages, own "load more").
  const unreadOnly = filter === 'unread'
  const listKey = ['notifications-all', unreadOnly]
  const { data, isLoading, isError, refetch, isFetching, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery<NotifPage>(listKey,
    ({ pageParam }) => axios.get(`/api/notifications?limit=50${unreadOnly ? '&unread=1' : ''}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ''}`).then(r => r.data),
    { getNextPageParam: last => last?.next_before || undefined })
  const notifications: Notification[] = (data?.pages || []).flatMap(p => p.notifications || [])

  const invalidate = () => { qc.invalidateQueries('notifications-all'); qc.invalidateQueries('notifications') }

  const markAllMut = useMutation(
    () => axios.put('/api/notifications', { action: 'mark_all_read' }),
    { onSuccess: () => { invalidate(); toast.success(t('marked_all')) }, onError: () => { toast.error(t('mark_failed')) } }
  )

  const markOneMut = useMutation(
    (id: string) => axios.put(`/api/notifications`, { action: 'mark_read', id }),
    { onSuccess: invalidate }
  )

  const deleteMut = useMutation(
    (id: string) => axios.delete('/api/notifications', { data: { id } }),
    {
      onMutate: async (id: string) => {
        await qc.cancelQueries(listKey)
        const prev = qc.getQueryData<any>(listKey)
        qc.setQueryData(listKey, (old: any) => old?.pages
          ? { ...old, pages: old.pages.map((p: NotifPage) => ({ ...p, notifications: (p.notifications || []).filter((n: Notification) => n.id !== id) })) }
          : old)
        return { prev }
      },
      onError: (_e, _id, ctx: any) => { if (ctx?.prev) qc.setQueryData(listKey, ctx.prev); toast.error(t('delete_failed')) },
      onSuccess: () => { toast.success(t('deleted')) },
      onSettled: invalidate,
    }
  )

  const firstPage = data?.pages?.[0]
  const unreadCount = typeof firstPage?.unread_count === 'number' ? firstPage.unread_count : notifications.filter(n => !n.is_read).length

  const filtered = filter === 'unread'
    ? notifications.filter(n => !n.is_read)
    : filter === 'all' ? notifications
    : notifications.filter(n => n.type === filter)

  const groups = useMemo(() => {
    const dayFmt = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' })
    const out: { key: string; label: string; items: Notification[] }[] = []
    for (const n of filtered) {
      const d = new Date(n.created_at)
      const key = d.toDateString()
      let g = out.find(x => x.key === key)
      if (!g) {
        g = { key, label: isToday(d) ? t('today') : isYesterday(d) ? t('yesterday') : dayFmt.format(d), items: [] }
        out.push(g)
      }
      g.items.push(n)
    }
    return out
  }, [filtered, locale, t])

  const open = (n: Notification) => {
    if (!n.is_read) markOneMut.mutate(n.id)
    if (!n.link) return
    if (n.link.startsWith('/') && !n.link.startsWith('//')) router.push(n.link)
    else if (/^https?:\/\//i.test(n.link)) window.location.href = n.link
  }

  const count = (type: string) => notifications.filter(n => n.type === type).length
  const tabs = [
    { id: 'all', label: t('f_all'), count: (!unreadOnly && notifications.length) || undefined },
    { id: 'unread', label: t('f_unread'), count: unreadCount || undefined },
    { id: 'message', label: t('f_message'), count: count('message') || undefined },
    { id: 'campaign', label: t('f_campaign'), count: count('campaign') || undefined },
    { id: 'success', label: t('f_success'), count: count('success') || undefined },
    { id: 'warning', label: t('f_warning'), count: count('warning') || undefined },
  ]

  return (
    <DashboardLayout>
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5">
        <PageHeader
          eyebrow={t('eyebrow')}
          title={t('title')}
          description={isLoading ? undefined : unreadCount > 0 ? t('unread_n', { n: unreadCount }) : t('all_read')}
          actions={unreadCount > 0 ? (
            <Button variant="secondary" icon={CheckIcon} loading={markAllMut.isLoading} onClick={() => markAllMut.mutate()}>{t('mark_all')}</Button>
          ) : undefined}
        />

        <div className="-mx-1 overflow-x-auto px-1 scrollbar-none">
          <Tabs variant="pills" size="sm" value={filter} onChange={setFilter} tabs={tabs} aria-label={t('filters')} />
        </div>

        {isLoading ? (
          <Card padding="none" className="divide-y divide-line-soft">
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="flex items-start gap-3 p-4">
                <Skeleton className="h-10 w-10 rounded-xl" />
                <div className="flex flex-1 flex-col gap-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-3/4" /></div>
              </div>
            ))}
          </Card>
        ) : isError ? (
          <EmptyState variant="card" icon={ExclamationTriangleIcon} title={t('error')}
            action={<Button variant="secondary" icon={ArrowPathIcon} loading={isFetching} onClick={() => refetch()}>{t('retry')}</Button>} />
        ) : filtered.length === 0 ? (
          notifications.length === 0
            ? <EmptyState variant="card" icon={BellIcon} title={t('empty')} description={t('empty_d')} />
            : <EmptyState variant="card" icon={BellIcon} title={t('empty_filter')} description={t('empty_filter_d')}
                action={<Button variant="secondary" onClick={() => setFilter('all')}>{t('show_all')}</Button>} />
        ) : (
          <div className="flex flex-col gap-5">
            {groups.map(g => (
              <section key={g.key} aria-label={g.label} className="flex flex-col gap-2">
                <h2 className="px-1 text-xs font-semibold text-muted">{g.label}</h2>
                <Card padding="none" className="overflow-hidden">
                  <ul className="divide-y divide-line-soft">
                    {g.items.map(n => {
                      const txt = notificationText(n, lang)
                      const st = TYPE_STYLE[n.type || 'info'] || TYPE_STYLE.info
                      const Icon = st.icon
                      return (
                        <li key={n.id} className={cn('group relative flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-surface-2 sm:px-5', !n.is_read && 'bg-chip/30')}>
                          {!n.is_read && <span className="absolute inset-y-3 start-0 w-1 rounded-e-full bg-brand-gradient" aria-hidden="true" />}
                          <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', st.tone)}>
                            <Icon className="h-5 w-5" aria-hidden="true" />
                          </span>
                          <button type="button" onClick={() => open(n)} className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-start">
                            <span className="flex w-full items-start justify-between gap-3">
                              <span className={cn('text-sm', n.is_read ? 'text-body' : 'font-semibold text-ink')}>
                                {txt.title}
                                {!n.is_read && <span className="sr-only"> · {t('unread')}</span>}
                              </span>
                              <time dateTime={n.created_at} className="tabular shrink-0 text-xs text-muted">
                                {fmtRelative(n.created_at)}
                              </time>
                            </span>
                            {txt.body && <span className="line-clamp-2 text-[13px] text-muted">{txt.body}</span>}
                          </button>
                          <div className="flex shrink-0 items-center gap-1 self-center">
                            {!n.is_read && <span className="h-2 w-2 rounded-full bg-brand-teal" aria-hidden="true" />}
                            <Tooltip content={t('delete')}>
                              <Button
                                size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('delete')}
                                className="text-muted opacity-100 hover:text-danger sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100"
                                onClick={() => deleteMut.mutate(n.id)}
                              />
                            </Tooltip>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </Card>
              </section>
            ))}
            {hasNextPage && (
              <div className="flex justify-center">
                <Button variant="secondary" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>{t('load_more')}</Button>
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}
