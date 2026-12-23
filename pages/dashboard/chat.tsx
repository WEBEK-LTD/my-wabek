import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQueryClient } from 'react-query'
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
import { useT } from '@/lib/i18n-local'
import inboxMessages from '@/locales/dashboard/inbox'
import { ConversationList, STATUS_KEYS } from '@/components/inbox/ConversationList'
import type { AssignFilter } from '@/components/inbox/ConversationList'
import { MessageBubble } from '@/components/inbox/MessageBubble'
import { Composer } from '@/components/inbox/Composer'
import KbSuggestions from '@/components/crm-support/kb/KbSuggestions'
import { CustomerPanel } from '@/components/inbox/CustomerPanel'
import { TemplatesModal, type InboxTemplate, type TemplateParams } from '@/components/inbox/TemplatesModal'
import { apiErrorText, dayLabel, isAiMessage, windowState } from '@/components/inbox/utils'
// Unified inbox: Instagram / Messenger / Telegram / SMS / email (lib/channels)
import { ChannelBadge } from '@/components/channels/ChannelBadge'
import { ChannelComposerNote, ChannelCounter, useChannelInbox, isChannelConv, channelThreadState } from '@/components/channels/inbox'
import { displayPhone, isPlaceholderPhone, type Channel } from '@/lib/channels/types'
import { ConversationAiBadges, MessageAiExtra, TranslateToggle, useAiInboxFilters, useInboxAi } from '@/components/ai-crm/inbox'

/** ≥1280px: the customer panel sits beside the thread instead of over it. */
function useIsWide() {
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)')
    const on = () => setWide(mq.matches)
    on()
    mq.addEventListener?.('change', on)
    return () => mq.removeEventListener?.('change', on)
  }, [])
  return wide
}

