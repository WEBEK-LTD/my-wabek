import React from 'react'
import { ArrowPathIcon, ChatBubbleLeftRightIcon, DevicePhoneMobileIcon, FunnelIcon, InboxStackIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Avatar, Button, EmptyState, SearchInput, Skeleton, Tabs, Tooltip } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/inbox'
import type { MessageKey as InboxCopyKey } from '@/locales/dashboard/inbox'
import { formatTime, isAiMessage, previewText } from './utils'
import { formerNumberName } from '@/components/numbers/former-number'
import { ChannelBadge, ChannelDot, CHANNEL_ICON } from '@/components/channels/ChannelBadge'
import channelMessages from '@/locales/dashboard/channels/inbox'
import { displayPhone, isChannel, type Channel } from '@/lib/channels/types'

export type AssignFilter = 'all' | 'mine' | 'unassigned' | 'ai' | 'waiting'

export const STATUS_KEYS: Record<string, InboxCopyKey> = { open: 'st_open', pending: 'st_pending', resolved: 'st_resolved', spam: 'st_spam', all: 'st_all' }
const STATUS_DOT: Record<string, string> = { open: 'bg-brand-teal', pending: 'bg-[#F5A524]', resolved: 'bg-success', spam: 'bg-danger-solid' }

export function ConversationItem({ conv, active, unread, showInboxBadge, onClick, extra }: {
  conv: any; active: boolean; unread: number; showInboxBadge: boolean; onClick: () => void
  /** Extra badges (CRM AI sentiment / intent). */
  extra?: React.ReactNode
}) {
  const { t, lang } = useT(messages)
  const contact = conv.contacts
  const last = conv.last_message
  const inbox = conv.whatsapp_instances
  // Unified inbox: Instagram / Messenger / Telegram / SMS / email conversations.
  const channel: Channel | null = isChannel(conv.channel) && conv.channel !== 'whatsapp' ? conv.channel : null
  const handle = conv.channel_identity?.display_name || (conv.channel_identity?.username ? `@${conv.channel_identity.username}` : null)
  const name = contact?.name || handle || displayPhone(contact?.phone) || conv.channel_identity?.external_id || t('unknown')
  const tags: string[] = Array.isArray(conv.tags) ? conv.tags : []
  const waiting = last?.direction === 'inbound'

  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'group relative flex w-full items-start gap-3 px-4 py-3 text-start transition-colors',
        active ? 'bg-chip/60' : 'hover:bg-surface-2',
      )}
    >
      {active && <span className="absolute inset-y-2 start-0 w-1 rounded-e-full bg-brand-gradient" aria-hidden="true" />}
      <span className="relative shrink-0">
        <Avatar name={name} size="md" />
        {channel && <ChannelDot channel={channel} className="absolute -bottom-0.5 -end-0.5" />}
        {unread > 0 && (
          <span className="tabular absolute -end-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand-gradient px-1 text-[10px] font-bold text-[#04282C] ring-2 ring-surface">
            {unread > 9 ? '9+' : unread}
            <span className="sr-only"> · {t('unread_n', { n: unread })}</span>
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center justify-between gap-2">
          <span className={cn('truncate text-sm', unread > 0 ? 'font-bold text-ink' : 'font-semibold text-ink')} dir="auto">{name}</span>
          <time className={cn('tabular shrink-0 text-[11px]', unread > 0 ? 'font-semibold text-link' : 'text-muted')}>
            {last ? formatTime(last.created_at, lang, t) : ''}
          </time>
        </span>
        <span className={cn('flex items-center gap-1 truncate text-[13px]', unread > 0 || waiting ? 'text-body' : 'text-muted')}>
          {last?.direction === 'outbound' && <span className="shrink-0 text-muted">{t('you')}:</span>}
          {isAiMessage(last) && <SparklesIcon className="h-3.5 w-3.5 shrink-0 text-violet" aria-label={t('ai_badge')} />}
          <span className="truncate" dir="auto">{previewText(last, t)}</span>
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1">
          <span className="inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 py-0.5 text-[10.5px] font-medium text-muted">
            <span className={cn('h-1.5 w-1.5 rounded-full', STATUS_DOT[conv.status] || 'bg-muted')} aria-hidden="true" />
            {STATUS_KEYS[conv.status] ? t(STATUS_KEYS[conv.status]) : conv.status}
          </span>
          {(conv.priority === 'high' || conv.priority === 'urgent') && (
            <span className={cn('rounded-full px-2 py-0.5 text-[10.5px] font-semibold', conv.priority === 'urgent' ? 'bg-danger-bg text-danger' : 'bg-warning-bg text-warning')}>
              {conv.priority === 'urgent' ? t('priority_urgent') : t('priority_high')}
            </span>
          )}
          {conv.assigned_user?.name && (
            <span className="rounded-full bg-violet-bg px-2 py-0.5 text-[10.5px] font-medium text-violet">@{conv.assigned_user.name.split(' ')[0]}</span>
          )}
          {tags.slice(0, 2).map(tag => (
            <span key={tag} className="max-w-[90px] truncate rounded-full bg-chip px-2 py-0.5 text-[10.5px] font-medium text-chip-ink">#{tag}</span>
          ))}
          {tags.length > 2 && <span className="text-[10.5px] text-muted">+{tags.length - 2}</span>}
          {channel && <ChannelBadge channel={channel} account={conv.channel_account?.name || null} size="xs" className="max-w-[160px]" />}
          {extra}
          {showInboxBadge && inbox && (
            <span className="inline-flex max-w-[110px] items-center gap-1 truncate rounded-full border border-line px-2 py-0.5 text-[10.5px] text-muted">
              <DevicePhoneMobileIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate" dir="auto">{inbox.display_name || inbox.phone_number}</span>
            </span>
          )}
          {conv.former_number && (
            <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-[10.5px] font-medium text-warning">
              <DevicePhoneMobileIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{t('former_number', { name: formerNumberName(conv.former_number) })}</span>
            </span>
          )}
        </span>
      </span>
    </button>
  )
}

