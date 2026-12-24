// Group inbox: groups on the start side, the selected group's thread on the other.
import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery, useQueryClient } from 'react-query'
import {
  ArrowLeftIcon, ChatBubbleLeftRightIcon, LockClosedIcon, PaperAirplaneIcon, SpeakerXMarkIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, EmptyState, SearchInput, Skeleton, Textarea, cn } from '@/components/ui'
import { MediaBubbleContent } from '@/components/inbox/MessageBubble'
import { clockTime } from '@/components/inbox/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/groups'
import { groupName, groupsError, type Group, type GroupMessage } from './shared'

export function GroupInbox({ groups, canEdit, loading, onSync, syncing }: {
  groups: Group[]; canEdit: boolean; loading: boolean; onSync?: () => void; syncing?: boolean
}) {
  const { t, fmtRelative, fmtNumber } = useT(messages)
  const [q, setQ] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? groups.filter(g => groupName(g).toLowerCase().includes(s)) : groups
  }, [groups, q])
  const active = groups.find(g => g.id === activeId) || null

  return (
    <div className="flex min-h-[520px] overflow-hidden rounded-panel border border-line bg-surface shadow-card">
      <aside className={cn('w-full shrink-0 flex-col md:flex md:w-[320px] md:border-e md:border-line-soft', active ? 'hidden' : 'flex')} aria-label={t('tab_groups')}>
        <div className="border-b border-line-soft p-3">
          <SearchInput size="sm" value={q} onChange={setQ} placeholder={t('search_groups')} aria-label={t('search_groups')} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex flex-col gap-3 p-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-12 w-full rounded-xl" />)}</div>
          ) : groups.length === 0 ? (
            <EmptyState size="sm" icon={UserGroupIcon} title={t('no_groups_title')} description={t('no_groups_desc')}
              action={onSync ? <Button size="sm" variant="secondary" loading={syncing} onClick={onSync}>{t('sync')}</Button> : undefined} />
          ) : list.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted">{t('no_match')}</p>
          ) : (
            <ul className="divide-y divide-line-soft">
              {list.map(g => (
                <li key={g.id}>
                  <button type="button" onClick={() => setActiveId(g.id)} aria-current={g.id === activeId || undefined}
                    className={cn('flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-surface-2', g.id === activeId && 'bg-chip/60')}>
                    <Avatar name={groupName(g)} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-ink" dir="auto">{groupName(g)}</span>
                        <span className="shrink-0 text-[11.5px] text-muted">{g.last_message_at ? fmtRelative(g.last_message_at) : ''}</span>
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1 truncate text-[13px] text-muted" dir="auto">
                          {!g.inbox_enabled && <SpeakerXMarkIcon className="h-3.5 w-3.5 shrink-0" aria-label={t('muted')} />}
                          <span className="truncate">{g.last_message_preview || t('members_n', { n: fmtNumber(g.size) })}</span>
                        </span>
                        {g.unread > 0 && <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-brand-teal px-1.5 text-[11px] font-semibold text-white">{g.unread > 99 ? '99+' : g.unread}</span>}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
      {active ? <Thread key={active.id} group={active} canEdit={canEdit} onBack={() => setActiveId(null)} /> : (
        <div className="hidden flex-1 flex-col items-center justify-center gap-3 bg-canvas p-8 text-center md:flex">
          <span className="flex h-16 w-16 items-center justify-center rounded-[22px] bg-brand-gradient text-[#04282C] shadow-glow"><ChatBubbleLeftRightIcon className="h-8 w-8" aria-hidden="true" /></span>
          <h2 className="text-lg font-bold text-ink">{t('select_group')}</h2>
          <p className="max-w-xs text-sm text-muted">{t('select_group_d')}</p>
        </div>
      )}
    </div>
  )
}

function Thread({ group, canEdit, onBack }: { group: Group; canEdit: boolean; onBack: () => void }) {
  const { t, lang, fmtNumber, fmtDateTime } = useT(messages)
  const qc = useQueryClient()
  // Every message seen since the thread was opened: a new one pushes an old one off the newest page.
  const [byId, setById] = useState<Record<string, GroupMessage>>({})
  const keep = (list: GroupMessage[]) => setById(prev => ({ ...prev, ...Object.fromEntries(list.map(m => [m.id, m])) }))
  const firstPage = useRef(true)
  const [hasOlder, setHasOlder] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const { data, isLoading, error, refetch } = useQuery<{ messages: GroupMessage[]; has_more: boolean }>(
    ['wa-group-messages', group.id],
    () => axios.get(`/api/wa-groups/${group.id}/messages`).then(r => r.data),
    { refetchInterval: 8000, onSuccess: d => { keep(d.messages); if (firstPage.current) { firstPage.current = false; setHasOlder(d.has_more) } qc.invalidateQueries('wa-groups') } },
  )
  const msgs = useMemo(() => Object.values({ ...Object.fromEntries((data?.messages || []).map(m => [m.id, m])), ...byId })
    .sort((a, b) => a.created_at.localeCompare(b.created_at)), [byId, data])
  const lastId = msgs[msgs.length - 1]?.id
  useEffect(() => { const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight }, [lastId])

  const loadOlder = async () => {
    const first = msgs[0]
    if (!first) return
    setLoadingOlder(true)
    try {
      const r = await axios.get(`/api/wa-groups/${group.id}/messages`, { params: { before: first.created_at } })
      keep(r.data.messages || [])
      setHasOlder(!!r.data.has_more)
    } catch (e) { toast.error(groupsError(e)) } finally { setLoadingOlder(false) }
  }
  const send = async () => {
    const v = text.trim()
    if (!v || sending) return
    setSending(true)
    try {
      await axios.post(`/api/wa-groups/${group.id}/messages`, { text: v })
      setText('')
      refetch()
    } catch (e) { toast.error(groupsError(e, t('err_send_failed'))) } finally { setSending(false) }
  }
  const blocked = group.announce && !group.is_admin

  return (
    <section className="flex min-w-0 flex-1 flex-col" aria-label={groupName(group)}>
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line-soft px-3 sm:px-4">
        <Button size="icon-sm" variant="ghost" icon={ArrowLeftIcon} aria-label={t('back')} onClick={onBack} className="md:hidden rtl:[&_svg]:rotate-180" />
        <Avatar name={groupName(group)} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink" dir="auto">{groupName(group)}</p>
          <p className="truncate text-xs text-muted">{t('members_n', { n: fmtNumber(group.size) })}</p>
        </div>
        {group.is_admin && <Badge tone="brand" size="sm">{t('admin')}</Badge>}
        {group.announce && <Badge tone="warning" size="sm" icon={LockClosedIcon} className="hidden sm:inline-flex">{t('admins_only')}</Badge>}
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto bg-canvas px-3 py-4 sm:px-6" aria-busy={isLoading || undefined}>
        {isLoading ? (
          <div className="flex flex-col gap-3">{[0, 1, 2].map(i => <div key={i} className={cn('flex', i % 2 ? 'justify-end' : 'justify-start')}><Skeleton className={cn('h-12 rounded-[18px]', i % 2 ? 'w-1/2' : 'w-2/5')} /></div>)}</div>
        ) : error ? (
          <p role="alert" className="py-10 text-center text-sm text-danger">{groupsError(error, t('load_failed'))}</p>
        ) : msgs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-chip text-chip-ink"><ChatBubbleLeftRightIcon className="h-6 w-6" aria-hidden="true" /></span>
            <p className="text-sm text-muted">{group.inbox_enabled ? t('thread_empty') : t('inbox_off_note')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {hasOlder && <div className="mb-2 flex justify-center"><Button size="xs" variant="secondary" loading={loadingOlder} onClick={loadOlder}>{t('load_older')}</Button></div>}
            {msgs.map(m => {
              const out = m.direction === 'outbound'
              const who = out ? t('you') : (m.sender_name || (m.sender_phone ? `+${m.sender_phone}` : ''))
              return (
                <div key={m.id} className={cn('flex', out ? 'justify-end' : 'justify-start')}>
                  <div className={cn('max-w-[85%] rounded-[18px] px-3.5 py-2 shadow-sm sm:max-w-[70%]', out ? 'rounded-se-md bg-chip text-ink' : 'rounded-ss-md border border-line bg-surface text-ink')}>
                    {who && (
                      <p className={cn('mb-0.5 text-xs font-semibold', out ? 'text-muted' : 'text-brand-ink')}>
                        <span dir="auto">{who}</span>
                        {!out && m.sender_name && m.sender_phone && <bdi dir="ltr" className="ms-1.5 font-normal text-muted">+{m.sender_phone}</bdi>}
                      </p>
                    )}
                    <MediaBubbleContent msg={m} />
                    {m.content && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed" dir="auto">{m.content}</p>}
                    <p className={cn('mt-1 text-[10.5px] text-muted', out ? 'text-end' : 'text-start')} title={fmtDateTime(m.created_at)}>
                      <time dateTime={m.created_at} className="tabular">{clockTime(m.created_at, lang)}</time>
                      {m.status === 'failed' && <span className="ms-1.5 font-medium text-danger">{t('st_failed')}</span>}
                    </p>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      {!canEdit ? null : blocked ? (
        <div className="flex items-center gap-2 border-t border-line-soft bg-surface px-4 py-3 text-[13px] text-muted" role="status">
          <LockClosedIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('cannot_post')}
        </div>
      ) : (
        <div className="flex items-end gap-2 border-t border-line-soft bg-surface p-3">
          <Textarea rows={1} value={text} onChange={e => setText(e.target.value)} placeholder={t('reply_ph')} aria-label={t('reply_ph')} dir="auto" maxLength={4096}
            className="max-h-40 min-h-[42px] flex-1 resize-none"
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
          <Button icon={PaperAirplaneIcon} loading={sending} disabled={!text.trim()} onClick={send} aria-label={t('send')} className="rtl:[&_svg]:-scale-x-100">
            <span className="hidden sm:inline">{t('send')}</span>
          </Button>
        </div>
      )}
    </section>
  )
}
