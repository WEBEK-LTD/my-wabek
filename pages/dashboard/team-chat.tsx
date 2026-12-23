import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  HashtagIcon, PlusIcon, PaperAirplaneIcon, LinkIcon, ChatBubbleLeftRightIcon, BriefcaseIcon, UserIcon, XMarkIcon, ArrowRightIcon,
  ChatBubbleLeftEllipsisIcon, PencilIcon, TrashIcon, MagnifyingGlassIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Button, Card, EmptyState, Field, Input, Modal, Skeleton, Spinner, Textarea, cn, Floating } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm-automation/team-chat'
import { autoErrorText, autoRetry, PlanLocked, useAutoT } from '@/components/crm-automation/shared'
import { usePlanFeatures } from '@/components/crm/shared'
import { mergeMessages, type ChatRef } from '@/lib/crm-automation/logic'
import { errorBody } from '@/components/campaigns/shared'

interface Channel { id: string; kind: 'channel' | 'dm'; name: string | null; topic: string | null; is_default: boolean; last_message_at: string | null; unread: number; other_id: string | null }
interface ChatPerson { id: string; name: string; avatar_url: string | null; role: string; status: 'available' | 'away' }
interface Msg { id: string; channel_id: string; author_id: string | null; body: string; refs: ChatRef[]; mentions: string[]; edited_at: string | null; deleted: boolean; created_at: string }

const REF_ICON: Record<ChatRef['type'], React.ElementType> = { conversation: ChatBubbleLeftRightIcon, deal: BriefcaseIcon, contact: UserIcon }
const refHref = (r: ChatRef) => (r.type === 'deal' ? `/dashboard/crm/deals?deal=${r.id}` : r.type === 'conversation' ? `/dashboard/chat?contact=${r.id}` : `/dashboard/crm/contacts/${r.id}`)

/** Message body with @[Name](id) mentions highlighted (text only, no HTML). */
function Body({ text, me }: { text: string; me: string }) {
  const parts: React.ReactNode[] = []
  const re = /@\[([^\]]{1,80})\]\(([0-9a-f-]{36})\)/gi
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    parts.push(<span key={m.index} className={cn('rounded px-1 font-medium', m[2] === me ? 'bg-warning-bg text-warning' : 'bg-chip text-chip-ink')}>@{m[1]}</span>)
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return <p className="whitespace-pre-wrap break-words text-sm text-ink" dir="auto">{parts}</p>
}

