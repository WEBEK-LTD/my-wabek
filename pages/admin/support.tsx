import React, { useEffect, useRef, useState } from 'react'
import AdminLayout from '@/components/layout/AdminLayout'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, ArrowRightIcon, BookOpenIcon, ChatBubbleLeftRightIcon, CheckIcon, ExclamationTriangleIcon, InboxIcon, PaperAirplaneIcon, SparklesIcon, UserIcon,
} from '@heroicons/react/24/outline'
import {
  Avatar, Badge, Button, Card, Dropdown, EmptyState, Field, Modal, PageHeader, SearchInput, Skeleton, Tabs, Textarea, cn,
} from '@/components/ui'
import type { Tone } from '@/components/ui'
import { useApiError, useAdminT } from '@/components/admin/i18n'
import { ErrorState, InfoTile, Notice } from '@/components/admin/shared'
import { isPlaceholderEmail } from '@/lib/wix-email'
import supportMessages from '@/locales/admin/support'
import impMessages from '@/locales/admin/impersonation'
import { ImpersonateDialog, type ImpersonateTarget } from '@/components/admin/impersonation/ImpersonateDialog'
import { ArrowRightOnRectangleIcon as ImpIcon } from '@heroicons/react/24/outline'

type Status = 'open' | 'pending' | 'resolved' | 'closed'
type Priority = 'low' | 'normal' | 'high' | 'urgent'
interface TicketUser { contact_email?: string | null; id?: string | null; name?: string | null; email?: string | null; created_at?: string | null }
interface Ticket {
  user_id?: string | null
  id: string; ticket_number: string | number; subject: string; status: Status; created_at: string; updated_at: string
  priority?: Priority | null
  users?: TicketUser | null
}
interface ReplyResults {
  email?: 'sent' | 'failed' | 'skipped'
  whatsapp?: 'sent' | 'failed' | 'skipped'
  whatsapp_reason?: 'no_phone' | 'no_instance' | 'send_failed' | 'outside_window'
  whatsapp_sender?: 'platform' | 'admin'
}
interface Message { id: string; sender_type: 'admin' | 'user' | 'ai' | string; content: string; created_at: string }

const STATUSES: Status[] = ['open', 'pending', 'resolved', 'closed']
const TONE: Record<Status, Tone> = { open: 'brand', pending: 'warning', resolved: 'success', closed: 'neutral' }
const PRIORITIES: Priority[] = ['low', 'normal', 'high', 'urgent']
const PRIORITY_TONE: Record<Priority, Tone> = { low: 'neutral', normal: 'info', high: 'warning', urgent: 'danger' }
const PAGE_SIZE = 50