export interface ConversationListProps {
  conversations: any[]
  totalCount: number
  loading: boolean
  activeId?: string | null
  /** Unread per conversation id. */
  unreadCounts: Record<string, number>
  /** Unread of all inboxes, conversations on other channels included. */
  totalUnread: number
  inboxes: any[]
  canSeeAll: boolean
  selectedInbox: string | null
  onSwitchInbox: (id: string | null) => void
  searchQ: string
  onSearch: (q: string) => void
  statusFilter: string
  onStatusFilter: (s: string) => void
  assignFilter: AssignFilter
  onAssignFilter: (f: AssignFilter) => void
  onRefresh: () => void
  /** Everything but the status back to "all": search, person, number, channel and extra filters. */
  onClearFilters: () => void
  onOpen: (conv: any) => void
  /** More conversations on the server (infinite scroll / "Load more"). */
  hasMore?: boolean
  loadingMore?: boolean
  onLoadMore?: () => void
  /** Unified inbox (lib/channels): channels with a connected account; the filter shows when there is one (members limited to numbers see no channels). */
  channels?: Channel[]
  channelFilter?: Channel | null
  onChannelFilter?: (c: Channel | null) => void
  className?: string
  /** Extra filter chips (CRM AI: unhappy / hot leads), applied by the page. */
  extraFilters?: { id: string; label: string; active: boolean; onToggle: () => void }[]
  /** Extra badges per conversation row. */
  itemExtra?: (conv: any) => React.ReactNode
}