function RefPicker({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (r: ChatRef) => void }) {
  const { t } = useT(dict)
  const [q, setQ] = useState('')
  const [d, setD] = useState('')
  useEffect(() => { if (open) { setQ(''); setD('') } }, [open])
  useEffect(() => { const h = window.setTimeout(() => setD(q.trim()), 250); return () => window.clearTimeout(h) }, [q])
  const r = useQuery<{ items: (ChatRef & { sub: string | null })[] }>(['team-chat', 'refs', d], () => axios.get('/api/team-chat/refs', { params: { q: d } }).then(x => x.data), { enabled: open && d.length >= 2, retry: false })
  return (
    <Modal open={open} onClose={onClose} size="md" icon={LinkIcon} title={t('link_title')}>
      <div className="flex flex-col gap-3">
        <Input autoFocus icon={MagnifyingGlassIcon} dir="auto" placeholder={t('search_ph')} value={q} onChange={e => setQ(e.target.value)} aria-label={t('search_ph')} />
        {d.length < 2 ? <p className="text-sm text-muted">{t('search_hint')}</p>
          : r.isLoading ? <div className="flex justify-center py-6"><Spinner /></div>
          : !(r.data?.items || []).length ? <p className="text-sm text-muted">{t('no_results')}</p>
          : (
            <ul className="flex max-h-72 flex-col divide-y divide-line-soft overflow-y-auto rounded-card border border-line-soft">
              {r.data!.items.map(it => {
                const I = REF_ICON[it.type]
                return (
                  <li key={`${it.type}:${it.id}`}>
                    <button type="button" onClick={() => { onPick({ type: it.type, id: it.id, label: it.label }); onClose() }} className="flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-surface-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-chip text-chip-ink"><I className="h-4 w-4" aria-hidden="true" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink" dir="auto">{it.label}</span>
                        <span className="block truncate text-xs text-muted" dir="ltr">{t(`ref_${it.type}` as 'ref_deal')}{it.sub ? ` · ${it.sub}` : ''}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
      </div>
    </Modal>
  )
}

function NewChannelModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: Channel) => void }) {
  const { t } = useT(dict)
  const { t: tc } = useAutoT()
  const [name, setName] = useState('')
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (open) { setName(''); setTopic(''); setErr(null) } }, [open])
  const save = async () => {
    setBusy(true); setErr(null)
    try { const r = await axios.post('/api/team-chat/channels', { kind: 'channel', name, topic }); toast.success(t('channel_created')); onCreated(r.data.channel); onClose() }
    catch (e) { setErr(errorBody(e)?.code === 'duplicate_name' ? t('duplicate_name') : autoErrorText(e, tc)) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} size="sm" icon={HashtagIcon} title={t('new_channel')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={busy} disabled={!name.trim()} onClick={save}>{tc('save')}</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save() }}>
        <Field label={t('channel_name')} required><Input autoFocus dir="auto" maxLength={60} placeholder={t('channel_name_ph')} value={name} onChange={e => setName(e.target.value)} startAdornment={<span className="text-muted">#</span>} /></Field>
        <Field label={t('topic')}><Input dir="auto" maxLength={200} value={topic} onChange={e => setTopic(e.target.value)} /></Field>
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      </form>
    </Modal>
  )
}

function Thread({ channel, people, me, onBack }: { channel: Channel; people: ChatPerson[]; me: string; onBack: () => void }) {
  const { t, fmtTime, fmtDate } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [text, setText] = useState('')
  const [refs, setRefs] = useState<ChatRef[]>([])
  const [picking, setPicking] = useState(false)
  const [sending, setSending] = useState(false)
  const [mention, setMention] = useState<{ q: string; start: number } | null>(null)
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null)
  const msgsRef = useRef(msgs)
  msgsRef.current = msgs
  // Newest message received by loading or polling. Sending does not move it: a colleague may have written just before.
  const cursor = useRef(new Date(0).toISOString())
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const composerRef = useRef<HTMLFormElement>(null)
  const byId = useMemo(() => new Map(people.map(p => [p.id, p])), [people])
  const other = channel.kind === 'dm' ? byId.get(channel.other_id || '') : null
  const title = channel.kind === 'dm' ? other?.name || '—' : `#${channel.name}`

  const markRead = useCallback((until: string) => { axios.post(`/api/team-chat/channels/${channel.id}/read`, { until }).then(() => qc.invalidateQueries(['team-chat', 'channels'])).catch(() => {}) }, [channel.id, qc])
  const scrollDown = () => window.requestAnimationFrame(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight })

  useEffect(() => {
    let alive = true
    setLoading(true); setError(null); setMsgs([]); setText(''); setRefs([])
    axios.get(`/api/team-chat/channels/${channel.id}/messages`).then(r => {
      if (!alive) return
      setMsgs(r.data.messages); setHasMore(r.data.has_more); setLoading(false); scrollDown()
      const last = r.data.messages[r.data.messages.length - 1]
      if (last) { cursor.current = last.created_at; markRead(last.created_at) }
    }).catch(e => { if (alive) { setError(e); setLoading(false) } })
    return () => { alive = false }
  }, [channel.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Poll for new messages every 5 s.
  useEffect(() => {
    if (loading || error) return
    const i = window.setInterval(async () => {
      try {
        const r = await axios.get(`/api/team-chat/channels/${channel.id}/messages`, { params: { after: cursor.current } })
        const got: Msg[] = r.data.messages
        if (got.length) cursor.current = got[got.length - 1].created_at
        if (got.some(x => !msgsRef.current.some(y => y.id === x.id))) {
          const el = listRef.current
          const atBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80
          setMsgs(m => mergeMessages(m, got))
          if (atBottom) scrollDown()
          markRead(cursor.current)
        }
      } catch { /* next tick */ }
    }, 5000)
    return () => window.clearInterval(i)
  }, [channel.id, loading, error, markRead])

  const older = async () => {
    const first = msgs[0]
    if (!first) return
    const r = await axios.get(`/api/team-chat/channels/${channel.id}/messages`, { params: { before: first.created_at } })
    setMsgs(m => mergeMessages(m, r.data.messages)); setHasMore(r.data.has_more)
  }
  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    try {
      const r = await axios.post(`/api/team-chat/channels/${channel.id}/messages`, { body, refs })
      setMsgs(m => mergeMessages(m, [r.data.message])); setText(''); setRefs([]); scrollDown(); qc.invalidateQueries(['team-chat', 'channels'])
    } catch (e) { toast.error(autoErrorText(e, tc) || t('send_failed')) } finally { setSending(false) }
  }
  const onType = (v: string, caret: number) => {
    setText(v)
    const before = v.slice(0, caret)
    const m = before.match(/(^|\s)@([^\s@]{0,30})$/)
    setMention(m ? { q: m[2].toLowerCase(), start: caret - m[2].length - 1 } : null)
  }
  const pickMention = (p: ChatPerson) => {
    if (!mention) return
    const caret = inputRef.current?.selectionStart ?? text.length
    const token = `@[${p.name.replace(/[[\]()]/g, '')}](${p.id}) `
    setText(text.slice(0, mention.start) + token + text.slice(caret)); setMention(null)
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }
  const suggestions = mention ? people.filter(p => p.id !== me && p.name.toLowerCase().includes(mention.q)).slice(0, 6) : []
  const saveEdit = async () => {
    if (!editing) return
    try { const r = await axios.patch(`/api/team-chat/messages/${editing.id}`, { body: editing.body }); setMsgs(m => m.map(x => (x.id === editing.id ? r.data.message : x))); setEditing(null) }
    catch (e) { toast.error(autoErrorText(e, tc)) }
  }
  const remove = async (id: string) => {
    try { await axios.delete(`/api/team-chat/messages/${id}`); setMsgs(m => m.map(x => (x.id === id ? { ...x, deleted: true, body: '', refs: [] } : x))) }
    catch (e) { toast.error(autoErrorText(e, tc)) }
  }
  const dayLabel = (iso: string) => {
    const d = new Date(iso); const n = new Date()
    const y = new Date(n); y.setDate(n.getDate() - 1)
    if (d.toDateString() === n.toDateString()) return t('today')
    if (d.toDateString() === y.toDateString()) return t('yesterday')
    return fmtDate(iso)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-3 border-b border-line-soft px-4 py-3">
        <button type="button" onClick={onBack} className="rounded-lg p-1.5 text-muted hover:bg-surface-3 hover:text-ink md:hidden" aria-label={t('back')}><ArrowRightIcon className="h-5 w-5 ltr:rotate-180" /></button>
        {channel.kind === 'dm' && other ? <Avatar name={other.name} src={other.avatar_url} size="sm" status={other.status === 'away' ? 'away' : 'online'} />
          : <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-chip text-chip-ink"><HashtagIcon className="h-4 w-4" aria-hidden="true" /></span>}
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold text-ink" dir="auto">{channel.kind === 'dm' ? title : channel.name}</h2>
          <p className="truncate text-xs text-muted" dir="auto">{channel.kind === 'dm' ? (other ? tc(`status_${other.status}` as 'status_away') : '') : channel.topic || t('members_all')}</p>
        </div>
      </header>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        {loading ? <div className="space-y-4">{[0, 1, 2].map(i => <div key={i} className="flex gap-3"><Skeleton className="h-8 w-8 rounded-full" /><div className="flex-1 space-y-2"><Skeleton className="h-3 w-32" /><Skeleton className="h-4 w-2/3" /></div></div>)}</div>
          : error ? <LoadError size="sm" title={t('load_failed')} description={autoErrorText(error, tc)} />
          : !msgs.length ? <EmptyState size="sm" icon={ChatBubbleLeftEllipsisIcon} title={t('empty_channel')} description={t('empty_channel_desc')} />
          : (
            <ol className="flex flex-col gap-1">
              {hasMore && <li className="mb-2 text-center"><Button size="xs" variant="ghost" onClick={older}>{t('load_older')}</Button></li>}
              {msgs.map((m, i) => {
                const prev = msgs[i - 1]
                const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
                const grouped = !newDay && prev && prev.author_id === m.author_id && Date.parse(m.created_at) - Date.parse(prev.created_at) < 5 * 60_000
                const a = byId.get(m.author_id || '')
                return (
                  <React.Fragment key={m.id}>
                    {newDay && <li className="my-3 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line-soft" />{dayLabel(m.created_at)}<span className="h-px flex-1 bg-line-soft" /></li>}
                    <li className={cn('group flex gap-3 rounded-lg px-2 py-1 hover:bg-surface-2', !grouped && 'mt-2')}>
                      <span className="w-8 shrink-0">{!grouped && <Avatar name={a?.name || '?'} src={a?.avatar_url} size="sm" />}</span>
                      <div className="min-w-0 flex-1">
                        {!grouped && (
                          <p className="flex items-baseline gap-2">
                            <span className="text-sm font-semibold text-ink" dir="auto">{a?.name || '—'}</span>
                            <time className="text-[11px] text-muted" dateTime={m.created_at}>{fmtTime(m.created_at)}</time>
                          </p>
                        )}
                        {m.deleted ? <p className="text-sm italic text-muted">{t('deleted_msg')}</p>
                          : editing?.id === m.id ? (
                            <div className="flex flex-col gap-2">
                              <Textarea rows={2} dir="auto" value={editing.body} onChange={e => setEditing({ id: m.id, body: e.target.value })} aria-label={t('edit_msg')} />
                              <div className="flex gap-2"><Button size="xs" onClick={saveEdit}>{t('save_edit')}</Button><Button size="xs" variant="ghost" onClick={() => setEditing(null)}>{tc('cancel')}</Button></div>
                            </div>
                          ) : <>
                            <Body text={m.body} me={me} />
                            {m.edited_at && <span className="text-[11px] text-muted">({t('edited')})</span>}
                            {m.refs.length > 0 && (
                              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                                {m.refs.map(r => { const I = REF_ICON[r.type]; return (
                                  <li key={`${r.type}:${r.id}`}>
                                    <Link href={refHref(r)} className="inline-flex max-w-[260px] items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink hover:border-brand-teal">
                                      <I className="h-3.5 w-3.5 shrink-0 text-chip-ink" aria-hidden="true" /><span className="text-muted">{t(`ref_${r.type}` as 'ref_deal')}:</span><span className="truncate" dir="auto">{r.label}</span>
                                    </Link>
                                  </li>
                                ) })}
                              </ul>
                            )}
                          </>}
                      </div>
                      {!m.deleted && m.author_id === me && editing?.id !== m.id && (
                        <span className="flex shrink-0 items-start gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                          <button type="button" aria-label={t('edit_msg')} onClick={() => setEditing({ id: m.id, body: m.body })} className="rounded p-1 text-muted hover:bg-surface-3 hover:text-ink"><PencilIcon className="h-3.5 w-3.5" /></button>
                          <button type="button" aria-label={t('delete_msg')} onClick={() => remove(m.id)} className="rounded p-1 text-muted hover:bg-surface-3 hover:text-danger"><TrashIcon className="h-3.5 w-3.5" /></button>
                        </span>
                      )}
                    </li>
                  </React.Fragment>
                )
              })}
            </ol>
          )}
      </div>
      <form ref={composerRef} className="relative border-t border-line-soft p-3" onSubmit={e => { e.preventDefault(); send() }}>
        {suggestions.length > 0 && (
          <Floating open anchor={composerRef} placement="top" gap={4} as="ul" className="ms-3 w-64 overflow-hidden rounded-card border border-line bg-surface shadow-lg" role="listbox" aria-label={t('mention_hint')}>
            {suggestions.map(p => (
              <li key={p.id}><button type="button" role="option" aria-selected="false" onMouseDown={e => { e.preventDefault(); pickMention(p) }} className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-surface-2">
                <Avatar name={p.name} src={p.avatar_url} size="xs" /><span className="truncate" dir="auto">{p.name}</span>
              </button></li>
            ))}
          </Floating>
        )}
        {refs.length > 0 && (
          <ul className="mb-2 flex flex-wrap gap-1.5">
            {refs.map(r => { const I = REF_ICON[r.type]; return (
              <li key={`${r.type}:${r.id}`} className="inline-flex items-center gap-1.5 rounded-lg bg-chip px-2 py-1 text-xs text-chip-ink">
                <I className="h-3.5 w-3.5" aria-hidden="true" /><span className="max-w-[180px] truncate" dir="auto">{r.label}</span>
                <button type="button" aria-label={tc('remove')} onClick={() => setRefs(x => x.filter(y => !(y.type === r.type && y.id === r.id)))}><XMarkIcon className="h-3.5 w-3.5" /></button>
              </li>
            ) })}
          </ul>
        )}
        <div className="flex items-end gap-2">
          <Button type="button" size="icon" variant="ghost" icon={LinkIcon} aria-label={t('link')} disabled={refs.length >= 5} onClick={() => setPicking(true)} />
          <textarea ref={inputRef} rows={1} dir="auto" value={text} maxLength={4000}
            placeholder={channel.kind === 'dm' ? t('write_dm', { name: other?.name || '' }) : t('write', { channel: channel.name || '' })}
            aria-label={channel.kind === 'dm' ? t('write_dm', { name: other?.name || '' }) : t('write', { channel: channel.name || '' })}
            onChange={e => onType(e.target.value, e.target.selectionStart)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !suggestions.length) { e.preventDefault(); send() } if (e.key === 'Escape') setMention(null) }}
            className="max-h-40 min-h-[44px] flex-1 resize-none rounded-btn border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand-teal focus:outline-none" />
          <Button type="submit" size="icon" icon={PaperAirplaneIcon} aria-label={t('send')} loading={sending} disabled={!text.trim()} className="rtl:[&_svg]:-scale-x-100" />
        </div>
        <p className="mt-1.5 hidden text-[11px] text-muted sm:block">{t('mention_hint')}</p>
      </form>
      <RefPicker open={picking} onClose={() => setPicking(false)} onPick={r => setRefs(x => (x.some(y => y.type === r.type && y.id === r.id) ? x : [...x, r].slice(0, 5)))} />
    </div>
  )
}