export default function AdminSupportPage() {
  const { t, fmtDate, fmtTime, fmtDateTime } = useAdminT(supportMessages)
  const { t: ti } = useAdminT(impMessages)
  const apiError = useApiError()
  const [imp, setImp] = useState<{ target: ImpersonateTarget; ticket: { id: string; number: string | number } } | null>(null)
  const openImp = (tk: Ticket) => {
    const id = tk.users?.id || tk.user_id
    if (!id) return
    setImp({ target: { id, email: tk.users?.email || '', name: tk.users?.name || null }, ticket: { id: tk.id, number: tk.ticket_number } })
  }
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [loadingList, setLoadingList] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [active, setActive] = useState<Ticket | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [loadingMsgs, setLoadingMsgs] = useState(false)
  // One draft per ticket: what is written for one customer never goes to another.
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const reply = (active && drafts[active.id]) || ''
  const setReply = (ticketId: string, v: string) => setDrafts(d => ({ ...d, [ticketId]: v }))
  const [sendingId, setSendingId] = useState<string | null>(null)
  const sending = !!sendingId
  const openId = useRef<string | null>(null)
  const [filterStatus, setFilterStatus] = useState<'all' | Status>('all')
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('') // q, once typing pauses
  const [openCount, setOpenCount] = useState(0)
  const [resolving, setResolving] = useState<Ticket | null>(null)
  const [closingText, setClosingText] = useState('')
  const listReq = useRef(0)
  const [showKnowledge, setShowKnowledge] = useState(false)
  const [knowledge, setKnowledge] = useState('')
  const [builtIn, setBuiltIn] = useState<{ hours: { start: number; end: number; timezone: string }; support_email: string } | null>(null)
  const [savingKnowledge, setSavingKnowledge] = useState(false)
  // Saving replaces the stored text, so it must have been loaded first.
  const [knowledgeState, setKnowledgeState] = useState<'loading' | 'ready' | 'error'>('loading')
  const bottomRef = useRef<HTMLDivElement>(null)

  const statusLabel = (s: Status) => ({ open: t('openAlt'), pending: t('pending'), resolved: t('resolved'), closed: t('closed') })[s] || s
  const priorityLabel = (p: Priority) => ({ low: t('priorityLow'), normal: t('priorityNormal'), high: t('priorityHigh'), urgent: t('priorityUrgent') })[p] || p
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  useEffect(() => { const id = setTimeout(() => setSearch(q.trim()), 300); return () => clearTimeout(id) }, [q])
  useEffect(() => { loadTickets() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [filterStatus, search])

  function openKnowledge() {
    setShowKnowledge(true)
    setKnowledgeState('loading')
    axios.get('/api/admin/support/knowledge')
      .then(r => { setKnowledge(r.data.knowledge || ''); setBuiltIn(r.data.built_in || null); setKnowledgeState('ready') })
      .catch(() => setKnowledgeState('error'))
  }
  useEffect(() => { openId.current = active?.id || null; setMessages([]); if (active) loadMessages(active.id) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [active?.id])
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [messages])

  async function loadTickets() {
    const req = ++listReq.current // an answer for an older search or filter is not shown
    setLoadingList(true)
    try {
      const r = await axios.get('/api/admin/support/tickets', { params: { status: filterStatus, q: search || undefined, limit: PAGE_SIZE, offset: 0 } })
      if (req !== listReq.current) return
      const list: Ticket[] = r.data.tickets || []
      setTickets(list)
      setHasMore(!!r.data.hasMore)
      if (typeof r.data.openCount === 'number') setOpenCount(r.data.openCount)
      // The open ticket may have changed too: a new message of the customer opens it again.
      setActive(a => list.find(x => x.id === a?.id) || a)
      setListError(null)
    } catch (e) { if (req === listReq.current) setListError(apiError(e, t('couldNotLoadTickets'))) }
    if (req === listReq.current) setLoadingList(false)
  }

  async function loadMoreTickets() {
    const req = listReq.current
    setLoadingMore(true)
    try {
      const r = await axios.get('/api/admin/support/tickets', { params: { status: filterStatus, q: search || undefined, limit: PAGE_SIZE, offset: tickets.length } })
      if (req !== listReq.current) { setLoadingMore(false); return }
      const more: Ticket[] = r.data.tickets || []
      setTickets(ts => [...ts, ...more.filter(m => !ts.some(x => x.id === m.id))])
      setHasMore(!!r.data.hasMore)
    } catch (e) { toast.error(apiError(e, t('couldNotLoadTickets'))) }
    setLoadingMore(false)
  }

  async function loadMessages(ticketId: string) {
    setLoadingMsgs(true)
    try {
      const r = await axios.get(`/api/admin/support/messages?ticket_id=${ticketId}`)
      if (openId.current === ticketId) setMessages(r.data.messages || [])
    } catch (e) { if (openId.current === ticketId) { setMessages([]); toast.error(apiError(e, t('couldNotLoadTickets'))) } }
    if (openId.current === ticketId) setLoadingMsgs(false)
  }

  async function sendReply(close?: { ticket: Ticket; text: string }) {
    const target = close?.ticket || active
    const text = close ? close.text : reply
    if (!text.trim() || !target || sending) return
    const id = target.id
    setSendingId(id)
    try {
      const r = await axios.post('/api/admin/support/reply', { ticket_id: id, content: text, ...(close ? { resolve: true } : {}) })
      const res: ReplyResults = r.data?.results || {}
      const parts = [
        res.email === 'sent' ? t('notifyEmailSent') : res.email === 'failed' ? t('notifyEmailFailed') : t('notifyEmailNone'),
        res.whatsapp === 'sent' ? (res.whatsapp_sender === 'platform' ? t('notifyWaSentPlatform') : t('notifyWaSent'))
          : res.whatsapp === 'failed' ? (res.whatsapp_reason === 'outside_window' ? t('notifyWaOutsideWindow') : t('notifyWaFailed'))
          : res.whatsapp_reason === 'no_instance' ? t('notifyWaNoInstance') : t('notifyWaNoPhone'),
      ]
      const msg = `${t('replySaved')} — ${parts.join(' · ')}`
      if (res.email === 'failed' || res.whatsapp === 'failed') toast(msg, { icon: '⚠️', duration: 7000 })
      else toast.success(msg, { duration: 5000 })
      if (close) setResolving(null)
      else setReply(id, '')
      const status = r.data?.status as Status | undefined
      if (status) setActive(a => (a?.id === id ? { ...a, status } : a))
      if (openId.current === id) await loadMessages(id)
      await loadTickets()
    } catch (e) { toast.error(apiError(e, t('failedSend'))) }
    setSendingId(null)
  }

  async function updateStatus(id: string, status: Status) {
    try {
      await axios.put('/api/admin/support/tickets', { id, status })
      setTickets(ts => ts.map(t => (t.id === id ? { ...t, status } : t)))
      setActive(a => (a?.id === id ? { ...a, status } : a))
      setResolving(null)
      loadTickets()
      toast.success(t('ticketMarkedAs', { status: statusLabel(status) }))
    } catch (e) { toast.error(apiError(e, t('couldNotUpdateStatus'))) }
  }

  async function updatePriority(id: string, priority: Priority) {
    try {
      await axios.put('/api/admin/support/tickets', { id, priority })
      setTickets(ts => ts.map(x => (x.id === id ? { ...x, priority } : x)))
      if (active?.id === id) setActive(a => (a ? { ...a, priority } : a))
      toast.success(t('priorityUpdated', { priority: priorityLabel(priority) }))
    } catch (e) { toast.error(apiError(e, t('couldNotUpdatePriority'))) }
  }

  async function saveKnowledge() {
    setSavingKnowledge(true)
    try {
      await axios.post('/api/admin/support/knowledge', { knowledge })
      toast.success(t('aiKnowledgeUpdated'))
      setShowKnowledge(false)
    } catch (e) { toast.error(apiError(e, t('failedSave'))) }
    setSavingKnowledge(false)
  }

  const customer = active?.users
  // Accounts made by the Wix app sign in with an address that has no mailbox.
  const noMailbox = !!active && isPlaceholderEmail(customer?.email) && !customer?.contact_email

  return (
    <AdminLayout title={t('supportTickets')}>
      <PageHeader className="mb-6"
        eyebrow={t('support')}
        title={t('supportTickets')}
        description={t('answerCustomersOnePlace')}
        actions={<>
          <Button variant="secondary" icon={BookOpenIcon} onClick={openKnowledge}>{t('aiKnowledgeBase')}</Button>
          <Button variant="ghost" size="icon" icon={ArrowPathIcon} aria-label={t('refresh')} onClick={() => { loadTickets(); if (active) loadMessages(active.id) }} />
        </>}
      />

      <Card padding="none" className="overflow-hidden">
        <div className="grid lg:h-[calc(100vh-260px)] lg:min-h-[560px] lg:grid-cols-[340px_minmax(0,1fr)] xl:grid-cols-[340px_minmax(0,1fr)_260px]">
          {/* Queue */}
          <aside className={cn('flex min-h-0 flex-col border-line-soft lg:border-e', active && 'hidden lg:flex')} aria-label={t('ticketQueue')}>
            <div className="space-y-3 border-b border-line-soft p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-ink">{t('queue')}</p>
                {openCount > 0 && <Badge tone="danger" size="sm" dot pulse>{t('open2', { openCount })}</Badge>}
              </div>
              <SearchInput size="sm" value={q} onChange={setQ} placeholder={t('searchSubjectNumberCustomer')} />
              <div className="-mx-1 overflow-x-auto px-1 scrollbar-none">
                <Tabs variant="segmented" size="sm" value={filterStatus} onChange={v => setFilterStatus(v as 'all' | Status)} aria-label={t('filterStatus')}
                  tabs={[{ id: 'all', label: t('all') }, ...STATUSES.map(s => ({ id: s, label: statusLabel(s) }))]} />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {loadingList && !tickets.length ? (
                <div className="space-y-2 p-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-16" />)}</div>
              ) : listError ? (
                <div className="p-4"><ErrorState description={listError} onRetry={loadTickets} /></div>
              ) : tickets.length === 0 ? (
                <EmptyState size="sm" icon={InboxIcon} title={q ? t('noResults') : t('noTickets')}
                  description={filterStatus !== 'all' ? t('tryAnotherStatus') : undefined}
                  action={filterStatus !== 'all' || q ? <Button size="sm" variant="secondary" onClick={() => { setFilterStatus('all'); setQ('') }}>{t('showAll')}</Button> : undefined} />
              ) : (
                <ul>
                  {tickets.map(t => (
                    <li key={t.id}>
                      <button type="button" onClick={() => setActive(t)} aria-current={active?.id === t.id || undefined}
                        className={cn('w-full border-b border-line-soft px-4 py-3 text-start transition-colors hover:bg-surface-2',
                          active?.id === t.id && 'bg-chip/50 shadow-[inset_3px_0_0_rgb(var(--brand-teal))] rtl:shadow-[inset_-3px_0_0_rgb(var(--brand-teal))]')}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="tabular text-xs font-semibold text-muted" dir="ltr">#{t.ticket_number}</span>
                          <span className="flex items-center gap-1">
                            {t.priority && t.priority !== 'normal' && <Badge tone={PRIORITY_TONE[t.priority]} size="sm">{priorityLabel(t.priority)}</Badge>}
                            <Badge tone={TONE[t.status]} size="sm">{statusLabel(t.status)}</Badge>
                          </span>
                        </div>
                        <p dir="auto" className="mt-1 truncate text-sm font-medium text-ink">{t.subject}</p>
                        <div className="mt-1.5 flex items-center gap-2">
                          <Avatar name={t.users?.name || t.users?.email || '?'} size="xs" />
                          <span className="min-w-0 flex-1 truncate text-xs text-muted" dir="auto">{t.users?.name || t.users?.email}</span>
                          <span className="shrink-0 text-2xs text-muted">{fmtDate(t.updated_at)}</span>
                        </div>
                      </button>
                    </li>
                  ))}
                  {hasMore && (
                    <li className="p-3 text-center">
                      <Button size="sm" variant="secondary" loading={loadingMore} onClick={loadMoreTickets}>{t('loadMore')}</Button>
                    </li>
                  )}
                </ul>
              )}
            </div>
          </aside>

          {/* Thread */}
          <section className={cn('flex min-h-[520px] min-w-0 flex-col lg:min-h-0', !active && 'hidden lg:flex')} aria-label={t('conversation')}>
            {active ? (
              <>
                <div className="flex flex-wrap items-center gap-3 border-b border-line-soft px-4 py-3 sm:px-5">
                  <Button size="icon-sm" variant="ghost" icon={ArrowRightIcon} className="lg:hidden ltr:[&_svg]:rotate-180" aria-label={t('backList')} onClick={() => setActive(null)} />
                  <div className="min-w-0 flex-1">
                    <h2 className="flex min-w-0 gap-1 text-sm font-semibold text-ink"><span className="shrink-0 tabular text-muted"><bdi>#{active.ticket_number}</bdi> ·</span><span dir="auto" className="min-w-0 truncate">{active.subject}</span></h2>
                    <p className="text-xs text-muted">{t('opened')} {fmtDate(active.created_at)}</p>
                  </div>
                  <Dropdown
                    label={t('changeStatus')}
                    triggerClassName="h-9 gap-2 rounded-xl border border-line px-3 text-sm hover:bg-surface-2"
                    trigger={<><Badge tone={TONE[active.status]} size="sm" dot>{statusLabel(active.status)}</Badge><span className="text-muted">{t('change')}</span></>}
                    items={STATUSES.map(s => ({ label: statusLabel(s), selected: s === active.status, icon: s === active.status ? CheckIcon : undefined, disabled: s === active.status, onClick: () => { if (s === 'resolved') { setClosingText(''); setResolving(active) } else updateStatus(active.id, s) } }))}
                  />
                  {active.priority !== undefined && (() => {
                    const cur: Priority = active.priority || 'normal'
                    return (
                      <Dropdown
                        label={t('changePriority')}
                        triggerClassName="h-9 gap-2 rounded-xl border border-line px-3 text-sm hover:bg-surface-2"
                        trigger={<><Badge tone={PRIORITY_TONE[cur]} size="sm">{priorityLabel(cur)}</Badge><span className="text-muted">{t('priority')}</span></>}
                        items={PRIORITIES.map(p => ({ label: priorityLabel(p), selected: p === cur, icon: p === cur ? CheckIcon : undefined, disabled: p === cur, onClick: () => updatePriority(active.id, p) }))}
                      />
                    )
                  })()}
                  {(active.users?.id || active.user_id) && (
                    <Button size="sm" variant="secondary" icon={ImpIcon} onClick={() => openImp(active)} data-testid="imp-open-ticket">
                      <span className="hidden sm:inline">{ti('actionTicket')}</span>
                      <span className="sr-only sm:hidden">{ti('actionTicket')}</span>
                    </Button>
                  )}
                </div>

                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-canvas/50 px-4 py-5 sm:px-5" aria-live="polite">
                  {loadingMsgs && !messages.length ? (
                    [0, 1, 2].map(i => <Skeleton key={i} className={cn('h-14 w-2/3 rounded-2xl', i % 2 && 'ms-auto')} />)
                  ) : messages.length === 0 ? (
                    <EmptyState size="sm" icon={ChatBubbleLeftRightIcon} title={t('noMessagesTicket')} />
                  ) : messages.map(m => {
                    const mine = m.sender_type === 'admin'
                    const ai = m.sender_type === 'ai'
                    return (
                      <div key={m.id} className={cn('flex gap-2.5', mine && 'flex-row-reverse')}>
                        {!mine && (ai
                          ? <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-bg text-violet"><SparklesIcon className="h-4 w-4" aria-hidden="true" /></span>
                          : <Avatar name={customer?.name || customer?.email || '?'} size="sm" />)}
                        <div className={cn('max-w-[78%]', mine && 'items-end text-end')}>
                          {!mine && <p className="mb-1 text-xs text-muted">{ai ? t('wabekAi') : customer?.name || t('user')}</p>}
                          <div dir="auto" className={cn('whitespace-pre-wrap rounded-2xl px-4 py-2.5 text-start text-sm leading-relaxed',
                            mine ? 'rounded-se-md bg-brand-gradient text-[#04282C]'
                              : ai ? 'rounded-ss-md border border-violet/20 bg-violet-bg text-ink'
                                : 'rounded-ss-md border border-line bg-surface text-ink')}>{m.content}</div>
                          <p className="tabular mt-1 text-2xs text-muted">{fmtTime(m.created_at)}</p>
                        </div>
                      </div>
                    )
                  })}
                  <div ref={bottomRef} />
                </div>

                <div className="border-t border-line-soft p-3 sm:p-4">
                  {noMailbox && <Notice tone="warning" icon={ExclamationTriangleIcon} className="mb-3">{t('noMailbox')}</Notice>}
                  <div className="flex items-end gap-2">
                    <Textarea
                      aria-label={t('reply')}
                      value={reply}
                      onChange={e => setReply(active.id, e.target.value)}
                      disabled={sendingId === active.id}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply() } }}
                      placeholder={t('typeReplyEnterSend')}
                      rows={2}
                      maxLength={10000}
                      className="flex-1 resize-none"
                    />
                    <Button icon={PaperAirplaneIcon} className="rtl:[&_svg]:-scale-x-100" loading={sendingId === active.id} disabled={!reply.trim() || sending} onClick={() => sendReply()}>{t('send')}</Button>
                  </div>
                  <p className="mt-1.5 text-2xs text-muted">{t('customerGetsReplyEmail')}</p>
                </div>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-6">
                <EmptyState icon={ChatBubbleLeftRightIcon} title={t('pickTicket')} description={t('chooseTicketQueueRead')} />
              </div>
            )}
          </section>

          {/* Customer */}
          <aside className="hidden min-h-0 overflow-y-auto border-s border-line-soft p-4 xl:block" aria-label={t('customerDetails')}>
            {active && customer ? (
              <div className="space-y-4">
                <div className="flex flex-col items-center gap-2 text-center">
                  <Avatar name={customer.name || customer.email || '?'} size="lg" />
                  <p className="font-semibold text-ink">{customer.name || '—'}</p>
                  <p dir="ltr" className="break-all text-xs text-muted">{customer.contact_email || customer.email}</p>
                </div>
                <div className="grid gap-2">
                  <InfoTile label={t('ticket')} value={<span dir="ltr" className="tabular">#{active.ticket_number}</span>} />
                  <InfoTile label={t('status')} value={<Badge tone={TONE[active.status]} size="sm">{statusLabel(active.status)}</Badge>} />
                  {active.priority && <InfoTile label={t('priority')} value={<Badge tone={PRIORITY_TONE[active.priority]} size="sm">{priorityLabel(active.priority)}</Badge>} />}
                  <InfoTile label={t('opened2')} value={fmtDateTime(active.created_at)} />
                  <InfoTile label={t('customerSince')} value={fmtDate(customer.created_at)} />
                </div>
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted">
                <UserIcon className="h-6 w-6" aria-hidden="true" />
                {t('customerDetailsAppearHere')}
              </div>
            )}
          </aside>
        </div>
      </Card>

      <Modal
        open={showKnowledge}
        onClose={() => setShowKnowledge(false)}
        size="lg"
        icon={SparklesIcon}
        title={t('wabekAiKnowledgeBase')}
        description={t('extraInformationAiUses')}
        footer={<>
          <Button variant="secondary" onClick={() => setShowKnowledge(false)}>{t('cancel')}</Button>
          <Button loading={savingKnowledge} disabled={knowledgeState !== 'ready'} onClick={saveKnowledge}>{t('saveKnowledge')}</Button>
        </>}
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-line-soft bg-surface-2 p-3.5">
            <p className="eyebrow mb-2">{t('builtKnowledge')}</p>
            <ul className="space-y-1.5 text-xs text-body">
              {[
                t('wabekFeaturesPricing'),
                t('bulkCampaignsChatbotTeam'),
                t('supportsCloudApiWhatsapp'),
                ...(builtIn ? [t('businessHours9am6pm', { start: `${builtIn.hours.start}:00`, end: `${builtIn.hours.end}:00`, tz: builtIn.hours.timezone }),
                t('supportEmailSupportWaabek', { email: builtIn.support_email })] : []),
              ].map(item => <li key={item} className="flex items-center gap-2"><CheckIcon className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />{item}</li>)}
            </ul>
          </div>
          {knowledgeState === 'loading' ? <Skeleton className="h-56" /> : knowledgeState === 'error' ? <ErrorState onRetry={openKnowledge} /> : <Field label={t('customKnowledge')} hint={t('plainTextAiUses')}>
            <Textarea rows={9} value={knowledge} onChange={e => setKnowledge(e.target.value)} className="font-mono text-sm"
              placeholder={t('examplesRefundPolicyFull')} />
          </Field>}
        </div>
      </Modal>

      <Modal
        open={!!resolving}
        onClose={() => setResolving(null)}
        icon={CheckIcon}
        title={t('resolveTitle', { number: resolving?.ticket_number ?? '' })}
        description={t('resolveDesc')}
        footer={<>
          <Button variant="secondary" disabled={sending} onClick={() => resolving && updateStatus(resolving.id, 'resolved')}>{t('resolveSilently')}</Button>
          <Button loading={sending} disabled={!closingText.trim()} onClick={() => resolving && sendReply({ ticket: resolving, text: closingText })}>{t('sendAndResolve')}</Button>
        </>}
      >
        <Field label={t('closingMessage')}>
          <Textarea rows={5} dir="auto" maxLength={10000} value={closingText} onChange={e => setClosingText(e.target.value)} placeholder={t('closingPlaceholder')} />
        </Field>
      </Modal>
      <ImpersonateDialog target={imp?.target || null} ticket={imp?.ticket || null} onClose={() => setImp(null)} />
    </AdminLayout>
  )
}