const PENDING_STATUSES = new Set(['pending', 'sending', 'waiting', 'sent'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Channel conversations (lib/channels) only take their own account's messages; WhatsApp ones never take channel messages. */
const sameChannel = (conv: any, m: any) => (conv.channel_account_id || null) === (m.channel_account_id || null)

/** Same thread = same contact on the same number (a conversation without a number matches any). */
const sameThread = (conv: any, m: any) =>
  !!conv && m.contact_id === conv.contact_id && sameChannel(conv, m) && (!conv.instance_id || !m.instance_id || m.instance_id === conv.instance_id)

/** The listed conversation a message belongs to. */
const convMatches = (c: any, m: any) =>
  c.contact_id === m.contact_id && sameChannel(c, m) && (!m.instance_id || !c.instance_id || c.instance_id === m.instance_id)

/** Header / list title: name, the channel handle, the phone — never a placeholder phone. */
const convTitle = (conv: any): string =>
  conv?.contacts?.name || conv?.channel_identity?.display_name || (conv?.channel_identity?.username ? `@${conv.channel_identity.username}` : '')
  || displayPhone(conv?.contacts?.phone) || conv?.channel_identity?.external_id || ''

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
  const isWide = useIsWide()
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canEdit = can('inbox', 'edit')

  // ── Conversation list ───────────────────────────────────────
  const [conversations, setConversations] = useState<any[]>([])
  const [total, setTotal] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const pageRef = useRef(1)
  const listSeqRef = useRef(0)
  const [loading, setLoading] = useState(true)
  const [searchQ, setSearchQ] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('open')
  const [assignFilter, setAssignFilter] = useState<AssignFilter>('all')
  const [channelFilter, setChannelFilter] = useState<Channel | null>(null)
  const channelInbox = useChannelInbox()
  const [unreadCounts, setUnreadCounts] = useState<Record<string, number>>({}) // conversation id → unread

  // Inboxes = the connected numbers this person may use (also the reply numbers)
  const [inboxes, setInboxes] = useState<any[]>([])
  const [canSeeAll, setCanSeeAll] = useState(true)
  const [selectedInbox, setSelectedInbox] = useState<string | null>(null) // null = All Inboxes
  const [inboxesReady, setInboxesReady] = useState(false)

  // Current selection for async code (polling, late responses): always the
  // latest values, never a stale closure.
  const selRef = useRef({ inbox: null as string | null, status: 'open', assign: 'all' as AssignFilter, search: '', canSeeAll: true, channel: null as Channel | null })
  selRef.current = { inbox: selectedInbox, status: statusFilter, assign: assignFilter, search: debouncedSearch.trim(), canSeeAll, channel: channelFilter }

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

  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [attachment, setAttachment] = useState<any>(null) // { file, previewUrl, type, caption }
  const [uploadingAttachment, setUploadingAttachment] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [showQuickReplies, setShowQuickReplies] = useState(false)
  const [quickReplies, setQuickReplies] = useState<any[]>([])
  const [showEmoji, setShowEmoji] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  // Large screens open the customer panel by default (true three-pane view).
  useEffect(() => { if (window.matchMedia('(min-width: 1536px)').matches) setShowDetails(true) }, [])
  const [teamMembers, setTeamMembers] = useState<any[]>([])
  const [owner, setOwner] = useState<{ id: string; name: string } | null>(null)
  const [windowWarning, setWindowWarning] = useState<string | null>(null)
  const [mode, setMode] = useState<'reply' | 'note'>('reply')
  const [savingNote, setSavingNote] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [contactDetails, setContactDetails] = useState<Record<string, any>>({})
  const [contactLoading, setContactLoading] = useState(false)
  const [aiSuggestion, setAiSuggestion] = useState<string | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiBlocked, setAiBlocked] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  /** Sidebar badge (DashboardLayout) re-reads the unread totals. */
  const refreshShellBadge = () => { qc.invalidateQueries('shell-inbox-unread') }

  // ── Loading the list (server-side filters, search and paging) ──
  const loadConversations = useCallback(async (opts: { append?: boolean } = {}) => {
    const sel = selRef.current
    const page = opts.append ? pageRef.current + 1 : 1
    const seq = ++listSeqRef.current
    const params: Record<string, string> = { status: sel.status, page: String(page) }
    if (sel.inbox) params.instance_id = sel.inbox
    else if (sel.canSeeAll) params.instance_id = 'all'
    if (sel.search) params.search = sel.search
    if (sel.channel) params.channel = sel.channel
    if (sel.assign === 'mine') params.assigned_to = 'me'
    else if (sel.assign === 'unassigned') params.assigned_to = 'none'
    if (opts.append) setLoadingMore(true)
    try {
      const { data } = await axios.get('/api/inbox', { params })
      if (seq !== listSeqRef.current) return // a newer request (other inbox / filter) owns the list
      const rows: any[] = data.conversations || []
      pageRef.current = page
      setConversations(prev => {
        if (!opts.append) return rows
        const seen = new Set(prev.map(c => c.id))
        return [...prev, ...rows.filter(c => !seen.has(c.id))]
      })
      setTotal(typeof data.total === 'number' ? data.total : rows.length)
      setHasMore(data.has_more ?? rows.length >= 30)
      setUnreadCounts(prev => {
        const next = opts.append ? { ...prev } : {}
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
      const list = data.inboxes || []
      setInboxes(list)
      setCanSeeAll(data.can_see_all ?? true)
      return { list, canSeeAll: data.can_see_all ?? true, lastId: data.last_inbox_id as string | null }
    } catch {
      return null
    }
  }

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
        const lastId = r.lastId || stored
        if (lastId && r.list.find((i: any) => i.id === lastId)) resolved = lastId
        else if (!r.canSeeAll && r.list.length > 0) resolved = r.list[0].id
        selRef.current = { ...selRef.current, inbox: resolved, canSeeAll: r.canSeeAll }
      }
      setSelectedInbox(resolved)
      await loadConversations()
      if (cancelled) return
      setInboxesReady(true)
      setLoading(false)
    })()
    axios.get('/api/quick-replies').then(r => setQuickReplies(r.data.replies || [])).catch(() => {})
    axios.get('/api/team').then(r => { setTeamMembers(r.data.members || []); setOwner(r.data.owner || null) }).catch(() => {})
    return () => { cancelled = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Search: debounced, on the server.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQ), 350)
    return () => clearTimeout(timer)
  }, [searchQ])

  // Filters changed → first page again (selRef already holds the new values).
  const filtersKey = `${statusFilter}|${assignFilter === 'mine' || assignFilter === 'unassigned' ? assignFilter : ''}|${debouncedSearch.trim()}|${channelFilter || ''}`
  const firstFilters = useRef(true)
  useEffect(() => {
    if (firstFilters.current) { firstFilters.current = false; return }
    if (!inboxesReady) return
    loadConversations()
  }, [filtersKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const switchInbox = (inboxId: string | null) => {
    setSelectedInbox(inboxId)
    selRef.current = { ...selRef.current, inbox: inboxId }
    setActiveConv(null)
    setMessages([])
    try {
      if (inboxId) localStorage.setItem('last_inbox_id', inboxId)
      else localStorage.removeItem('last_inbox_id')
    } catch {}
    axios.post('/api/inbox/set-last-inbox', { inbox_id: inboxId }).catch(() => {})
    loadConversations()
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
    if (had && conv.instance_id) {
      setInboxes(prev => prev.map(i => i.id === conv.instance_id ? { ...i, unread: Math.max(0, (i.unread || 0) - had) } : i))
    }
    axios.post('/api/inbox/read', { conversation_id: conv.id }).then(refreshShellBadge).catch(() => {})
  }

  const openConversation = async (conv: any) => {
    const seq = ++openSeqRef.current
    setActiveConv(conv)
    activeConvRef.current = conv
    if (!isWide) setShowDetails(false)
    setWindowWarning(null)
    setAiSuggestion(null)
    setMode('reply')
    markRead(conv)
    setMessages([])
    setHasOlder(false)
    setLoadingMessages(true)
    try {
      const params: Record<string, string | number> = { contact_id: conv.contact_id, limit: 50, _t: Date.now() }
      if (conv.channel_account_id) params.channel_account_id = conv.channel_account_id
      else if (conv.instance_id) params.instance_id = conv.instance_id
      const { data } = await axios.get('/api/whatsapp/messages', { params })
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
      const params: Record<string, string | number> = { contact_id: conv.contact_id, limit: 50, before: first.created_at }
      if (conv.channel_account_id) params.channel_account_id = conv.channel_account_id
      else if (conv.instance_id) params.instance_id = conv.instance_id
      const { data } = await axios.get('/api/whatsapp/messages', { params })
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

  // Deep link: /dashboard/chat?contact=<id> (e.g. "open chat" on a contact page)
  // opens that contact's conversation, or starts one when none exists yet.
  const router = useRouter()
  const deepLinkDone = useRef(false)
  useEffect(() => {
    if (loading || deepLinkDone.current || !router.isReady) return
    const raw = router.query.contact
    const contactId = typeof raw === 'string' && UUID_RE.test(raw) ? raw : null
    if (!contactId) return
    deepLinkDone.current = true
    ;(async () => {
      try {
        const known = conversations.find(cv => cv.contact_id === contactId)
        if (known) { openConversation(known); return }
        const { data } = await axios.get('/api/inbox', { params: { status: 'all', contact_id: contactId, ...(canSeeAll ? { instance_id: 'all' } : {}) } })
        const found = (data?.conversations || [])[0]
        if (found) {
          setConversations(prev => (prev.some(cv => cv.id === found.id) ? prev : [found, ...prev]))
          if (typeof found.unread === 'number') setUnreadCounts(prev => ({ ...prev, [found.id]: found.unread }))
          openConversation(found)
          return
        }
        // No conversation yet: open an empty thread; the conversation row is
        // created on the first change (status, note …) — see ensureConversation.
        const { data: cd } = await axios.get(`/api/contacts/${contactId}`)
        const contact = cd?.contact
        // A channel-only contact (Instagram/Messenger/Telegram/email) has no WhatsApp number to start a thread with.
        if (!contact || isPlaceholderPhone(contact.phone)) return
        openConversation({
          id: null, contact_id: contact.id, instance_id: selectedInbox || inboxes[0]?.id || null, status: 'open',
          contacts: { id: contact.id, name: contact.name, phone: contact.phone, tags: contact.tags },
        })
      } catch { /* invalid or inaccessible contact: stay on the list */ }
    })()
  }, [loading, router.isReady, router.query.contact]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Live updates ────────────────────────────────────────────
  // Authenticated polling of /api/inbox/updates (server-scoped to this
  // account and the member's inboxes). The same request returns the status
  // of this thread's outgoing messages (no second poll). Everything it reads
  // comes from refs, so the effect never needs to restart.
  const seenMsgIdsRef = useRef(new Set<string>())
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleListReload = () => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current)
    reloadTimerRef.current = setTimeout(() => { reloadTimerRef.current = null; loadConversations() }, 400)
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

    const mergeIntoThread = (newMsg: any) => {
      setMessages(prev => {
        if (prev.find(m => m.id === newMsg.id)) return prev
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

    // A message that is here already: its status, or a text the customer edited.
    const refreshMessage = (m: any) => {
      setMessages(prev => prev.map(x => (x.id === m.id && (x.status !== m.status || x.content !== m.content)) ? { ...x, status: m.status, content: m.content, meta: m.meta } : x))
      setConversations(prev => prev.some(c => c.last_message?.id === m.id && c.last_message.content !== m.content)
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
      // A conversation that is not in the list yet: reload the list for the
      // CURRENT selection (never replace it with another inbox).
      if (!knownConv && inSelection && newMsg.direction === 'inbound') scheduleListReload()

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
      if (knownConv) setUnreadCounts(prev => ({ ...prev, [knownConv.id]: (prev[knownConv.id] || 0) + 1 }))
      if (newMsg.instance_id) {
        setInboxes(prev => prev.map((inbox: any) => inbox.id === newMsg.instance_id ? { ...inbox, unread: (inbox.unread || 0) + 1 } : inbox))
      }
    }

    const applyStatuses = (statuses: { id: string; status: string }[]) => {
      if (!statuses?.length) return
      const map = new Map(statuses.map(s => [s.id, s.status]))
      setMessages(prev => prev.some(m => map.has(m.id) && map.get(m.id) !== m.status)
        ? prev.map(m => (map.has(m.id) && map.get(m.id) !== m.status ? { ...m, status: map.get(m.id) } : m))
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
  // The reply goes out from the conversation's own number when it is
  // available to this person (the 24-hour window belongs to that number).
  const sendingInstance = () =>
    inboxes.find(i => i.id === activeConv?.instance_id) || inboxes.find(i => i.id === selectedInbox) || inboxes[0]

  const sendMessage = async () => {
    if (!text.trim() || !activeConv || sending || !canEdit) return
    if (isChannelConv(activeConv)) { await sendChannelMessage(); return }
    const instance = sendingInstance()
    // No number to reply from: keep the text, no bubble.
    if (!instance) { toast.error(t('no_instance')); return }
    setSending(true)
    const typed = text.trim()
    const conv = activeConv
    // CRM AI live translation: the reply goes out in the customer's language (original kept).
    const prepared = await ai.prepareOutgoing(typed)
    if (!prepared) { setSending(false); return }
    const msgText = prepared.text
    setText('')
    setAiSuggestion(null)
    if (textareaRef.current) textareaRef.current.style.height = 'auto'

    // Optimistic update
    const tempMsg = { id: 'temp-' + Date.now(), direction: 'outbound', content: msgText, status: 'sending', created_at: new Date().toISOString(), type: 'text', contact_id: conv.contact_id, instance_id: instance.id }
    setMessages(prev => [...prev, tempMsg])

    try {
      const sendResp = await axios.post('/api/whatsapp/chat-send', {
        instance_id: instance.id,
        to: conv.contacts?.phone,
        text: msgText,
        contact_id: conv.contacts?.id || conv.contact_id,
      })

      // Replace temp message with sent status + real wa_message_id
      const waId = sendResp.data?.wa_message_id
      setMessages(prev => prev.map(m => m.id === tempMsg.id ? { ...m, status: 'sent', wa_message_id: waId } : m))
      ai.recordOriginal(waId, prepared)
      if (conv.id) {
        setUnreadCounts(prev => ({ ...prev, [conv.id]: 0 }))
        setConversations(prev => prev.map(c =>
          c.id === conv.id ? { ...c, last_message: { content: msgText, direction: 'outbound', created_at: new Date().toISOString() } } : c
        ))
      }
    } catch (e: any) {
      const data = e?.response?.data
      if (data?.outside_window) {
        // Keep the optimistic message and show the inline warning
        setMessages(prev => prev.map(m => m.id === tempMsg.id ? { ...m, status: 'failed', _windowWarning: true } : m))
        setWindowWarning('outside')
      } else {
        setMessages(prev => prev.map(m => m.id === tempMsg.id ? { ...m, status: 'failed' } : m))
        toast.error(apiErrorText(e, t, lang, 'send_failed'))
        setText(prev => prev || typed)
      }
    } finally { setSending(false) }
  }

  // ── Channel conversations (Instagram / Messenger / Telegram / SMS / email) ──
  const sendChannelMessage = async (media?: { url: string; type: string; mime?: string; filename?: string; caption?: string }) => {
    const conv = activeConvRef.current
    if (!conv?.id) return
    const msgText = media ? (media.caption || '') : text.trim()
    if (!media && channelState.blocked) return
    setSending(true)
    if (!media) {
      setText('')
      setAiSuggestion(null)
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
    }
    const tempMsg = {
      id: 'temp-' + Date.now(), direction: 'outbound', content: msgText, status: 'sending', created_at: new Date().toISOString(),
      type: media ? media.type : 'text', media_url: media?.url, media_mime_type: media?.mime, media_filename: media?.filename,
      contact_id: conv.contact_id, instance_id: null, channel: conv.channel, channel_account_id: conv.channel_account_id,
    }
    setMessages(prev => [...prev, tempMsg])
    try {
      const { data } = await axios.post('/api/channels/send', {
        conversation_id: conv.id, text: msgText,
        ...(media ? { media_url: media.url, media_type: media.type, media_mime_type: media.mime, media_filename: media.filename } : {}),
      })
      setMessages(prev => prev.map(m => m.id === tempMsg.id ? { ...m, id: data?.id || m.id, status: 'sent' } : m))
      setUnreadCounts(prev => ({ ...prev, [conv.id]: 0 }))
      setConversations(prev => prev.map(c => c.id === conv.id
        ? { ...c, last_message: { content: msgText || `[${tempMsg.type}]`, direction: 'outbound', created_at: new Date().toISOString(), type: tempMsg.type } } : c))
    } catch (e: any) {
      setMessages(prev => prev.map(m => m.id === tempMsg.id ? { ...m, status: 'failed' } : m))
      toast.error(channelInbox.sendError(e))
      if (!media) setText(prev => prev || msgText)
    } finally { setSending(false) }
  }

  // ── Approved template (Cloud API; reopens a conversation outside the 24h window) ──
  const sendTemplate = async (tpl: InboxTemplate, params: TemplateParams) => {
    if (!activeConv) return
    const instance = sendingInstance()
    if (!instance) { toast.error(t('no_instance')); throw new Error('no_instance') }
    const conv = activeConv
    try {
      const { data } = await axios.post('/api/whatsapp/chat-send', {
        instance_id: instance.id,
        to: conv.contacts?.phone,
        contact_id: conv.contacts?.id || conv.contact_id,
        template: { name: tpl.name, language: tpl.language, params },
      })
      const content = data?.content || `[${tpl.name}]`
      const now = new Date().toISOString()
      setMessages(prev => [...prev, {
        id: 'temp-' + Date.now(), direction: 'outbound', content, status: 'sent', created_at: now, type: 'text',
        wa_message_id: data?.wa_message_id, meta: { method: 'template', template: tpl.name, source: 'live_chat' },
      }])
      setConversations(prev => prev.map(cv =>
        cv.id && cv.id === conv.id ? { ...cv, last_message: { content, direction: 'outbound', created_at: now } } : cv
      ))
      toast.success(t('tpl_sent'))
    } catch (e: any) {
      toast.error(apiErrorText(e, t, lang, 'tpl_send_failed'))
      throw e
    }
  }

  // ── Attachments (isolated from the text sendMessage flow above) ──────────
  function mimeToWaType(mime: string) {
    if (!mime) return 'document'
    if (mime.startsWith('image/')) return 'image'
    if (mime.startsWith('video/')) return 'video'
    if (mime.startsWith('audio/')) return mime.includes('ogg') ? 'ptt' : 'audio'
    return 'document'
  }

  const pickAttachment = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 16 * 1024 * 1024) { toast.error(t('file_too_large')); return }
    const previewUrl = file.type.startsWith('image/') || file.type.startsWith('video/')
      ? URL.createObjectURL(file) : null
    setAttachment({ file, previewUrl, type: mimeToWaType(file.type), caption: '' })
    e.target.value = '' // allow picking the same file again later
  }

  const cancelAttachment = () => {
    if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
    setAttachment(null)
  }

  const sendAttachment = async () => {
    if (!attachment || !activeConv || uploadingAttachment || !canEdit) return
    if (isChannelConv(activeConv)) {
      const att = attachment
      setUploadingAttachment(true)
      try {
        const formData = new FormData()
        formData.append('file', att.file)
        const { data: up } = await axios.post('/api/whatsapp/chat-upload', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
        cancelAttachment()
        const type = att.type === 'ptt' || att.type === 'audio' ? 'audio' : att.type === 'image' || att.type === 'video' ? att.type : 'document'
        await sendChannelMessage({ url: up.url, type, mime: up.mimeType, filename: up.filename, caption: att.caption })
      } catch (e: any) {
        toast.error(apiErrorText(e, t, lang, 'attachment_failed'))
      } finally { setUploadingAttachment(false) }
      return
    }
    const instance = sendingInstance()
    if (!instance) { toast.error(t('no_instance')); return }
    const conv = activeConv
    const att = attachment
    setUploadingAttachment(true)
    let tempId: string | null = null

    try {
      // 1. Upload to our storage
      const formData = new FormData()
      formData.append('file', att.file)
      const uploadResp = await axios.post('/api/whatsapp/chat-upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      const { url, mimeType, filename } = uploadResp.data

      // Optimistic bubble (only this one is marked failed if sending fails)
      tempId = 'temp-' + Date.now()
      const tempMsg = {
        id: tempId, direction: 'outbound', content: att.caption,
        status: 'sending', created_at: new Date().toISOString(),
        type: att.type, media_url: url, media_mime_type: mimeType, media_filename: filename,
        contact_id: conv.contact_id, instance_id: instance.id,
      }
      setMessages(prev => [...prev, tempMsg])
      const sentCaption = att.caption
      cancelAttachment()

      // 2. Send via existing chat-send endpoint (media branch)
      const sendResp = await axios.post('/api/whatsapp/chat-send', {
        instance_id: instance.id,
        to: conv.contacts?.phone,
        text: sentCaption || undefined,
        media_url: url,
        media_type: att.type,
        media_mime_type: mimeType,
        media_filename: filename,
        contact_id: conv.contacts?.id || conv.contact_id,
      })

      const waId = sendResp.data?.wa_message_id
      setMessages(prev => prev.map(m => m.id === tempId ? { ...m, status: 'sent', wa_message_id: waId } : m))
      setConversations(prev => prev.map(c =>
        c.id && c.id === conv.id ? { ...c, last_message: { content: sentCaption || `[${att.type}]`, direction: 'outbound', created_at: new Date().toISOString(), type: att.type } } : c
      ))
    } catch (e: any) {
      const data = e?.response?.data
      const failId = tempId
      if (data?.outside_window) {
        if (failId) setMessages(prev => prev.map(m => m.id === failId ? { ...m, status: 'failed', _windowWarning: true } : m))
        setWindowWarning('outside')
      } else {
        if (failId) setMessages(prev => prev.map(m => m.id === failId ? { ...m, status: 'failed' } : m))
        toast.error(apiErrorText(e, t, lang, 'attachment_failed'))
      }
    } finally { setUploadingAttachment(false) }
  }

  // ── Conversation changes ────────────────────────────────────
  /** A thread opened from a contact without a conversation row gets one on its first change. */
  const ensureConversation = async (): Promise<any | null> => {
    const conv = activeConvRef.current
    if (!conv) return null
    if (conv.id) return conv
    try {
      const { data } = await axios.post('/api/inbox', { contact_id: conv.contact_id, ...(conv.instance_id ? { instance_id: conv.instance_id } : {}) })
      const created = { ...conv, ...data.conversation, contacts: conv.contacts, whatsapp_instances: conv.whatsapp_instances }
      setActiveConv(created)
      activeConvRef.current = created
      setConversations(prev => (prev.some(c => c.id === created.id) ? prev : [created, ...prev]))
      return created
    } catch {
      toast.error(t('update_failed'))
      return null
    }
  }

  /** Opens a listed conversation, or loads it (e.g. one just started on SMS / email from the customer panel). */
  const openConversationById = async (conversationId: string, contactId: string) => {
    const known = conversationsRef.current.find(c => c.id === conversationId)
    if (known) { openConversation(known); return }
    try {
      const { data } = await axios.get('/api/inbox', { params: { status: 'all', contact_id: contactId, ...(canSeeAll ? { instance_id: 'all' } : {}) } })
      const found = (data?.conversations || []).find((c: any) => c.id === conversationId)
      if (!found) return
      setConversations(prev => (prev.some(cv => cv.id === found.id) ? prev : [found, ...prev]))
      openConversation(found)
    } catch { toast.error(t('load_failed')) }
  }

  const updateConversation = async (updates: Record<string, unknown>, successMsg?: string) => {
    if (!activeConv || !canEdit) return false
    const conv = await ensureConversation()
    if (!conv?.id) return false
    try {
      const { data } = await axios.put(`/api/inbox/${conv.id}`, updates)
      setActiveConv((prev: any) => (prev && prev.contact_id === conv.contact_id ? { ...prev, ...data.conversation } : prev))
      setConversations(prev => prev.map(c => c.id === conv.id ? { ...c, ...data.conversation } : c))
      toast.success(successMsg || t('updated'))
      return true
    } catch { toast.error(t('update_failed')); return false }
  }

  // ── Internal notes (appended server-side to the conversation's notes) ──
  const addNote = async () => {
    const note = text.trim()
    if (!note || !activeConv || savingNote || !canEdit) return
    setSavingNote(true)
    const stamp = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())
    const entry = `[${stamp}${user?.name ? ` · ${user.name}` : ''}] ${note}`
    const ok = await updateConversation({ append_note: entry }, t('note_added'))
    if (ok) setText('')
    setSavingNote(false)
  }

  // ── CRM AI: transcripts, live translation, sentiment / intent badges and filters ─
  const ai = useInboxAi({ contactId: activeConv?.contact_id, messages, conversations, canEdit })
  const aiFilters = useAiInboxFilters(ai)

  // ── AI reply suggestion (on demand; server builds it from the conversation) ─
  const lastInbound = useMemo(() => [...messages].reverse().find(m => m.direction === 'inbound' && m.content), [messages])
  const suggestReply = async () => {
    if (!activeConv || aiLoading) return
    setAiLoading(true)
    setAiSuggestion(null)
    try {
      const { data } = await axios.post('/api/ai/suggest', activeConv.id
        ? { conversation_id: activeConv.id }
        : { contact_id: activeConv.contact_id, instance_id: activeConv.instance_id || undefined })
      if (data?.suggestion) setAiSuggestion(String(data.suggestion).trim())
      else toast.error(t('ai_failed'))
    } catch (e: any) {
      if (e?.response?.data?.upgrade_required) { setAiBlocked(true); toast.error(t('ai_upgrade')) }
      else toast.error(apiErrorText(e, t, lang, 'ai_failed'))
    } finally { setAiLoading(false) }
  }

  // ── Contact details for the side panel ─────────────────────────────────
  const panelOpen = !!activeConv && showDetails
  useEffect(() => {
    const id = activeConv?.contact_id
    if (!panelOpen || !id || contactDetails[id]) return
    setContactLoading(true)
    axios.get(`/api/contacts/${id}`)
      .then(r => setContactDetails(prev => ({ ...prev, [id]: r.data.contact })))
      .catch(() => {})
      .finally(() => setContactLoading(false))
  }, [panelOpen, activeConv?.contact_id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Search, status, "mine" and "unassigned" are applied by the server;
  // "AI" and "awaiting reply" depend on the last message (loaded pages only).
  const filteredConvs = conversations.filter(c => {
    if (assignFilter === 'ai' && !isAiMessage(c.last_message)) return false
    if (assignFilter === 'waiting' && c.last_message?.direction !== 'inbound') return false
    if (!aiFilters.matches(c.contact_id)) return false
    return true
  })

  // Channel conversations: their own reply rules (Meta 24 h / 7 days, text limits); no WhatsApp window.
  const channelState = channelThreadState(activeConv, messages, text, channelInbox.limits)

  // 24-hour window of the conversation's number
  const win = activeConv && !isChannelConv(activeConv) ? windowState(messages, activeConv.whatsapp_instances || (activeConv.instance_id ? { id: activeConv.instance_id } : null)) : { kind: 'na' as const }
  const effectiveWin = windowWarning === 'outside' && win.kind !== 'na' ? { kind: 'closed' as const, lastInbound: null } : win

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
  const aiAvailable = canEdit && !aiBlocked && !!lastInbound && messages[messages.length - 1]?.direction === 'inbound'

  const panel = activeConv && showDetails ? (
    <CustomerPanel
      conv={activeConv}
      contact={contact}
      contactLoading={contactLoading && !contact}
      messages={messages}
      user={user}
      teamMembers={teamMembers}
      owner={owner}
      readOnly={!canEdit}
      onUpdate={updates => updateConversation(updates)}
      onClose={() => setShowDetails(false)}
      onOpenConversation={openConversationById}
      className={isWide ? 'w-[320px] shrink-0 border-s border-line-soft' : 'h-full w-full'}
    />
  ) : null

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex min-h-[460px] flex-1 overflow-hidden rounded-panel border border-line bg-surface shadow-card">

        {/* Conversations */}
        <ConversationList
          className={cn('w-full shrink-0 md:flex md:w-[340px] md:border-e md:border-line-soft lg:w-[360px]', activeConv ? 'hidden' : 'flex')}
          conversations={filteredConvs}
          totalCount={total}
          loading={loading}
          activeId={activeConv?.id}
          unreadCounts={unreadCounts}
          inboxes={inboxes}
          canSeeAll={canSeeAll}
          selectedInbox={selectedInbox}
          onSwitchInbox={switchInbox}
          searchQ={searchQ}
          onSearch={setSearchQ}
          statusFilter={statusFilter}
          onStatusFilter={setStatusFilter}
          assignFilter={assignFilter}
          onAssignFilter={setAssignFilter}
          onRefresh={() => { loadConversations(); loadInboxes(); refreshShellBadge() }}
          onOpen={openConversation}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={() => loadConversations({ append: true })}
          channels={channelInbox.channels}
          channelFilter={channelFilter}
          onChannelFilter={c => { setChannelFilter(c); selRef.current = { ...selRef.current, channel: c } }}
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
                  mode={mode}
                  onMode={m => { setMode(m); setShowQuickReplies(false); setShowEmoji(false); textareaRef.current?.focus() }}
                  text={text}
                  onText={setText}
                  onSend={sendMessage}
                  onAddNote={addNote}
                  sending={sending}
                  savingNote={savingNote}
                  textareaRef={textareaRef}
                  quickReplies={quickReplies}
                  showQuickReplies={showQuickReplies}
                  onShowQuickReplies={setShowQuickReplies}
                  showEmoji={showEmoji}
                  onShowEmoji={setShowEmoji}
                  attachment={attachment}
                  onAttachmentCaption={v => setAttachment((a: any) => ({ ...a, caption: v }))}
                  fileInputRef={fileInputRef}
                  onPickAttachment={pickAttachment}
                  onCancelAttachment={cancelAttachment}
                  onSendAttachment={sendAttachment}
                  uploadingAttachment={uploadingAttachment}
                  windowState={loadingMessages ? { kind: 'na' } : effectiveWin}
                  onOpenTemplates={() => setTemplatesOpen(true)}
                  aiAvailable={aiAvailable}
                  aiSuggestion={aiSuggestion}
                  aiLoading={aiLoading}
                  onSuggest={suggestReply}
                  onUseSuggestion={() => { if (aiSuggestion) setText(aiSuggestion); setAiSuggestion(null); textareaRef.current?.focus() }}
                  onDismissSuggestion={() => setAiSuggestion(null)}
                  kbSuggestions={<KbSuggestions thread={messages} onInsert={v => { setText(v); textareaRef.current?.focus() }} />}
                  channelNote={isChannelConv(activeConv) && !loadingMessages ? <ChannelComposerNote state={channelState} conv={activeConv} /> : undefined}
                  channelCounter={isChannelConv(activeConv) ? <ChannelCounter state={channelState} /> : undefined}
                  sendBlocked={channelState.blocked}
                  noAttachments={channelState.noAttachments}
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
          instanceId={sendingInstance()?.id || activeConv?.instance_id}
          onSend={activeConv ? sendTemplate : undefined}
          defaults={{ first: activeConv?.contacts?.name || undefined }}
        />
      )}
    </DashboardLayout>
  )
}