export default function TeamChatPage() {
  const { t } = useT(dict)
  const { t: tc } = useAutoT()
  const router = useRouter()
  const qc = useQueryClient()
  const plan = usePlanFeatures()
  const feats = useQuery('plan-features', () => axios.get('/api/billing/plan-features').then(r => r.data), { staleTime: 60_000, retry: false })
  const allowed = (feats.data?.features as Record<string, unknown> | undefined)?.allow_team_chat === true
  const q = useQuery<{ me: string; channels: Channel[]; people: ChatPerson[] }>(['team-chat', 'channels'], () => axios.get('/api/team-chat/channels').then(r => r.data),
    { retry: autoRetry, refetchInterval: 15_000, enabled: allowed })
  const [active, setActive] = useState<string | null>(null)
  const [mobileThread, setMobileThread] = useState(false)
  const [creating, setCreating] = useState(false)
  const channels = q.data?.channels || []
  const people = q.data?.people || []
  const me = q.data?.me || ''

  useEffect(() => {
    const id = typeof router.query.channel === 'string' ? router.query.channel : null
    if (id && channels.some(c => c.id === id)) { setActive(id); setMobileThread(true) }
    else if (!active && channels.length) setActive(channels[0].id)
  }, [router.query.channel, channels]) // eslint-disable-line react-hooks/exhaustive-deps
  const open = (id: string) => { setActive(id); setMobileThread(true); router.replace({ pathname: router.pathname, query: { channel: id } }, undefined, { shallow: true }) }
  const openDm = async (personId: string) => {
    const existing = channels.find(c => c.kind === 'dm' && c.other_id === personId)
    if (existing) return open(existing.id)
    try { const r = await axios.post('/api/team-chat/channels', { kind: 'dm', member_id: personId }); await qc.invalidateQueries(['team-chat', 'channels']); open(r.data.channel.id) }
    catch (e) { toast.error(autoErrorText(e, tc)) }
  }
  const channel = channels.find(c => c.id === active) || null
  const byId = new Map(people.map(p => [p.id, p]))
  const rooms = channels.filter(c => c.kind === 'channel')
  const dmPeople = people.filter(p => p.id !== me)

  return (
    <DashboardLayout>
      <div className="space-y-4">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold text-ink">{t('title')}</h1>
          <p className="max-w-3xl text-sm text-body">{t('desc')}</p>
        </header>
        {feats.isLoading || (allowed && q.isLoading) ? <Card className="h-[60vh]"><Skeleton className="h-full" /></Card>
          : !allowed && plan.loaded ? <PlanLocked plan="business" />
          : q.isError ? <Card><LoadError title={t('load_failed')} description={autoErrorText(q.error, tc)} onRetry={() => q.refetch()} /></Card>
          : (
            <Card padding="none" className="grid h-[calc(100vh-260px)] min-h-[480px] grid-cols-1 overflow-hidden md:grid-cols-[280px_minmax(0,1fr)]">
              <nav className={cn('flex min-h-0 flex-col border-line-soft md:border-e', mobileThread ? 'hidden md:flex' : 'flex')} aria-label={t('title')}>
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  <div className="mb-1 flex items-center justify-between px-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">{t('channels')}</h2>
                    <button type="button" onClick={() => setCreating(true)} className="rounded p-1 text-muted hover:bg-surface-3 hover:text-ink" aria-label={t('new_channel')}><PlusIcon className="h-4 w-4" /></button>
                  </div>
                  <ul className="mb-4 flex flex-col gap-0.5">
                    {rooms.map(c => (
                      <li key={c.id}>
                        <button type="button" onClick={() => open(c.id)} aria-current={c.id === active ? 'page' : undefined}
                          className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm', c.id === active ? 'bg-chip text-chip-ink' : 'text-body hover:bg-surface-2', c.unread > 0 && 'font-semibold text-ink')}>
                          <HashtagIcon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="flex-1 truncate" dir="auto">{c.name}</span>
                          {c.unread > 0 && <span className="rounded-full bg-brand-teal px-1.5 text-[11px] font-semibold text-[#04282C] tabular" aria-label={t('unread_n', { n: c.unread })}>{c.unread}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <h2 className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted">{t('direct')}</h2>
                  {!dmPeople.length ? <p className="px-2 text-xs text-muted">{t('no_dm_people')}</p> : (
                    <ul className="flex flex-col gap-0.5">
                      {dmPeople.map(p => {
                        const dm = channels.find(c => c.kind === 'dm' && c.other_id === p.id)
                        return (
                          <li key={p.id}>
                            <button type="button" onClick={() => openDm(p.id)} aria-current={dm && dm.id === active ? 'page' : undefined} aria-label={t('start_dm', { name: p.name })}
                              className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm', dm && dm.id === active ? 'bg-chip text-chip-ink' : 'text-body hover:bg-surface-2', (dm?.unread || 0) > 0 && 'font-semibold text-ink')}>
                              <Avatar name={p.name} src={p.avatar_url} size="xs" status={p.status === 'away' ? 'away' : 'online'} />
                              <span className="flex-1 truncate" dir="auto">{p.name}</span>
                              {(dm?.unread || 0) > 0 && <span className="rounded-full bg-brand-teal px-1.5 text-[11px] font-semibold text-[#04282C] tabular">{dm!.unread}</span>}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </nav>
              <section className={cn('min-h-0', mobileThread ? 'block' : 'hidden md:block')} aria-label={channel ? (channel.kind === 'dm' ? byId.get(channel.other_id || '')?.name : channel.name) || '' : t('pick_channel')}>
                {channel ? <Thread key={channel.id} channel={channel} people={people} me={me} onBack={() => setMobileThread(false)} />
                  : <EmptyState icon={ChatBubbleLeftRightIcon} title={t('pick_channel')} className="h-full" />}
              </section>
            </Card>
          )}
      </div>
      <NewChannelModal open={creating} onClose={() => setCreating(false)} onCreated={c => { qc.invalidateQueries(['team-chat', 'channels']); open(c.id) }} />
    </DashboardLayout>
  )
}
