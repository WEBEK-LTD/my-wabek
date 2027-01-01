import React, { useState, useEffect, useReducer, useRef, useMemo, useCallback } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery, useQueryClient } from 'react-query'
import {
  ArrowLeftIcon, UserCircleIcon, ChatBubbleLeftRightIcon, ClockIcon, CheckBadgeIcon, InformationCircleIcon, EyeIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { RemindMeButton } from '@/components/crm/RemindMe'
import { usePermissions } from '@/components/layout/usePermissions'
import { Avatar, Button, Select, Skeleton, Tooltip } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useAuthStore } from '@/lib/store'
import { useRouter } from 'next/router'
import { useRequireAuth } from '@/hooks/useAuth'
import { useMinWidth } from '@/hooks/useMinWidth'
import { useT } from '@/lib/i18n-local'
import inboxMessages from '@/locales/dashboard/inbox'
import channelCopy from '@/locales/dashboard/channels/inbox'
import { fitText } from '@/lib/channels/rules'
import { ConversationList, STATUS_KEYS } from '@/components/inbox/ConversationList'
import type { AssignFilter } from '@/components/inbox/ConversationList'
import { MessageBubble } from '@/components/inbox/MessageBubble'
import { Composer } from '@/components/inbox/Composer'
import { SenderNotice } from '@/components/inbox/SenderNotice'
import { convKey, createDrafts, sessionStore, type Attachment } from '@/components/inbox/drafts'
import { changeRow, fitsList, mergeFirstPage, reopenedBy } from '@/components/inbox/list'
import { fileRefusal, uploadErrorText, uploadMedia, type UploadedMedia } from '@/components/inbox/uploadMedia'
import { mediaKind, mimeOfFile } from '@/lib/media-types'
import { asInstance, pickInbox, replySender, type InboxNumber, type ReplySender } from '@/components/inbox/senders'
import KbSuggestions from '@/components/crm-support/kb/KbSuggestions'
import { CustomerPanel } from '@/components/inbox/CustomerPanel'
import { TemplatesModal, type InboxTemplate, type TemplateParams } from '@/components/inbox/TemplatesModal'
import { apiErrorText, dayLabel, isAiMessage, isolate, windowState, type WindowState } from '@/components/inbox/utils'
import { formerNumberName } from '@/components/numbers/former-number'
// Unified inbox: Instagram / Messenger / Telegram / SMS / email (lib/channels)
import { ChannelBadge } from '@/components/channels/ChannelBadge'
import { ChannelComposerNote, ChannelCounter, EmailSubject, useChannelInbox, isChannelConv, channelThreadState } from '@/components/channels/inbox'
import { CHANNEL_LIMITS, displayPhone, isExtraChannel, isPlaceholderPhone, type Channel } from '@/lib/channels/types'
import { AiPausedBar, ConversationAiBadges, MessageAiExtra, TranslateToggle, useAiInboxFilters, useInboxAi, type MoodFilter } from '@/components/ai-crm/inbox'