export function ConversationList(p: ConversationListProps) {
  const { t } = useT(messages)
  const { t: tc } = useT(channelMessages)
  // The chosen channel stays in the row when its account is removed: it is the way back.
  const channelChoices = p.canSeeAll && p.onChannelFilter
    ? Array.from(new Set<Channel>(['whatsapp', ...(p.channels || []), ...(p.channelFilter ? [p.channelFilter] : [])])) : []
  const filtersActive = !!p.searchQ || p.assignFilter !== 'all' || !!p.channelFilter || (p.canSeeAll && !!p.selectedInbox) || !!p.extraFilters?.some(f => f.active)

  return (
    <section aria-label={t('title')} className={cn('flex min-h-0 flex-col bg-surface', p.className)}>
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-line-soft px-4 pb-3 pt-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="flex items-center gap-2 text-lg font-bold text-ink">
            {t('title')}
            {p.totalCount > 0 && <span className="tabular rounded-full bg-surface-3 px-2 py-0.5 text-xs font-semibold text-muted">{p.totalCount}</span>}
          </h1>
          <Tooltip content={t('refresh')}>
            <Button size="icon-sm" variant="ghost" icon={ArrowPathIcon} aria-label={t('refresh')} onClick={p.onRefresh} />
          </Tooltip>
        </div>

        {p.inboxes.length > 1 && (
          <div className="-mx-4 flex flex-wrap gap-1.5 px-4 pb-0.5" role="group" aria-label={t('inboxes')}>
            {p.canSeeAll && (
              <button
                type="button"
                onClick={() => p.onSwitchInbox(null)}
                aria-pressed={p.selectedInbox === null}
                className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition',
                  p.selectedInbox === null ? 'border-transparent bg-[#04282C] text-[#EAF7F5] dark:bg-[#EAF7F5] dark:text-[#04282C]' : 'border-line text-body hover:border-line-strong hover:bg-surface-2')}
              >
                <InboxStackIcon className="h-3.5 w-3.5" aria-hidden="true" />
                {t('all_inboxes')}
                {p.totalUnread > 0 && p.selectedInbox !== null && (
                  <span className="tabular rounded-full bg-brand-gradient px-1.5 text-[10px] font-bold text-[#04282C]">{p.totalUnread}</span>
                )}
              </button>
            )}
            {p.inboxes.map((inbox: any) => (
              <button
                key={inbox.id}
                type="button"
                onClick={() => p.onSwitchInbox(inbox.id)}
                aria-pressed={p.selectedInbox === inbox.id}
                className={cn('inline-flex max-w-[180px] shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition',
                  p.selectedInbox === inbox.id ? 'border-transparent bg-[#04282C] text-[#EAF7F5] dark:bg-[#EAF7F5] dark:text-[#04282C]' : 'border-line text-body hover:border-line-strong hover:bg-surface-2')}
              >
                <DevicePhoneMobileIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate" dir="auto">{inbox.name}</span>
                {inbox.unread > 0 && <span className="tabular rounded-full bg-brand-gradient px-1.5 text-[10px] font-bold text-[#04282C]">{inbox.unread}</span>}
              </button>
            ))}
          </div>
        )}

        {channelChoices.length > 1 && (
          <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]" role="group" aria-label={tc('channel_filter')}>
            <button type="button" onClick={() => p.onChannelFilter!(null)} aria-pressed={!p.channelFilter}
              className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition',
                !p.channelFilter ? 'border-transparent bg-chip text-chip-ink' : 'border-line text-body hover:border-line-strong hover:bg-surface-2')}>
              {tc('all_channels')}
            </button>
            {channelChoices.map(c => {
              const Icon = CHANNEL_ICON[c]
              return (
                <button key={c} type="button" onClick={() => p.onChannelFilter!(p.channelFilter === c ? null : c)} aria-pressed={p.channelFilter === c}
                  className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition',
                    p.channelFilter === c ? 'border-transparent bg-chip text-chip-ink' : 'border-line text-body hover:border-line-strong hover:bg-surface-2')}>
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {tc(`ch_${c}` as 'ch_whatsapp')}
                </button>
              )
            })}
          </div>
        )}

        <SearchInput value={p.searchQ} onChange={p.onSearch} placeholder={t('search_ph')} size="sm" aria-label={t('search_ph')} />

        <Tabs
          variant="segmented" size="sm" fullWidth value={p.statusFilter} onChange={p.onStatusFilter}
          aria-label={t('status_filter')}
          tabs={['open', 'pending', 'resolved', 'spam', 'all'].map(s => ({ id: s, label: t(STATUS_KEYS[s]) }))}
        />

        <div className="-mx-4 flex flex-wrap items-center gap-1.5 px-4" role="group" aria-label={t('assign_filter')}>
          <FunnelIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          {(['all', 'mine', 'unassigned', 'ai', 'waiting'] as AssignFilter[]).map(f => (
            <button
              key={f}
              type="button"
              onClick={() => p.onAssignFilter(f)}
              aria-pressed={p.assignFilter === f}
              className={cn('shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition',
                p.assignFilter === f ? 'bg-chip text-chip-ink' : 'text-muted hover:bg-surface-3 hover:text-ink')}
            >
              {t(({ all: 'f_all', mine: 'f_mine', unassigned: 'f_unassigned', ai: 'f_ai', waiting: 'f_waiting' } as const)[f])}
            </button>
          ))}
          {p.extraFilters?.map(f => (
            <button key={f.id} type="button" onClick={f.onToggle} aria-pressed={f.active}
              className={cn('shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition', f.active ? 'bg-violet-bg text-violet' : 'text-muted hover:bg-surface-3 hover:text-ink')}>
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* List — loads the next page when scrolled near the end */}
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={e => {
          const el = e.currentTarget
          if (p.hasMore && !p.loadingMore && p.onLoadMore && el.scrollHeight - el.scrollTop - el.clientHeight < 240) p.onLoadMore()
        }}
      >
        {p.loading ? (
          <div className="flex flex-col gap-1 p-3" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map(i => (
              <div key={i} className="flex items-start gap-3 rounded-2xl p-2">
                <Skeleton circle className="h-10 w-10" />
                <div className="flex flex-1 flex-col gap-2 pt-1"><Skeleton className="h-3.5 w-2/3" /><Skeleton className="h-3 w-full" /></div>
              </div>
            ))}
          </div>
        ) : p.conversations.length === 0 ? (
          filtersActive ? (
            <EmptyState size="sm" icon={FunnelIcon} title={t('no_match')} description={t('no_match_d')} className="py-14"
              action={<div className="flex flex-wrap justify-center gap-2">
                {p.hasMore && p.onLoadMore && <Button size="sm" variant="secondary" loading={p.loadingMore} onClick={p.onLoadMore}>{t('load_more')}</Button>}
                <Button size="sm" variant="secondary" onClick={p.onClearFilters}>{t('clear_filters')}</Button>
              </div>} />
          ) : (
            <EmptyState size="sm" icon={ChatBubbleLeftRightIcon} title={t('no_convs')} description={t('no_convs_d')} className="py-14" />
          )
        ) : (
          <ul className="divide-y divide-line-soft">
            {p.conversations.map(conv => (
              <li key={conv.id}>
                <ConversationItem
                  conv={conv}
                  active={p.activeId === conv.id}
                  unread={p.unreadCounts[conv.id] || 0}
                  showInboxBadge={p.selectedInbox === null && p.inboxes.length > 1}
                  onClick={() => p.onOpen(conv)}
                  extra={p.itemExtra?.(conv)}
                />
              </li>
            ))}
            {p.hasMore && p.onLoadMore && (
              <li className="flex justify-center p-3">
                <Button size="sm" variant="secondary" loading={p.loadingMore} onClick={p.onLoadMore}>{t('load_more')}</Button>
              </li>
            )}
          </ul>
        )}
      </div>
    </section>
  )
}