const PENDING_STATUSES = new Set(['pending', 'sending', 'waiting', 'sent'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Channel conversations (lib/channels) only take their own account's messages (none: it was removed); WhatsApp ones never take channel messages. */
const sameChannel = (conv: any, m: any) =>
  (conv.channel || 'whatsapp') === (m.channel || 'whatsapp') && (conv.channel_account_id || null) === (m.channel_account_id || null)

/** Same number (a conversation that never had one matches any; one whose number was deleted only its own history). */
const sameNumber = (conv: any, m: any) =>
  !conv.instance_id && conv.former_instance_id ? (m.former_instance_id || m.instance_id) === conv.former_instance_id
    : !conv.instance_id || !m.instance_id || m.instance_id === conv.instance_id

/** Same thread = same contact on the same number. */
const sameThread = (conv: any, m: any) =>
  !!conv && m.contact_id === conv.contact_id && sameChannel(conv, m) && sameNumber(conv, m)

/** The listed conversation a message belongs to. */
const convMatches = (c: any, m: any) =>
  c.contact_id === m.contact_id && sameChannel(c, m) && sameNumber(c, m)

/** Request for the messages of a conversation: one contact on one channel, and there on one number or account. */
const threadParams = (conv: any): Record<string, string | number> => ({
  contact_id: conv.contact_id, limit: 50, channel: conv.channel || 'whatsapp',
  ...(conv.channel_account_id ? { channel_account_id: conv.channel_account_id } : conv.instance_id ? { instance_id: conv.instance_id }
    : conv.former_instance_id ? { former_instance_id: conv.former_instance_id } : {}),
})

/** Header / list title: name, the channel handle, the phone — never a placeholder phone. */
const convTitle = (conv: any): string =>
  conv?.contacts?.name || conv?.channel_identity?.display_name || (conv?.channel_identity?.username ? `@${conv.channel_identity.username}` : '')
  || displayPhone(conv?.contacts?.phone) || conv?.channel_identity?.external_id || ''

/** A reply ready to go out: `text` is the translation when live translation is on. */
interface Outgoing { text: string; original: string | null; lang: string | null; media?: { url: string; type: string; mime?: string; filename?: string } }

/** When a message reached the inbox: later than it was written when the number was offline. */
const arrivedAt = (m: any): string => m.meta?.arrived_at || m.created_at

/** The thread with a new message: at the end, or at the time it was written when it arrived late (or was edited). */
const withMessage = (list: any[], m: any, hasOlder: boolean): any[] => {
  const i = m.meta?.updated_at ? list.findIndex(x => Date.parse(x.created_at) > Date.parse(m.created_at)) : -1
  if (i === 0 && hasOlder) return list // belongs to an older page, which brings it
  return i < 0 ? [...list, m] : [...list.slice(0, i), m, ...list.slice(i)]
}

const byLastMessage = (a: any, b: any) => new Date(b.last_message_at || 0).getTime() - new Date(a.last_message_at || 0).getTime()

export default function ChatPage() {
  useRequireAuth()
  const { user } = useAuthStore()
  const { t, lang, locale } = useT(inboxMessages)
  const { t: tci } = useT(channelCopy)
  const isWide = useMinWidth(1360) // the customer panel sits beside the thread instead of over it
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('inbox', 'edit')

  // ── Conversation list ───────────────────────────────────────
  const [conversations, setConversations] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const skipRef = useRef(0)
  const listSeqRef = useRef(0)
  const [loading, setLoading] = useState(true)
  const [searchQ, setSearchQ] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('open')
  const [assignFilter, setAssignFilter] = useState<AssignFilter>('all')
  const [mood, setMood] = useState<MoodFilter>('')
  const [appliedAi, setAppliedAi] = useState<string[]>([]) // AI filters the server chose the loaded rows with
  const appliedAiRef = useRef(appliedAi)
  appliedAiRef.current = appliedAi
  const [channelFilter, setChannelFilter] = useState<Channel | null>(null)
  const channelInbox = useChannelInbox()
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({}) // conversation id → unread

  // Inboxes = the connected numbers this person may use (also the reply numbers); null = not loaded
  const [inboxes, setInboxes] = useState<InboxNumber[] | null>(null)
  const [canSeeAll, setCanSeeAll] = useState(true)
  const [selectedInbox, setSelectedInbox] = useState<string | null>(null) // null = All Inboxes
  const [inboxesReady, setInboxesReady] = useState(false)
  const [unreadTotal, setUnreadTotal] = useState(0) // of all inboxes, other channels included

  // Conversations on other channels have no number: such a channel is listed for all numbers.
  const listInbox = isExtraChannel(channelFilter) ? null : selectedInbox

  // Current selection for async code (polling, late responses): always the
  // latest values, never a stale closure.
  const selRef = useRef({ inbox: null as string | null, status: 'open', assign: 'all' as AssignFilter, mood: '' as MoodFilter, search: '', canSeeAll: true, channel: null as Channel | null })
  selRef.current = { inbox: listInbox, status: statusFilter, assign: assignFilter, mood, search: debouncedSearch.trim(), canSeeAll, channel: channelFilter }

  // ── Thread ──────────────────────────────────────────────────
  const [activeConv, setActiveConv] = useState<any>(null)
  const activeConvRef = useRef<any>(null)
  useEffect(() => { activeConvRef.current = activeConv }, [activeConv])
  const [messages, setMessages] = useState<any[]>([])
  const messagesRef = useRef<any[]>([])
  useEffect(() => { messagesRef.current = messages }, [messages])
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [hasOlder, setHasOlder] = useState(false)
  const hasOlderRef = useRef(false)
  useEffect(() => { hasOlderRef.current = hasOlder }, [hasOlder])
  const [loadingOlder, setLoadingOlder] = useState(false)
  const openSeqRef = useRef(0)

  // What is being written belongs to one conversation (components/inbox/drafts.ts).
  // Async code takes the key when it starts and changes only that draft.
  const personRef = useRef<string | undefined>(undefined)
  personRef.current = user?.id
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const [drafts] = useState(() => createDrafts(redraw, sessionStore(() => personRef.current)))
  const draftKey = convKey(activeConv)
  const draft = drafts.get(draftKey)
  const isOpen = (key: string) => drafts.same(key, convKey(activeConvRef.current))
  const setText = (v: string | ((prev: string) => string)) => drafts.patch(draftKey, d => ({ text: typeof v === 'function' ? v(d.text) : v }))

  const fileInputRef = useRef<HTMLInputElement>(null)
  const [showQuickReplies, setShowQuickReplies] = useState(false)
  const [quickReplies, setQuickReplies] = useState<any[] | null>([]) // null = could not be loaded
  const [showEmoji, setShowEmoji] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  // Large screens open the customer panel by default (true three-pane view).
  useEffect(() => { if (window.matchMedia('(min-width: 1536px)').matches) setShowDetails(true) }, [])
  const [teamMembers, setTeamMembers] = useState<any[]>([])
  const [owner, setOwner] = useState<{ id: string; name: string } | null>(null)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [contactDetails, setContactDetails] = useState<Record<string, any>>({})
  const [contactLoading, setContactLoading] = useState(false)
  const [aiBlocked, setAiBlocked] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  /** The filters a conversation can leave by a change (components/inbox/list.ts). */
  const listFilter = () => ({ status: selRef.current.status, assign: selRef.current.assign, me: personRef.current })
  /** A listed conversation changed: its row follows, or leaves the list. */
  const applyChange = (id: string, change: Record<string, unknown>) => {
    if (!Object.keys(change).length) return
    const row = conversationsRef.current.find(c => c.id === id)
    if (!row) { if (fitsList(change, listFilter())) scheduleListReload(); return } // came into this list
    if (!fitsList({ ...row, ...change }, listFilter())) setTotal(n => Math.max(0, n - 1))
    setConversations(prev => changeRow(prev, id, change, listFilter()))
  }

  /** Sidebar badge (DashboardLayout) re-reads the unread totals. */
  const refreshShellBadge = () => { qc.invalidateQueries('shell-inbox-unread') }

  // ── Loading the list (server-side filters, search and paging) ──
  // `merge`: the first page again for something new; the older pages on screen stay.
  const loadConversations = useCallback(async (opts: { append?: boolean; merge?: boolean } = {}) => {
    const sel = selRef.current
    const seq = ++listSeqRef.current
    const params: Record<string, string> = { status: sel.status }
    // The next page starts after the loaded rows the server still lists: one that was
    // answered, closed or assigned since then may have left this list.
    const listed = !opts.append ? 0 : conversationsRef.current.filter(c =>
      fitsList(c, listFilter())
      && (!appliedAiRef.current.includes('ai') || isAiMessage(c.last_message))
      && (!appliedAiRef.current.includes('awaiting') || c.last_message?.direction === 'inbound')).length
    const offset = opts.append ? Math.max(listed, skipRef.current) : 0
    if (offset) params.offset = String(offset)
    if (sel.inbox) params.instance_id = sel.inbox
    else if (sel.canSeeAll) params.instance_id = 'all'
    if (sel.search) params.search = sel.search
    if (sel.channel) params.channel = sel.channel
    if (sel.assign === 'mine') params.assigned_to = 'me'
    else if (sel.assign === 'unassigned') params.assigned_to = 'none'
    const aiFilter = [sel.assign === 'ai' && 'ai', sel.assign === 'waiting' && 'awaiting', sel.mood].filter(Boolean).join(',')
    if (aiFilter) params.ai = aiFilter
    if (opts.append) setLoadingMore(true)
    try {
      const { data } = await axios.get('/api/inbox', { params })
      if (seq !== listSeqRef.current) return // a newer request (other inbox / filter) owns the list
      const rows: any[] = data.conversations || []
      // Only known rows on this page (others moved up meanwhile): the next one starts after it.
      const known = new Set(conversationsRef.current.map(c => c.id))
      skipRef.current = opts.append && rows.every(c => known.has(c.id)) ? offset + rows.length : 0
      const more: boolean = data.has_more ?? rows.length >= 30
      setConversations(prev => {
        if (!opts.append) return opts.merge ? mergeFirstPage(prev, rows, more) : rows
        const seen = new Set(prev.map(c => c.id))
        return [...prev, ...rows.filter(c => !seen.has(c.id))]
      })
      if (typeof data.total === 'number') setTotal(data.total)
      setHasMore(opts.merge && typeof data.total === 'number' ? data.total > mergeFirstPage(conversationsRef.current, rows, more).length : more)
      setAppliedAi(data.ai || [])
      setUnreadCounts(prev => {
        const next = opts.append || opts.merge ? { ...prev } : {}
        for (const c of rows) next[c.id] = typeof c.unread === 'number' ? c.unread : (prev[c.id] || 0)
        return next
      })
    } catch {
      if (seq === listSeqRef.current) toast.error(t('load_failed'))
    } finally {
      if (opts.append) setLoadingMore(false)
    }
  }, [t])

  const loadInboxes = async () => {
    try {
      const { data } = await axios.get('/api/inbox/inboxes')
      const list: InboxNumber[] = data.inboxes || []
      setInboxes(list)
      setCanSeeAll(data.can_see_all ?? true)
      setUnreadTotal(data.total_unread || 0)
      return { list, canSeeAll: data.can_see_all ?? true, lastId: data.last_inbox_id as string | null }
    } catch {
      return null
    }
  }

  const loadQuickReplies = () => axios.get('/api/quick-replies').then(r => setQuickReplies(r.data.replies || [])).catch(() => setQuickReplies(null))

  // Initial data: inboxes first (the list depends on the selected inbox).
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const r = await loadInboxes()
      if (cancelled) return
      let resolved: string | null = null
      if (r) {
        let stored: string | null = null
        try { stored = localStorage.getItem('last_inbox_id') } catch {}
        resolved = pickInbox(r.list, r.canSeeAll, r.lastId || stored)
        selRef.current = { ...selRef.current, inbox: resolved, canSeeAll: r.canSeeAll }
      }
      setSelectedInbox(resolved)
      await loadConversations()
      if (cancelled) return
      setInboxesReady(true)
      setLoading(false)
    })()
    loadQuickReplies()
    axios.get('/api/team').then(r => { setTeamMembers(r.data.members || []); setOwner(r.data.owner || null) }).catch(() => {})
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Search: debounced, on the server.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQ), 350)
    return () => clearTimeout(timer)
  }, [searchQ])

  // The number the list is filtered by may disconnect, or be the last one left: then nothing on the page could take the filter off.
  useEffect(() => {
    if (inboxesReady && inboxes) setSelectedInbox(prev => pickInbox(inboxes, canSeeAll, prev))
  }, [inboxesReady, inboxes, canSeeAll])

  // Filters changed → first page again (selRef already holds the new values).
  const filtersKey = `${listInbox || ''}|${statusFilter}|${assignFilter}|${mood}|${debouncedSearch.trim()}|${channelFilter || ''}`
  const firstFilters = useRef(true)
  useEffect(() => {
    if (firstFilters.current) { firstFilters.current = false; return }
    if (!inboxesReady) return
    loadConversations()
  }, [filtersKey]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Filters the list by a number (null = all) and remembers it for the next visit. */
  const chooseInbox = (inboxId: string | null) => {
    setSelectedInbox(inboxId)
    if (inboxId && isExtraChannel(channelFilter)) setChannelFilter(null)
    try {
      if (inboxId) localStorage.setItem('last_inbox_id', inboxId)
      else localStorage.removeItem('last_inbox_id')
    } catch {}
    axios.post('/api/inbox/set-last-inbox', { inbox_id: inboxId }).catch(() => {})
  }

  const switchInbox = (inboxId: string | null) => {
    chooseInbox(inboxId)
    setActiveConv(null)
    setMessages([])
  }

  const clearFilters = () => {
    setSearchQ('')
    setDebouncedSearch('')
    setAssignFilter('all')
    setMood('')
    setChannelFilter(null)
    if (canSeeAll && selectedInbox) chooseInbox(null)
  }

  // ── Opening a conversation ──────────────────────────────────
  const unreadCountsRef = useRef(unreadCounts)
  useEffect(() => { unreadCountsRef.current = unreadCounts }, [unreadCounts])
  const conversationsRef = useRef<any[]>([])
  useEffect(() => { conversationsRef.current = conversations }, [conversations])

  const markRead = (conv: any) => {
    if (!conv?.id) return
    const had = unreadCountsRef.current[conv.id] || 0
    setUnreadCounts(prev => ({ ...prev, [conv.id]: 0 }))
    if (had) setUnreadTotal(n => Math.max(0, n - had))
    if (had && conv.instance_id) {
      setInboxes(prev => prev && prev.map(i => i.id === conv.instance_id ? { ...i, unread: Math.max(0, (i.unread || 0) - had) } : i))
    }
    axios.post('/api/inbox/read', { conversation_id: conv.id }).then(refreshShellBadge).catch(() => {})
  }

  const openConversation = async (conv: any) => {
    const seq = ++openSeqRef.current
    setActiveConv(conv)
    activeConvRef.current = conv
    if (!isWide) setShowDetails(false)
    setShowEmoji(false)
    setShowQuickReplies(false)
    markRead(conv)
    setMessages([])
    setHasOlder(false)
    setLoadingMessages(true)
    try {
      const { data } = await axios.get('/api/whatsapp/messages', { params: { ...threadParams(conv), _t: Date.now() } })
      if (seq !== openSeqRef.current) return // another conversation was opened meanwhile
      setMessages(data.messages || [])
      setHasOlder(!!data.has_more)
    } catch {
      if (seq === openSeqRef.current) toast.error(t('messages_failed'))
    } finally {
      if (seq === openSeqRef.current) setLoadingMessages(false)
    }
  }

  const loadOlder = async () => {
    const conv = activeConvRef.current
    const first = messagesRef.current.find(m => m.created_at && !String(m.id || '').startsWith('temp-'))
    if (!conv || !first || loadingOlder) return
    const seq = openSeqRef.current
    const el = scrollRef.current
    const prevHeight = el?.scrollHeight || 0
    setLoadingOlder(true)
    try {
      const { data } = await axios.get('/api/whatsapp/messages', { params: { ...threadParams(conv), before: first.created_at } })
      if (seq !== openSeqRef.current) return
      const older: any[] = data.messages || []
      preserveScrollRef.current = prevHeight
      setMessages(prev => {
        const ids = new Set(prev.map(m => m.id))
        return [...older.filter(m => !ids.has(m.id)), ...prev]
      })
      setHasOlder(!!data.has_more)
    } catch {
      toast.error(t('messages_failed'))
    } finally {
      setLoadingOlder(false)
    }
  }

  // Scroll: to the bottom when a newer message arrives; keep the position when older ones are prepended.
  const preserveScrollRef = useRef<number | null>(null)
  const lastMsgKey = messages.length ? `${messages[messages.length - 1].id}` : ''
  useEffect(() => {
    const el = scrollRef.current
    if (!el || preserveScrollRef.current === null) return
    el.scrollTop = el.scrollHeight - preserveScrollRef.current + el.scrollTop
    preserveScrollRef.current = null
  }, [messages])
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
  }, [lastMsgKey, loadingMessages])

  // Links: /dashboard/chat?contact=<id> opens that contact's conversation, or starts one when
  // none exists yet; ?conversation=<id> opens exactly that one. Every new link counts, also
  // one that is clicked while this page is open.
  const router = useRouter()
  const queryId = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : '')
  const linkConversation = queryId(router.query.conversation), linkContact = queryId(router.query.contact)
  const link = linkConversation || linkContact
  const linkDone = useRef('')
  const linkOpen = useRef('') // the linked conversation or contact, once it is on screen
  useEffect(() => {
    if (!link) { linkDone.current = ''; return }
    if (loading || linkDone.current === link) return
    linkDone.current = link
    const open = (conv: any) => { linkOpen.current = conv.contact_id; openConversation(conv) }
    ;(async () => {
      try {
        const known = conversationsRef.current.find(c => (linkConversation ? c.id === linkConversation : c.contact_id === linkContact))
        if (known) { open(known); return }
        const { data } = await axios.get('/api/inbox', { params: { status: 'all', ...(linkConversation ? { conversation_id: linkConversation } : { contact_id: linkContact }), ...(canSeeAll ? { instance_id: 'all' } : {}) } })
        if (linkDone.current !== link) return
        const found = (data?.conversations || [])[0]
        if (found) {
          if (fitsList(found, listFilter())) setConversations(prev => (prev.some(c => c.id === found.id) ? prev : [found, ...prev]))
          if (typeof found.unread === 'number') setUnreadCounts(prev => ({ ...prev, [found.id]: found.unread }))
          open(found)
          return
        }
        if (linkConversation) { toast.error(t('conv_missing')); return }
        // No conversation yet: open an empty thread; the conversation row is
        // created on the first change (status, note …) — see ensureConversation.
        const { data: cd } = await axios.get(`/api/contacts/${linkContact}`)
        const contact = cd?.contact
        // A channel-only contact (Instagram/Messenger/Telegram/email) has no WhatsApp number to start a thread with.
        if (!contact || isPlaceholderPhone(contact.phone)) return
        const inbox = inboxes?.find(i => i.id === selectedInbox) || inboxes?.[0]
        open({
          id: null, contact_id: contact.id, instance_id: inbox?.id || null, whatsapp_instances: inbox && asInstance(inbox), status: 'open',
          contacts: { id: contact.id, name: contact.name, phone: contact.phone, tags: contact.tags },
        })
      } catch { toast.error(t('conv_missing')) }
    })()
  }, [loading, link]) // eslint-disable-line react-hooks/exhaustive-deps
  // Another conversation was opened, or this one closed: the address no longer names it, so the same link works again.
  useEffect(() => {
    if (!linkOpen.current || activeConv?.contact_id === linkOpen.current) return
    linkOpen.current = ''
    const { contact: _c, conversation: _v, ...query } = router.query // eslint-disable-line @typescript-eslint/no-unused-vars
    router.replace({ pathname: router.pathname, query }, undefined, { shallow: true })
  }, [activeConv?.contact_id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Live updates ────────────────────────────────────────────
  // Authenticated polling of /api/inbox/updates (server-scoped to this
  // account and the member's inboxes). The same request returns the status
  // of this thread's outgoing messages (no second poll). Everything it reads
  // comes from refs, so the effect never needs to restart.
  const seenMsgIdsRef = useRef(new Set<string>())
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleListReload = () => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
    reloadTimerRef.current = setTimeout(() => { reloadTimerRef.current = null; loadConversations({ merge: true }) }, 400)
  }
  const readTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!user?.id) return
    let cancelled = false
    let inFlight = false
    let cursor: string | null = null
    let baseline = 0 // messages up to the first cursor are already on screen / in the counts
    let timer: ReturnType<typeof setTimeout> | null = null
    const seen = seenMsgIdsRef.current

    /** `x` as it is stored now: another status, an edited text, files that came after the message. */
    const refreshed = (x: any, m: any) => (x.status !== m.status || x.content !== m.content || x.media_url !== m.media_url || x.meta?.updated_at !== m.meta?.updated_at
      ? { ...x, status: m.status, content: m.content, type: m.type, media_url: m.media_url, media_mime_type: m.media_mime_type, media_filename: m.media_filename, meta: m.meta } : x)

    const mergeIntoThread = (newMsg: any) => {
      setMessages(prev => {
        if (prev.find(m => m.id === newMsg.id)) return prev.map(m => (m.id === newMsg.id ? refreshed(m, newMsg) : m))
        if (newMsg.wa_message_id) {
          const same = prev.find(m => m.wa_message_id === newMsg.wa_message_id)
          if (same) return String(same.id || '').startsWith('temp-') ? prev.map(m => m === same ? newMsg : m) : prev
        }
        if (newMsg.direction === 'outbound') {
          const tempOut = prev.find(m => String(m.id || '').startsWith('temp-') && m.content === newMsg.content)
          if (tempOut) return prev.map(m => m === tempOut ? newMsg : m)
        }
        return withMessage(prev, newMsg, hasOlderRef.current)
      })
    }

    const refreshMessage = (m: any) => {
      setMessages(prev => prev.some(x => x.id === m.id && refreshed(x, m) !== x) ? prev.map(x => (x.id === m.id ? refreshed(x, m) : x)) : prev)
      setConversations(prev => prev.some(c => c.last_message?.id === m.id && (c.last_message.content !== m.content || c.last_message.type !== m.type))
        ? prev.map(c => c.last_message?.id === m.id ? { ...c, last_message: m } : c)
        : prev)
    }

    const handleNewMessage = (newMsg: any) => {
      const conv = activeConvRef.current
      const inThread = sameThread(conv, newMsg)
      if (inThread) mergeIntoThread(newMsg)

      const sel = selRef.current
      const inSelection = !sel.inbox || !newMsg.instance_id || newMsg.instance_id === sel.inbox

      setConversations(prev => {
        const hit = prev.find(c => convMatches(c, newMsg))
        if (!hit) return prev
        return prev
          .map(c => c === hit ? { ...c, last_message: Date.parse(c.last_message?.created_at) > Date.parse(newMsg.created_at) ? c.last_message : newMsg, last_message_at: arrivedAt(newMsg) } : c)
          .sort(byLastMessage)
      })
      const knownConv = conversationsRef.current.find(c => convMatches(c, newMsg))
      // The customer's message opened it again: it may leave the list of resolved ones.
      if (knownConv) applyChange(knownConv.id, reopenedBy(knownConv, newMsg))
      if (inThread && conv?.id) setActiveConv((prev: any) => (prev?.id === conv.id ? { ...prev, ...reopenedBy(prev, newMsg) } : prev))
      // A conversation that is not in the list yet: reload the list for the
      // CURRENT selection (never replace it with another inbox).
      if (!knownConv && inSelection && (newMsg.direction === 'inbound' || (sel.assign === 'ai' && isAiMessage(newMsg)))) scheduleListReload()

      if (newMsg.direction !== 'inbound') return
      const visible = typeof document === 'undefined' || document.visibilityState === 'visible'
      if (inThread && visible) {
        // Read as it arrives: move the marker (debounced) instead of counting it.
        if (conv?.id) {
          if (readTimerRef.current) clearTimeout(readTimerRef.current)
          readTimerRef.current = setTimeout(() => { axios.post('/api/inbox/read', { conversation_id: conv.id }).catch(() => {}) }, 1500)
        }
        return
      }
      setUnreadTotal(n => n + 1)
      if (knownConv) setUnreadCounts(prev => ({ ...prev, [knownConv.id]: (prev[knownConv.id] || 0) + 1 }))
      if (newMsg.instance_id) {
        setInboxes(prev => prev && prev.map(inbox => inbox.id === newMsg.instance_id ? { ...inbox, unread: (inbox.unread || 0) + 1 } : inbox))
      }
    }

    const applyStatuses = (statuses: { id: string; status: string; meta?: any }[]) => {
      if (!statuses?.length) return
      const map = new Map(statuses.map(s => [s.id, s]))
      setMessages(prev => prev.some(m => map.has(m.id) && map.get(m.id)!.status !== m.status)
        ? prev.map(m => (map.has(m.id) && map.get(m.id)!.status !== m.status ? { ...m, status: map.get(m.id)!.status, meta: map.get(m.id)!.meta || m.meta } : m))
        : prev)
    }

    const schedule = () => {
      if (cancelled) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(tick, 3500)
    }

    const tick = async () => {
      if (cancelled || inFlight) return
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') { schedule(); return }
      inFlight = true
      try {
        const statusIds = messagesRef.current
          .filter(m => m.direction === 'outbound' && PENDING_STATUSES.has(m.status) && UUID_RE.test(String(m.id || '')))
          .slice(-50).map(m => m.id)
        const params: Record<string, string> = {}
        if (cursor) params.after = cursor
        if (statusIds.length) params.status_ids = statusIds.join(',')
        const { data } = await axios.get('/api/inbox/updates', { params })
        if (cancelled) return
        const isFirst = cursor === null
        cursor = data?.cursor || cursor
        if (isFirst) baseline = Date.parse(cursor || '') || Date.now()
        applyStatuses(data?.statuses || [])
        if (!isFirst) {
          if (seen.size > 5000) seen.clear()
          for (const m of data?.messages || []) {
            if (seen.has(m.id)) {
              refreshMessage(m) // re-delivered (overlap window) or edited
              continue
            }
            seen.add(m.id)
            // Rows from before the first cursor were loaded with the page:
            // fill a gap in the open thread, but never count them as new.
            if (Date.parse(arrivedAt(m)) <= baseline) {
              refreshMessage(m)
              if (sameThread(activeConvRef.current, m)) mergeIntoThread(m)
              continue
            }
            handleNewMessage(m)
          }
        }
      } catch {} finally {
        inFlight = false
      }
      schedule()
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !inFlight) { if (timer) clearTimeout(timer); tick() }
    }
    document.addEventListener('visibilitychange', onVisibility)
    tick()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
      if (readTimerRef.current) clearTimeout(readTimerRef.current)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Sending ─────────────────────────────────────────────────
  // Channel conversations: their own reply rules (Meta 24 h / 7 days, text limits); no WhatsApp window.
  const onChannel = isChannelConv(activeConv)
  const channelState = channelThreadState(activeConv, messages, draft.text, channelInbox.limits)

  // WhatsApp: the number the reply goes out from (components/inbox/senders.ts).
  const sender = activeConv && !onChannel ? replySender(activeConv, inboxes, draft.fromId) : null
  const pickSender = (id: string | null) => {
    const inbox = inboxes?.find(i => i.id === id)
    if (activeConv.id || !inbox) drafts.patch(draftKey, { fromId: id })
    else openConversation({ ...activeConv, instance_id: inbox.id, whatsapp_instances: asInstance(inbox) }) // not started yet: it is about this number from now on
  }
  // The conversation's own number may be back, or one was connected in another tab.
  const numberMissing = !!sender && (!inboxes || sender.state !== 'own')
  useEffect(() => {
    if (!numberMissing) return
    const check = () => { if (document.visibilityState === 'visible') loadInboxes() }
    check()
    const timer = setInterval(check, 20_000)
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check) }
  }, [numberMissing, draftKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // 24-hour window of that number: a picked one has its own, opened by the customer's messages to it.
  const pickedCloud = sender?.state === 'picked' && sender.inbox?.type !== 'wa_web' ? sender.id : null
  const { data: pickedMessages } = useQuery<any[]>(['inbox-picked-number', activeConv?.contact_id, pickedCloud],
    () => axios.get('/api/whatsapp/messages', { params: threadParams({ contact_id: activeConv.contact_id, instance_id: pickedCloud }) }).then(r => r.data.messages || []),
    { enabled: !!pickedCloud, retry: false })
  const win: WindowState = !sender?.id || (pickedCloud && !pickedMessages) ? { kind: 'na' }
    : windowState(pickedCloud ? pickedMessages! : messages, sender.inbox ? asInstance(sender.inbox) : activeConv.whatsapp_instances || { id: sender.id })
  // The server refused a reply as too late: closed until the customer writes again.
  const windowId = sender && win.kind !== 'na' ? `${sender.id}:${win.lastInbound || ''}` : ''
  const effectiveWin: WindowState = win.kind !== 'na' && draft.refused === windowId ? { kind: 'closed', lastInbound: win.lastInbound } : win

  /** The sent message on screen gets its real id, unless the live updates already brought the stored one. */
  const confirmBubble = (tempId: string, sent: { id?: string; wa_message_id?: string }) => setMessages(prev =>
    prev.some(m => m.id !== tempId && (sent.id ? m.id === sent.id : !!sent.wa_message_id && m.wa_message_id === sent.wa_message_id))
      ? prev.filter(m => m.id !== tempId)
      : prev.map(m => m.id === tempId ? { ...m, ...sent, status: 'sent' } : m))

  /** Why something was not sent. With another conversation open, it says whose message it was. */
  const notSent = (key: string, conv: any, reason: string) =>
    toast.error(isOpen(key) ? reason : t('not_sent_to', { name: isolate(convTitle(conv)), reason }))

  /** A thread that had no conversation got one: its draft, and whatever still runs for it, go on there. */
  const adoptConversation = (key: string, row: any) => {
    const open = isOpen(key)
    drafts.move(key, row.id)
    setConversations(prev => (prev.some(c => c.id === row.id) ? prev : [row, ...prev]))
    if (open) { setActiveConv(row); activeConvRef.current = row }
  }

  /** Shows a sent message where the server filed it: this conversation, the one it started, or the one on the number it went out from. */
  const messageFiled = async (conv: any, key: string, from: ReplySender | null, conversationId: string | null | undefined, last?: any) => {
    if (!conversationId) return
    setUnreadCounts(prev => ({ ...prev, [conversationId]: 0 }))
    if (last) setConversations(prev => prev.map(c => c.id === conversationId ? { ...c, last_message: last } : c))
    if (conversationId === conv.id) return
    const row = await fetchConversation(conversationId).catch(() => null)
    if (!conv.id) { adoptConversation(key, row || { ...conv, id: conversationId }); return }
    if (from?.state === 'picked') toast.success(t('sent_from', { name: isolate(from.inbox!.name) }))
    if (!row) return
    setConversations(prev => (prev.some(c => c.id === row.id) ? prev : [row, ...prev]))
    if (isOpen(key)) openConversation(row)
  }

  /** The text as it goes out: translated when live translation is on. Null (a toast says why) when it cannot go out like that. */
  const prepareText = async (conv: any, key: string, typed: string): Promise<Outgoing | null> => {
    const max = onChannel ? channelState.maxText : sender?.inbox?.type === 'wa_web' ? Infinity : CHANNEL_LIMITS.whatsapp.maxText
    const out = await ai.prepareOutgoing(typed, conv.contact_id, reason => notSent(key, conv, reason))
    if (!out) return out
    const fits = onChannel ? fitText(conv.channel, out.text, max).length : Math.min(out.text.length, max)
    if (fits === out.text.length) return out
    notSent(key, conv, t(out.original ? 'too_long_translated' : 'too_long', { n: out.text.length - fits }))
    return null
  }

  /**
   * Sends one reply (text or file) and shows it in its thread. The answer can come when another
   * conversation is open: `conv`, `key` and `from` are those of the moment the agent pressed Send.
   * Throws when it was not sent; the caller gives the text or the file back to that conversation.
   */
  const deliver = async (conv: any, key: string, from: ReplySender | null, msg: Outgoing): Promise<{ textRefused: boolean }> => {
    const { text, media } = msg
    const bubble = {
      id: 'temp-' + Date.now(), direction: 'outbound', content: text, status: 'sending', created_at: new Date().toISOString(),
      type: media?.type || 'text', media_url: media?.url, media_mime_type: media?.mime, media_filename: media?.filename,
      contact_id: conv.contact_id, instance_id: from?.id || null, channel: conv.channel, channel_account_id: conv.channel_account_id,
    }
    if (isOpen(key)) setMessages(prev => [...prev, bubble])
    const subject = drafts.get(key).subject.trim()
    const file = media ? { media_url: media.url, media_type: media.type, media_mime_type: media.mime, media_filename: media.filename } : {}
    let data: any
    try {
      data = (from
        ? await axios.post('/api/whatsapp/chat-send', { instance_id: from.id, to: conv.contacts?.phone, contact_id: conv.contacts?.id || conv.contact_id, text: text || undefined, ...file })
        : await axios.post('/api/channels/send', { conversation_id: conv.id, text, ...file, ...(subject ? { subject } : {}) })).data
    } catch (e: any) {
      const tooLate = !!from && !!e?.response?.data?.outside_window
      const reason = tooLate ? t('not_delivered_window') : from ? apiErrorText(e, t, lang, media ? 'attachment_failed' : 'send_failed') : channelInbox.sendError(e)
      setMessages(prev => prev.map(m => m.id === bubble.id ? { ...m, status: 'failed', _windowWarning: tooLate, _error: reason } : m))
      if (tooLate) drafts.patch(key, { refused: windowId })
      // In the open thread the bubble and the notice above the composer say it.
      if (!tooLate || !isOpen(key)) notSent(key, conv, reason)
      if (from) loadInboxes() // it may have disconnected
      throw e
    }
    const sent = from ? { wa_message_id: data?.wa_message_id } : data?.id ? { id: data.id } : {}
    const refused = data?.text_error || null
    if (data?.file_id) {
      // Two messages: the file, then its text.
      const reason = refused ? channelInbox.sendError(refused) : ''
      const words = { ...bubble, id: refused ? refused.id || `${bubble.id}-text` : data.id, type: 'text', status: refused ? 'failed' : 'sent', media_url: undefined, media_mime_type: undefined, media_filename: undefined, _error: reason || undefined }
      setMessages(prev => {
        const next = prev.flatMap(m => (m.id !== bubble.id ? [m] : prev.some(x => x.id === data.file_id) ? [] : [{ ...m, id: data.file_id, content: `[${bubble.type}]`, status: 'sent' }]))
        if (next.some(m => m.id === words.id)) return next
        return isOpen(key) ? [...next, words] : next
      })
      if (refused) notSent(key, conv, tci('err_text_apart', { reason }))
    } else confirmBubble(bubble.id, sent)
    if (subject) drafts.patch(key, { subject: '' })
    if (!refused) ai.recordOriginal(sent, msg)
    await messageFiled(conv, key, from, data?.conversation_id || conv.id, { content: (!refused && text) || `[${bubble.type}]`, direction: 'outbound', created_at: bubble.created_at, type: data?.file_id && !refused ? 'text' : bubble.type })
    return { textRefused: !!refused }
  }

  /** A mail that starts a thread needs a subject (the last one is used again). */
  const subjectMissing = (key: string) => {
    if (!channelState.newThread || channelState.newThread.last || drafts.get(key).subject.trim()) return false
    toast.error(tci('email_subject_missing'))
    return true
  }

  const sendMessage = async () => {
    const conv = activeConv, key = draftKey
    const typed = drafts.get(key).text.trim()
    if (!typed || !conv || drafts.get(key).sending || !canEdit || (onChannel ? !conv.id || channelState.blocked : !sender?.id)) return
    if (subjectMissing(key)) return
    drafts.patch(key, { sending: true })
    const msg = await prepareText(conv, key, typed)
    if (msg) {
      // What was typed while the text was translated stays.
      drafts.patch(key, d => ({ suggestion: null, text: d.text.trim() === typed ? '' : d.text }))
      try { await deliver(conv, key, sender, msg) } catch {
        drafts.patch(key, d => !d.text.trim() ? { text: typed, mode: 'reply' } : isOpen(key) ? {} : { text: `${typed}\n${d.text}` })
      }
    }
    drafts.patch(key, { sending: false })
  }

  // ── Approved template (Cloud API; reopens a conversation outside the 24h window) ──
  const sendTemplate = async (tpl: InboxTemplate, params: TemplateParams) => {
    const conv = activeConv, key = draftKey, from = sender
    if (!conv) return
    if (!from?.id) { toast.error(t('no_instance')); throw new Error('no_instance') }
    let data: any
    try {
      data = (await axios.post('/api/whatsapp/chat-send', {
        instance_id: from.id,
        to: conv.contacts?.phone,
        contact_id: conv.contacts?.id || conv.contact_id,
        template: { name: tpl.name, language: tpl.language, ...params },
      })).data
    } catch (e: any) {
      toast.error(apiErrorText(e, t, lang, 'tpl_send_failed'))
      throw e
    }
    const content = data?.content || `[${tpl.name}]`
    const file = params.header_media
    const now = new Date().toISOString()
    const bubble = {
      id: 'temp-' + Date.now(), direction: 'outbound', content, status: 'sent', created_at: now, type: file?.type || 'text',
      media_url: file?.url, media_mime_type: file?.mime_type, media_filename: file?.filename,
      wa_message_id: data?.wa_message_id, meta: { method: 'template', template: tpl.name, source: 'live_chat' },
    }
    // The live updates may have brought it already.
    if (isOpen(key)) setMessages(prev => (prev.some(m => m.wa_message_id && m.wa_message_id === bubble.wa_message_id) ? prev : [...prev, bubble]))
    toast.success(t('tpl_sent'))
    await messageFiled(conv, key, from, data?.conversation_id || conv.id, { content, direction: 'outbound', created_at: now })
  }

  // ── Attachments ─────────────────────────────────────────────
  const mimeToWaType = (mime: string) => (mime === 'audio/ogg' ? 'ptt' : mediaKind(mime))

  const setAttachment = (next: Attachment | null) => {
    const { attachment: old, uploading } = drafts.get(draftKey)
    const onItsWay = !!old && uploading === old.file
    if (old?.previewUrl && !onItsWay) URL.revokeObjectURL(old.previewUrl)
    // Removing the file that is uploading stops it; choosing the next one does not.
    drafts.patch(draftKey, { attachment: next, ...(onItsWay && !next ? { uploading: null } : {}) })
  }

  const pickAttachment = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow picking the same file again later
    if (!file) return
    const refusal = fileRefusal(file, lang)
    if (refusal) { toast.error(refusal, { duration: 8000 }); return }
    if (onChannel && channelState.maxBytes && file.size > channelState.maxBytes) {
      toast.error(channelInbox.sendError({ code: 'file_too_large', detail: Math.floor(channelState.maxBytes / 1024 / 1024) }), { duration: 8000 })
      return
    }
    const type = mimeToWaType(mimeOfFile(file.name, file.type) || '')
    setAttachment({ file, previewUrl: type === 'image' || type === 'video' ? URL.createObjectURL(file) : null, type, caption: '' })
  }

  const sendAttachment = async () => {
    const conv = activeConv, key = draftKey
    const { attachment: att, uploading } = drafts.get(key)
    if (!att || !conv || uploading || !canEdit || (onChannel ? !conv.id || channelState.closed : !sender?.id)) return
    if (subjectMissing(key)) return
    drafts.patch(key, { uploading: att.file, progress: 0 })
    const caption = att.caption.trim()
    const msg = caption ? await prepareText(conv, key, caption) : { text: '', original: null, lang: null }
    const stopped = () => drafts.get(key).uploading !== att.file // its card was removed
    let up: UploadedMedia | null = null
    if (msg) {
      try {
        up = await uploadMedia(att.file, pct => {
          if (stopped()) return false
          if (drafts.get(key).progress !== pct) drafts.patch(key, { progress: pct })
        })
      } catch (e: any) { if (!stopped()) notSent(key, conv, uploadErrorText(e, lang)) }
    }
    if (msg && up && !stopped()) {
      drafts.patch(key, d => (d.attachment?.file === att.file ? { attachment: null } : {})) // the next file may be chosen already
      const type = onChannel && att.type === 'ptt' ? 'audio' : att.type
      try {
        const { textRefused } = await deliver(conv, key, sender, { ...msg, media: { url: up.url, type, mime: up.mimeType, filename: up.filename } })
        if (textRefused) drafts.patch(key, d => ({ mode: 'reply', text: d.text.trim() && d.mode === 'reply' ? `${caption}\n${d.text}` : d.text.trim() ? d.text : caption }))
        if (att.previewUrl) URL.revokeObjectURL(att.previewUrl)
      } catch { drafts.patch(key, d => (d.attachment ? {} : { attachment: att })) }
    }
    drafts.patch(key, d => (d.uploading === att.file ? { uploading: null } : {}))
  }

  // ── Conversation changes ────────────────────────────────────
  /** A thread opened from a contact without a conversation row gets one on its first change. */
  const ensureConversation = async (conv: any): Promise<any | null> => {
    if (conv.id) return conv
    try {
      const { data } = await axios.post('/api/inbox', { contact_id: conv.contact_id, ...(conv.instance_id ? { instance_id: conv.instance_id } : {}) })
      const created = { ...conv, ...data.conversation, contacts: conv.contacts, whatsapp_instances: conv.whatsapp_instances }
      adoptConversation(convKey(conv), created)
      return created
    } catch {
      toast.error(t('update_failed'))
      return null
    }
  }

  const fetchConversation = async (conversationId: string): Promise<any | null> => {
    const { data } = await axios.get('/api/inbox', { params: { status: 'all', conversation_id: conversationId, ...(canSeeAll ? { instance_id: 'all' } : {}) } })
    return (data?.conversations || [])[0] || null
  }

  /** Opens a listed conversation, or loads it (e.g. one just started on SMS / email from the customer panel). */
  const openConversationById = async (conversationId: string) => {
    const known = conversationsRef.current.find(c => c.id === conversationId)
    if (known) { openConversation(known); return }
    try {
      const found = await fetchConversation(conversationId)
      if (!found) { toast.error(t('conv_missing')); return }
      if (typeof found.unread === 'number') setUnreadCounts(prev => ({ ...prev, [found.id]: found.unread }))
      if (fitsList(found, listFilter())) setConversations(prev => (prev.some(cv => cv.id === found.id) ? prev : [found, ...prev]))
      openConversation(found)
    } catch { toast.error(t('load_failed')) }
  }

  /** `{ notes }`: somebody else changed the notes meanwhile, nothing was saved. */
  const updateConversation = async (updates: Record<string, unknown>, successMsg?: string): Promise<boolean | { notes: string }> => {
    if (!activeConv || !canEdit) return false
    const conv = await ensureConversation(activeConv)
    if (!conv?.id) return false
    try {
      const { data } = await axios.put(`/api/inbox/${conv.id}`, updates)
      setActiveConv((prev: any) => (prev?.id === conv.id ? { ...prev, ...data.conversation } : prev))
      applyChange(conv.id, data.conversation)
      toast.success(successMsg || t('updated'))
      return true
    } catch (e: any) {
      const changed = e?.response?.data
      if (changed?.code === 'notes_changed') {
        setActiveConv((prev: any) => (prev?.id === conv.id ? { ...prev, notes: changed.notes } : prev))
        toast.error(t('notes_changed'))
        return { notes: changed.notes }
      }
      toast.error(t('update_failed'))
      return false
    }
  }

  // ── Internal notes (appended server-side to the conversation's notes) ──
  const addNote = async () => {
    const key = draftKey
    const note = drafts.get(key).text.trim()
    if (!note || !activeConv || drafts.get(key).savingNote || !canEdit) return
    drafts.patch(key, { savingNote: true })
    const stamp = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())
    const entry = `[${stamp}${user?.name ? ` · ${user.name}` : ''}] ${note}`
    const ok = await updateConversation({ append_note: entry }, t('note_added')) === true
    drafts.patch(key, d => ({ savingNote: false, text: ok && d.text.trim() === note ? '' : d.text }))
  }

  // ── CRM AI: transcripts, live translation, sentiment / intent badges and filters ─
  const ai = useInboxAi({ contactId: activeConv?.contact_id, conversationId: activeConv?.id, messages, conversations, canEdit })
  // The bar above the messages takes their room: the last one stays in view.
  const aiPaused = !!(ai.pause?.opted_out || ai.pause?.staff)
  useEffect(() => {
    const el = scrollRef.current
    if (el && aiPaused && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight
  }, [aiPaused])
  const aiFilters = useAiInboxFilters(ai, mood, setMood)

  // ── AI reply suggestion (on demand; server builds it from the conversation) ─
  const lastInbound = useMemo(() => [...messages].reverse().find(m => m.direction === 'inbound' && m.content), [messages])
  const suggestReply = async () => {
    const key = draftKey
    if (!activeConv || drafts.get(key).suggesting) return
    drafts.patch(key, { suggesting: true, suggestion: null })
    let suggestion: string | null = null
    try {
      const { data } = await axios.post('/api/ai/suggest', activeConv.id
        ? { conversation_id: activeConv.id }
        : { contact_id: activeConv.contact_id, instance_id: activeConv.instance_id || undefined })
      if (data?.suggestion) suggestion = String(data.suggestion).trim()
      else if (isOpen(key)) toast.error(t('ai_failed'))
    } catch (e: any) {
      if (e?.response?.data?.upgrade_required) { setAiBlocked(true); toast.error(t('ai_upgrade')) }
      else if (isOpen(key)) toast.error(apiErrorText(e, t, lang, 'ai_failed'))
    }
    drafts.patch(key, { suggesting: false, suggestion })
  }

  // ── Contact details for the side panel ─────────────────────────────────
  const panelOpen = !!activeConv && showDetails
  // Read again whenever the panel opens (the profile may have changed); the known values show meanwhile.
  const loadContact = useCallback((id: string) => {
    setContactLoading(true)
    return axios.get(`/api/contacts/${id}`)
      .then(r => setContactDetails(prev => ({ ...prev, [id]: r.data.contact })))
      .catch(() => {})
      .finally(() => setContactLoading(false))
  }, [])
  useEffect(() => { if (panelOpen && activeConv?.contact_id) loadContact(activeConv.contact_id) }, [panelOpen, activeConv?.contact_id, loadContact])

  // The server applies every filter. "AI" and "awaiting reply" depend on the last message:
  // a conversation leaves the list as soon as it is answered. Mood is only checked here
  // when the server could not (it says which AI filters it applied).
  const filteredConvs = conversations.filter(c => {
    if (assignFilter === 'ai' && !isAiMessage(c.last_message)) return false
    if (assignFilter === 'waiting' && c.last_message?.direction !== 'inbound') return false
    if (!appliedAi.includes(mood) && !aiFilters.matches(c.contact_id)) return false
    return true
  })

  // Thread with day separators
  const thread = useMemo(() => {
    const out: ({ kind: 'day'; key: string; label: string } | { kind: 'msg'; msg: any; grouped: boolean })[] = []
    let prevDay = ''
    let prev: any = null
    for (const m of messages) {
      const d = m.created_at ? new Date(m.created_at) : new Date()
      const day = d.toDateString()
      if (day !== prevDay) {
        out.push({ kind: 'day', key: `day-${day}`, label: dayLabel(d, lang, t) })
        prevDay = day
        prev = null
      }
      const grouped = !!prev && prev.direction === m.direction && Math.abs(d.getTime() - new Date(prev.created_at).getTime()) < 5 * 60000
      out.push({ kind: 'msg', msg: m, grouped })
      prev = m
    }
    return out
  }, [messages, lang, t])

  const contact = activeConv ? (contactDetails[activeConv.contact_id] || null) : null
  const aiAvailable = canEdit && !aiBlocked && !channelState.disconnected && !!lastInbound && messages[messages.length - 1]?.direction === 'inbound'

  const panel = activeConv && showDetails ? (
    <CustomerPanel
      // Nothing half done in the panel (products picked, a note) may end up on another customer.
      key={`${activeConv.contact_id}:${activeConv.channel || 'whatsapp'}:${activeConv.channel_account_id || activeConv.instance_id}`}
      conv={activeConv}
      contact={contact}
      contactLoading={contactLoading && !contact}
      messages={messages}
      user={user}
      teamMembers={teamMembers}
      owner={owner}
      readOnly={!canEdit}
      onUpdate={updates => updateConversation(updates)}
      onContactChanged={() => loadContact(activeConv.contact_id)}
      onClose={() => setShowDetails(false)}
      sendFrom={onChannel ? undefined : sender?.id || null}
      onProductsSent={sender ? r => messageFiled(activeConv, draftKey, sender, r.conversation_id) : undefined}
      onOpenConversation={openConversationById}
      className={isWide ? 'w-[320px] shrink-0 border-s border-line-soft' : 'h-full w-full'}
    />
  ) : null

  return (
    <DashboardLayout title={t('title')}>
      {/* As high as the window leaves room for: a long list scrolls inside instead of pushing the text field down the page. */}
      <div className="relative min-h-[460px] flex-1">
      <div className="absolute inset-0 flex overflow-hidden rounded-panel border border-line bg-surface shadow-card">

        {/* Conversations */}
        <ConversationList
          className={cn('w-full shrink-0 md:flex md:w-[340px] md:border-e md:border-line-soft lg:w-[360px]', activeConv ? 'hidden' : 'flex')}
          conversations={filteredConvs}
          totalCount={Math.max(0, total - (conversations.length - filteredConvs.length))}
          loading={loading}
          activeId={activeConv?.id}
          unreadCounts={unreadCounts}
          totalUnread={unreadTotal}
          inboxes={inboxes || []}
          canSeeAll={canSeeAll}
          selectedInbox={listInbox}
          onSwitchInbox={switchInbox}
          searchQ={searchQ}
          onSearch={setSearchQ}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          assignFilter={assignFilter}
          onAssignFilter={setAssignFilter}
          onRefresh={() => { loadConversations(); loadInboxes(); refreshShellBadge() }}
          onClearFilters={clearFilters}
          onOpen={openConversation}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => loadConversations({ append: true })}
          channels={channelInbox.channels}
          channelFilter={channelFilter}
          onChannelFilter={setChannelFilter}
          extraFilters={aiFilters.chips}
          itemExtra={c => <ConversationAiBadges ai={ai} contactId={c.contact_id} />}
        />

        {/* Thread */}
        {activeConv ? (
          <div className="flex min-w-0 flex-1">
            <section aria-label={convTitle(activeConv)} className="flex min-w-0 flex-1 flex-col">
              {/* Header */}
              <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line-soft px-3 sm:px-4">
                <Button size="icon-sm" variant="ghost" icon={ArrowLeftIcon} aria-label={t('back')} onClick={() => setActiveConv(null)} className="md:hidden rtl:[&_svg]:rotate-180" />
                <Avatar name={convTitle(activeConv)} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink" dir="auto">{convTitle(activeConv)}</p>
                  <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted">
                    {isChannelConv(activeConv) ? (
                      <ChannelBadge channel={activeConv.channel} account={activeConv.channel_account?.name || null} size="xs" />
                    ) : !loadingMessages && effectiveWin.kind !== 'na' ? (
                      <span title={t('window_hint')} className={cn('inline-flex min-w-0 items-center gap-1 font-medium', effectiveWin.kind === 'open' ? 'text-success' : 'text-warning')}>
                        <ClockIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {effectiveWin.kind === 'open'
                            ? (effectiveWin.msLeft >= 3600000 ? t('window_open', { h: Math.floor(effectiveWin.msLeft / 3600000) }) : t('window_open_m', { m: Math.max(1, Math.floor(effectiveWin.msLeft / 60000)) }))
                            : effectiveWin.lastInbound ? t('window_closed') : t('window_none')}
                        </span>
                      </span>
                    ) : (
                      <bdi dir="ltr" className="tabular truncate">{displayPhone(activeConv.contacts?.phone)}</bdi>
                    )}
                    {activeConv.whatsapp_instances && (
                      <span className="hidden truncate lg:inline">· {activeConv.whatsapp_instances.display_name || <bdi dir="ltr">{activeConv.whatsapp_instances.phone_number}</bdi>}</span>
                    )}
                    {activeConv.former_number && <span className="truncate text-warning">· {t('former_number', { name: formerNumberName(activeConv.former_number) })}</span>}
                  </p>
                </div>
                <div className={cn('hidden shrink-0', !(isWide && showDetails) && 'sm:block')}>
                  <Select
                    size="sm"
                    aria-label={t('status')}
                    value={activeConv.status}
                    disabled={!canEdit}
                    onChange={e => updateConversation({ status: e.target.value })}
                    className="w-[124px]"
                    options={['open', 'pending', 'resolved', 'spam'].map(s => ({ value: s, label: t(STATUS_KEYS[s]) }))}
                  />
                </div>
                {canEdit && activeConv.status !== 'resolved' && (
                  <Tooltip content={t('mark_resolved')}>
                    <Button size="icon-sm" variant="ghost" icon={CheckBadgeIcon} aria-label={t('mark_resolved')} onClick={() => updateConversation({ status: 'resolved' })} className="hidden sm:inline-flex" />
                  </Tooltip>
                )}
                <TranslateToggle ai={ai} />
                <RemindMeButton contactId={activeConv.contact_id} conversationId={activeConv.id || null} contactLabel={activeConv.contacts?.name || displayPhone(activeConv.contacts?.phone) || ''} showProfileLink />
                <Tooltip content={t('details')}>
                  <Button size="icon-sm" variant={showDetails ? 'secondary' : 'ghost'} icon={isWide ? InformationCircleIcon : UserCircleIcon} aria-label={t('details')} aria-pressed={showDetails} onClick={() => setShowDetails(v => !v)} />
                </Tooltip>
              </div>
              <AiPausedBar ai={ai} />

              {/* Messages */}
              <div
                ref={scrollRef}
                className="min-h-0 flex-1 overflow-y-auto bg-canvas px-3 py-4 sm:px-6"
                style={{ backgroundImage: 'radial-gradient(rgb(var(--brand-teal) / 0.06) 1px, transparent 1px)', backgroundSize: '18px 18px' }}
                aria-busy={loadingMessages || undefined}
              >
                {loadingMessages ? (
                  <div className="flex flex-col gap-3" aria-label={t('loading_messages')}>
                    {[0, 1, 2, 3].map(i => (
                      <div key={i} className={cn('flex', i % 2 ? 'justify-end' : 'justify-start')}>
                        <Skeleton className={cn('h-12 rounded-[18px]', i % 2 ? 'w-1/2' : 'w-2/5')} />
                      </div>
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-chip text-chip-ink"><ChatBubbleLeftRightIcon className="h-6 w-6" aria-hidden="true" /></span>
                    <p className="text-sm text-muted">{t('thread_empty')}</p>
                  </div>
                ) : (
                  <>
                    {hasOlder && (
                      <div className="mb-2 flex justify-center">
                        <Button size="xs" variant="secondary" loading={loadingOlder} onClick={loadOlder}>{t('load_older')}</Button>
                      </div>
                    )}
                    {thread.map(item => item.kind === 'day' ? (
                      <div key={item.key} className="sticky top-0 z-[1] my-3 flex justify-center">
                        <span className="rounded-full border border-line bg-surface/95 px-3 py-1 text-[11.5px] font-medium text-muted shadow-sm backdrop-blur">{item.label}</span>
                      </div>
                    ) : (
                      <MessageBubble key={item.msg.id} msg={item.msg} grouped={item.grouped} extra={<MessageAiExtra msg={item.msg} ai={ai} />} />
                    ))}
                  </>
                )}
              </div>

              {canEdit ? (
                <Composer
                  mode={draft.mode}
                  onMode={m => { drafts.patch(draftKey, { mode: m }); setShowQuickReplies(false); setShowEmoji(false); textareaRef.current?.focus() }}
                  text={draft.text}
                  onText={setText}
                  onSend={sendMessage}
                  onAddNote={addNote}
                  sending={draft.sending}
                  savingNote={draft.savingNote}
                  textareaRef={textareaRef}
                  quickReplies={quickReplies}
                  onReloadQuickReplies={loadQuickReplies}
                  showQuickReplies={showQuickReplies}
                  onShowQuickReplies={setShowQuickReplies}
                  showEmoji={showEmoji}
                  onShowEmoji={setShowEmoji}
                  attachment={draft.attachment}
                  onAttachmentCaption={v => drafts.patch(draftKey, d => (d.attachment ? { attachment: { ...d.attachment, caption: v } } : {}))}
                  fileInputRef={fileInputRef}
                  onPickAttachment={pickAttachment}
                  onCancelAttachment={() => setAttachment(null)}
                  onSendAttachment={sendAttachment}
                  uploadingAttachment={!!draft.uploading}
                  uploadProgress={draft.progress}
                  windowState={loadingMessages ? { kind: 'na' } : effectiveWin}
                  onOpenTemplates={() => setTemplatesOpen(true)}
                  aiAvailable={aiAvailable}
                  aiSuggestion={draft.suggestion}
                  aiLoading={draft.suggesting}
                  onSuggest={suggestReply}
                  onUseSuggestion={() => { drafts.patch(draftKey, d => ({ text: d.suggestion || d.text, suggestion: null })); textareaRef.current?.focus() }}
                  onDismissSuggestion={() => drafts.patch(draftKey, { suggestion: null })}
                  kbSuggestions={<KbSuggestions thread={messages} onInsert={v => { setText(v); textareaRef.current?.focus() }} />}
                  channelNote={sender ? inboxes && <SenderNotice conv={activeConv} sender={sender} numbers={inboxes} onPick={pickSender} />
                    : !loadingMessages && <><ChannelComposerNote state={channelState} conv={activeConv} /><EmailSubject state={channelState} value={draft.subject} onChange={v => drafts.patch(draftKey, { subject: v })} /></>}
                  captionNote={onChannel && draft.attachment && channelState.captionApart(draft.attachment.caption) ? tci('caption_apart') : null}
                  channelCounter={onChannel ? <ChannelCounter state={channelState} /> : undefined}
                  sendBlocked={sender ? !sender.id : channelState.blocked}
                  attachBlocked={sender ? !sender.id : channelState.closed}
                  noAttachments={channelState.noAttachments || channelState.disconnected}
                />
              ) : (
                <div className="flex items-center gap-2.5 border-t border-line-soft bg-surface px-4 py-3 text-[13px] text-muted" role="status">
                  <EyeIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span><span className="font-semibold text-ink">{t('view_only')}</span> · {t('view_only_d')}</span>
                </div>
              )}
            </section>

            {/* Customer panel: beside the thread on wide screens, a sheet otherwise */}
            {isWide && panel}
          </div>
        ) : (
          <div className="hidden flex-1 flex-col items-center justify-center gap-3 bg-canvas p-8 text-center md:flex">
            <span className="flex h-20 w-20 items-center justify-center rounded-[26px] bg-brand-gradient text-[#04282C] shadow-glow">
              <ChatBubbleLeftRightIcon className="h-10 w-10" aria-hidden="true" />
            </span>
            <h2 className="mt-2 text-xl font-bold text-ink">{t('select_title')}</h2>
            <p className="max-w-xs text-sm text-muted">{t('select_d')}</p>
          </div>
        )}
      </div>
      </div>

      {!isWide && panel && (
        <div className="fixed inset-0 z-overlay flex justify-end" role="dialog" aria-modal="true" aria-label={t('details')}
          onKeyDown={e => { if (e.key === 'Escape') setShowDetails(false) }}>
          <button type="button" className="absolute inset-0 bg-overlay/50 backdrop-blur-[2px]" aria-label={t('close')} onClick={() => setShowDetails(false)} />
          <div className="relative h-full w-[min(92vw,380px)] shadow-dropdown">{panel}</div>
        </div>
      )}

      {canEdit && (
        <TemplatesModal
          open={templatesOpen}
          onClose={() => setTemplatesOpen(false)}
          instanceId={sender?.id}
          onSend={activeConv ? sendTemplate : undefined}
          defaults={{ first: activeConv?.contacts?.name || undefined }}
        />
      )}
    </DashboardLayout>
  )
}
