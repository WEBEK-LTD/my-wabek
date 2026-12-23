import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActionSheetIOS, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native'
import { Modal } from '@/components/AppModal'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import { Image } from 'expo-image'
import * as ImagePicker from 'expo-image-picker'
import * as DocumentPicker from 'expo-document-picker'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useAuth } from '@/lib/auth'
import { api, ApiError } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { cachedConversation, noteConversationRead, rememberConversation } from '@/lib/convCache'
import { useInboxT } from '@/i18n/inbox'
import { useInboxAi, useAnnotations, useTranslatePref, type Annotation } from '@/lib/inbox/ai'
import { channelOf, composerState, extraFiles, isAudio, templateRequest, threadSubject, tplFile, tplLink, tplVars, TPL_HEADER } from '@/lib/inbox/logic'
import { ChannelBadge, ChannelCounter, ChannelNote, MessageAiExtra, SummarySheet, useAiErrorText, useChannelErrorText } from '@/components/inbox/Bits'
import { C, F, shadow } from '@/lib/theme'
import { type Conversation, type Instance, type Message, type Template, fmtPhone, isCloud, isConnected, isHiddenNumber } from '@/lib/types'
import { Avatar, Btn, Empty, Field, IconBtn, Loader, Ltr, T, useToast } from '@/components/ui'
import { useRemindMe } from '@/components/Crm'
import { Icon, Ticks } from '@/components/Icon'
import { mediaLabel, messageText } from '@/components/ConversationRow'

const DAY = 24 * 60 * 60 * 1000

export default function Chat() {
  const { id, contact } = useLocalSearchParams<{ id: string; contact?: string }>()
  const { t, fmtTime, fmtDate, isRTL, lang } = useI18n()
  const ti = useInboxT()
  const ai = useInboxAi()
  const aiErr = useAiErrorText()
  const channelErr = useChannelErrorText()
  const { me } = useAuth()
  const toast = useToast()
  const errText = useErrorText()
  const [conv, setConv] = useState<Conversation | null>(() => cachedConversation(String(id)))
  const remindMe = useRemindMe()
  const [instance, setInstance] = useState<Instance | null>(null)
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [limit, setLimit] = useState(50)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const [tplOpen, setTplOpen] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const listRef = useRef<FlatList<Message>>(null)

  // Channel conversations (Instagram / Messenger / Telegram / SMS / email) have no WhatsApp number;
  // contacts first met there carry a placeholder phone ("x-…") that is never shown or dialled.
  const channel = conv ? channelOf(conv) : 'whatsapp'
  const channelConv = channel !== 'whatsapp'
  const rawPhone = conv?.contacts?.phone || ''
  const phone = /^x-[a-z]{2,3}-/.test(rawPhone) ? '' : rawPhone
  const shownPhone = isHiddenNumber(phone) ? t('hidden_number') : fmtPhone(phone)
  const contactName = conv?.contacts?.name || conv?.channel_identity?.display_name || (conv?.channel_identity?.username ? `@${conv.channel_identity.username}` : '') || shownPhone

  // Blocked contacts: their messages are dropped by the server and sending is refused.
  useEffect(() => {
    if (!conv?.contact_id) return
    api<{ contact: { is_blocked?: boolean } }>(`/api/contacts/${conv.contact_id}`)
      .then(r => setBlocked(!!r.contact?.is_blocked))
      .catch(() => {})
  }, [conv?.contact_id])

  const setBlock = async (value: boolean, spam = false) => {
    if (!conv) return
    try {
      await api(`/api/contacts/${conv.contact_id}`, { method: 'PUT', body: { is_blocked: value } })
      setBlocked(value)
      if (spam) {
        await api(`/api/inbox/${conv.id}`, { method: 'PUT', body: { status: 'spam' } })
        setConv(c => (c ? { ...c, status: 'spam' } : c))
      }
      toast(t(spam ? 'reported_spam' : value ? 'contact_blocked' : 'contact_unblocked'))
      if (spam) router.canGoBack() ? router.back() : router.replace('/inbox')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const confirmBlock = (spam: boolean) =>
    Alert.alert(t(spam ? 'report_spam_title' : 'block_title'), t('block_body'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t(spam ? 'report_spam' : 'block_contact'), style: 'destructive', onPress: () => void setBlock(true, spam) },
    ])

  // Not in the list cache (a notification, a team chat link): find it by its contact.
  // Nothing to find it by → back to the list.
  const [looking, setLooking] = useState(!conv)
  useEffect(() => {
    if (conv) return
    const contactId = typeof contact === 'string' && /^[0-9a-f-]{36}$/i.test(contact) ? contact : ''
    if (!contactId) { router.replace('/inbox'); return }
    api<{ conversations: Conversation[] }>('/api/inbox', { query: { status: 'all', contact_id: contactId } })
      .then(r => {
        const list = r.conversations || []
        const found = list.find(c => c.id === id) || list[0]
        if (found) { rememberConversation(found); setConv(found) } else router.replace('/inbox')
      })
      .catch(() => router.replace('/inbox'))
      .finally(() => setLooking(false))
  }, [conv, contact, id])

  useEffect(() => {
    if (!conv?.instance_id) return
    api<{ instance: Instance }>(`/api/whatsapp/instances/${conv.instance_id}`).then(r => setInstance(r.instance)).catch(() => setInstance(null))
  }, [conv?.instance_id])

  const load = useCallback(async () => {
    if (!conv) return
    try {
      const r = await api<{ messages: Message[] }>('/api/whatsapp/messages', { query: { contact_id: conv.contact_id, channel: conv.channel || undefined, ...(conv.channel_account_id ? { channel_account_id: conv.channel_account_id } : conv.instance_id ? { instance_id: conv.instance_id } : { former_instance_id: conv.former_instance_id || undefined }), limit } })
      setMessages(prev => {
        const pending = (prev || []).filter(m => m.local)
        return [...(r.messages || []), ...pending.filter(p => !(r.messages || []).some(m => m.content === p.content && m.direction === 'outbound' && Math.abs(new Date(m.created_at).getTime() - new Date(p.created_at).getTime()) < 120000))]
      })
      setLoadError(null)
    } catch (e) {
      setLoadError(e)
    }
  }, [conv, limit])

  useEffect(() => { void load() }, [load])
  useFocusEffect(useCallback(() => {
    const iv = setInterval(() => void load(), 4000)
    return () => clearInterval(iv)
  }, [load]))

  const lastInbound = useMemo(() => [...(messages || [])].reverse().find(m => m.direction === 'inbound'), [messages])

  // Opening the chat marks it read for the whole team (POST /api/inbox/read),
  // and so does each new incoming message while it's on screen. Best-effort:
  // a server without the endpoint (or the read markers) just keeps its count.
  const focused = useRef(false)
  const markRead = useCallback(() => {
    if (!conv?.id) return
    noteConversationRead(conv.id)
    api('/api/inbox/read', { method: 'POST', body: { conversation_id: conv.id } }).catch(() => {})
  }, [conv?.id])
  useFocusEffect(useCallback(() => {
    focused.current = true
    markRead()
    return () => { focused.current = false }
  }, [markRead]))
  const lastInboundId = lastInbound?.id
  const seenInbound = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!lastInboundId) return
    const first = seenInbound.current === undefined
    seenInbound.current = lastInboundId
    if (!first && focused.current) markRead()
  }, [lastInboundId, markRead])
  const cloud = isCloud(instance)
  const windowClosed = !channelConv && cloud && (!lastInbound || Date.now() - new Date(lastInbound.created_at).getTime() > DAY)
  // Nothing can be sent: the chat's number is not connected, or the number / channel account was removed.
  const numberDown = !!conv && (channelConv ? !conv.channel_account_id : !conv.instance_id || (!!instance && !isConnected(instance.status)))
  // Instagram / Messenger / Telegram / SMS / email: per-channel limits and Meta's reply window.
  const chState = channelConv && !numberDown ? composerState(channel, text, lastInbound?.created_at) : null
  const chBlocked = !!chState?.blocked
  const subject = channel === 'email' ? threadSubject(messages || []) : null

  // CRM AI: transcripts / translations under the bubbles, the translation switch.
  const { pref: trPref, set: setTrPref } = useTranslatePref(conv?.contact_id, ai.translation)
  const translating = ai.translation && !!trPref?.enabled
  const [annNonce, setAnnNonce] = useState(0)
  const annIds = useMemo(() => (messages || []).filter(m => (ai.transcription && isAudio(m)) || translating || m.direction === 'outbound').map(m => m.id), [messages, ai.transcription, translating])
  const annotations = useAnnotations(annIds, ai.transcription || ai.translation, annNonce)
  const [transcribing, setTranscribing] = useState<string | null>(null)
  const [summaryOpen, setSummaryOpen] = useState(false)

  const transcribe = async (messageId: string) => {
    setTranscribing(messageId)
    try {
      await api('/api/ai-crm/transcribe', { method: 'POST', body: { message_id: messageId } })
      setAnnNonce(n => n + 1)
    } catch (e) {
      toast(aiErr(e), 'error')
      setAnnNonce(n => n + 1)
    } finally {
      setTranscribing(null)
    }
  }

  // Live translation: inbound texts without a translation in my language get one.
  const asked = useRef(new Set<string>())
  useEffect(() => {
    if (!translating) return
    const ids = (messages || []).filter(m => m.direction === 'inbound' && !m.id.startsWith('local-') && !isAudio(m) && !!(m.content || '').trim() && !/^\[[a-z]+\]$/i.test((m.content || '').trim())
      && !(annotations[m.id]?.translation && annotations[m.id]?.translation_lang === lang) && !asked.current.has(m.id)).slice(-20).map(m => m.id)
    if (!ids.length) return
    ids.forEach(i => asked.current.add(i))
    api<{ failed?: string[] }>('/api/ai-crm/translate', { method: 'POST', body: { mode: 'inbound', message_ids: ids, target: lang } })
      .then(r => {
        setAnnNonce(n => n + 1)
        if (r.failed?.length) toast(ti('ib_translate_failed'), 'error')
      })
      .catch(e => toast(e instanceof ApiError && e.code === 'ai_bad_output' ? ti('ib_translate_failed') : aiErr(e), 'error'))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [translating, messages, annotations, lang])

  const toggleTranslate = async () => {
    try {
      asked.current.clear()
      const r = await setTrPref(!translating)
      toast(ti(r?.enabled ? 'ib_translate_on' : 'ib_translate_off'))
      if (r?.enabled && !r.customer_lang) toast(ti('ib_translate_unknown'))
    } catch (e) {
      toast(aiErr(e), 'error')
    }
  }

  /** With live translation on, my reply goes out in the customer's language (original kept as a note). */
  const prepareOutgoing = async (body: string): Promise<{ text: string; original?: string; lang?: string }> => {
    if (!translating || !conv || !trPref?.customer_lang) return { text: body }
    const r = await api<{ text: string; lang: string }>('/api/ai-crm/translate', { method: 'POST', body: { mode: 'outbound', contact_id: conv.contact_id, text: body } })
    return r.text && r.lang !== lang ? { text: r.text, original: body, lang: r.lang } : { text: body }
  }

  const send = async (payload: Record<string, unknown>, optimistic?: string) => {
    if (channelConv && conv) return sendOnChannel(payload, optimistic)
    if (!conv?.instance_id || !phone) return
    const temp: Message | null = optimistic
      ? { id: `local-${Date.now()}`, contact_id: conv.contact_id, instance_id: conv.instance_id, direction: 'outbound', type: 'text', content: optimistic, status: 'pending', created_at: new Date().toISOString(), local: 'sending' }
      : null
    if (temp) setMessages(m => [...(m || []), temp])
    setSending(true)
    try {
      const r = await api<{ wa_message_id?: string }>('/api/whatsapp/chat-send', { method: 'POST', body: { instance_id: conv.instance_id, to: phone, contact_id: conv.contact_id, ...payload } })
      if (temp) setMessages(m => (m || []).filter(x => x.id !== temp.id))
      await load()
      return r.wa_message_id || true
    } catch (e) {
      if (temp) setMessages(m => (m || []).map(x => (x.id === temp.id ? { ...x, local: 'failed', status: 'failed' } : x)))
      toast(e instanceof ApiError && e.code === 'templates_cloud_only' ? t('error_generic') : errText(e), 'error')
      return false
    } finally {
      setSending(false)
    }
  }

  /** Channel conversations reply through /api/channels/send (text and media URLs). */
  const sendOnChannel = async (payload: Record<string, unknown>, optimistic?: string) => {
    if (!conv) return false
    const temp: Message | null = optimistic
      ? { id: `local-${Date.now()}`, contact_id: conv.contact_id, instance_id: null, direction: 'outbound', type: 'text', content: optimistic, status: 'pending', created_at: new Date().toISOString(), local: 'sending' }
      : null
    if (temp) setMessages(m => [...(m || []), temp])
    setSending(true)
    try {
      await api('/api/channels/send', { method: 'POST', body: { conversation_id: conv.id, text: payload.text, ...(payload.media_url ? { media_url: payload.media_url, media_type: payload.media_type, media_mime_type: payload.media_mime_type, media_filename: payload.media_filename } : {}) } })
      if (temp) setMessages(m => (m || []).filter(x => x.id !== temp.id))
      await load()
      return true
    } catch (e) {
      if (temp) setMessages(m => (m || []).map(x => (x.id === temp.id ? { ...x, local: 'failed', status: 'failed' } : x)))
      toast(channelErr(e), 'error')
      return false
    } finally {
      setSending(false)
    }
  }

  const sendText = async () => {
    const body = text.trim()
    if (!body) return
    setText('')
    setSuggestion(null)
    let out: { text: string; original?: string; lang?: string } = { text: body }
    try {
      out = await prepareOutgoing(body)
    } catch (e) {
      toast(aiErr(e), 'error')
      setText(body)
      return
    }
    const ok = await send({ text: out.text }, out.text)
    if (!ok) { setText(body); return }
    if (out.original && typeof ok === 'string') {
      api('/api/ai-crm/annotations', { method: 'POST', body: { wa_message_id: ok, original: out.original, original_lang: lang, translation_lang: out.lang } })
        .then(() => setAnnNonce(n => n + 1)).catch(() => {})
    }
  }

  const attach = async (kind: 'image' | 'document') => {
    try {
      const file = kind === 'image' ? await pickMedia(['images', 'videos']) : await pickDocument()
      if (!file) return
      toast(t('uploading'))
      const up = await uploadFile(file)
      const mt = up.mimeType.startsWith('image/') ? 'image' : up.mimeType.startsWith('video/') ? 'video' : up.mimeType.startsWith('audio/') ? 'audio' : 'document'
      await send({ media_url: up.url, media_type: mt, media_mime_type: up.mimeType, media_filename: up.filename, text: text.trim() || undefined })
      setText('')
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const openAttach = () => {
    const options = [t('photo_library'), t('document'), t('cancel')]
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ options, cancelButtonIndex: 2 }, i => {
        if (i === 0) void attach('image')
        if (i === 1) void attach('document')
      })
    } else {
      Alert.alert(t('attach'), undefined, [
        { text: t('photo_library'), onPress: () => void attach('image') },
        { text: t('document'), onPress: () => void attach('document') },
        { text: t('cancel'), style: 'cancel' },
      ])
    }
  }

  const suggest = async () => {
    if (!conv) return
    setSuggesting(true)
    try {
      const r = await api<{ suggestion?: string }>('/api/ai/suggest', { method: 'POST', body: { conversation_id: conv.id } })
      if (r.suggestion) setSuggestion(r.suggestion.trim())
    } catch (e) {
      if (e instanceof ApiError && e.code === 'no_inbound') toast(ti('ib_suggest_none'))
      else if (e instanceof ApiError && e.status === 403 && e.data.upgrade_required === true) toast(ti('ib_upgrade_ai'), 'error')
      else toast(aiErr(e), 'error')
    } finally {
      setSuggesting(false)
    }
  }

  const update = async (patch: Record<string, unknown>) => {
    if (!conv) return
    try {
      const r = await api<{ conversation: Conversation }>(`/api/inbox/${conv.id}`, { method: 'PUT', body: patch })
      setConv(c => (c ? { ...c, ...r.conversation, contacts: c.contacts, whatsapp_instances: c.whatsapp_instances, last_message: c.last_message, assigned_user: patch.assigned_to === null ? null : c.assigned_user } : c))
      toast(t('saved'))
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const options = () => {
    if (!conv) return
    const mine = conv.assigned_to === me?.id
    const items: { label: string; run: () => void; destructive?: boolean }[] = [
      ...(ai.summary ? [{ label: ti('ib_summary_title'), run: () => setSummaryOpen(true) }] : []),
      ...(ai.translation && trPref ? [{ label: ti(translating ? 'ib_translate_off' : 'ib_translate_on'), run: () => void toggleTranslate() }] : []),
      { label: t('remind_me'), run: () => remindMe({ contactId: conv.contact_id, contactName, conversationId: conv.id }) },
      { label: t('task_new'), run: () => router.push({ pathname: '/task-new', params: { contact_id: conv.contact_id, contact_name: contactName, conversation_id: conv.id } }) },
      { label: t('customer_profile'), run: () => router.push(`/contact/${conv.contact_id}`) },
      conv.status === 'resolved' ? { label: t('reopen'), run: () => void update({ status: 'open' }) } : { label: t('mark_resolved'), run: () => void update({ status: 'resolved' }) },
      mine ? { label: t('unassign'), run: () => void update({ assigned_to: null }) } : { label: t('assign_to_me'), run: () => void update({ assigned_to: me?.id }) },
      ...(blocked
        ? [{ label: t('unblock_contact'), run: () => void setBlock(false) }]
        : [
            { label: t('report_spam'), run: () => confirmBlock(true), destructive: true },
            { label: t('block_contact'), run: () => confirmBlock(false), destructive: true },
          ]),
    ]
    if (Platform.OS === 'ios') {
      const destructive = items.map((x, i) => (x.destructive ? i : -1)).filter(i => i >= 0)
      ActionSheetIOS.showActionSheetWithOptions({ options: [...items.map(i => i.label), t('cancel')], cancelButtonIndex: items.length, destructiveButtonIndex: destructive, title: t('chat_options') }, i => items[i]?.run())
    } else {
      Alert.alert(t('chat_options'), undefined, [...items.map(i => ({ text: i.label, onPress: i.run, style: i.destructive ? ('destructive' as const) : undefined })), { text: t('cancel'), style: 'cancel' as const }])
    }
  }

  if (!conv) return looking ? <SafeAreaView style={{ flex: 1, backgroundColor: C.lineSoft }}><Loader /></SafeAreaView> : null

  const data = messages || []
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.lineSoft }}>
      <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.line }]}>
        <IconBtn name="back" label={t('back')} size={40} onPress={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))} />
        <Avatar name={contactName} size={42} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="semibold" size={15.5} numberOfLines={1}>{contactName}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {channelConv ? <ChannelBadge channel={channel} label={conv.channel_account?.name} small /> : instance ? (
              <View style={{ height: 16, paddingHorizontal: 5, borderRadius: 5, backgroundColor: cloud ? C.blueBg : C.chip, justifyContent: 'center' }}>
                <T w="bold" size={9.5} color={cloud ? C.blue : C.chipInk} style={{ lineHeight: 13 }}>{cloud ? t('type_cloud') : t('type_web')}</T>
              </View>
            ) : null}
            <Ltr size={12} color={C.muted} numberOfLines={1} style={{ flexShrink: 1 }}>{channelConv ? (conv.channel_identity?.username ? `@${conv.channel_identity.username}` : '') : shownPhone}</Ltr>
            {translating ? <Icon name="globe" size={13} color={C.chipInk} /> : null}
          </View>
        </View>
        <IconBtn name="more" label={t('chat_options')} size={40} onPress={options} />
      </View>

      {subject ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.line }}>
          <Icon name="mail" size={15} color={C.muted} />
          <T size={12} color={C.muted}>{ti('ib_subject')}</T>
          <T w="semibold" size={13} numberOfLines={1} style={{ flex: 1 }} selectable>{subject}</T>
        </View>
      ) : null}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={0}>
        {messages === null ? (
          loadError ? <Empty icon="alert" title={errText(loadError)} action={{ label: t('retry'), onPress: () => void load() }} /> : <Loader />
        ) : (
          <FlatList
            ref={listRef}
            data={data}
            keyExtractor={m => m.id}
            contentContainerStyle={{ padding: 12, gap: 8 }}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            ListHeaderComponent={data.length >= limit ? (
              <Pressable accessibilityRole="button" onPress={() => setLimit(l => l + 50)} style={{ alignSelf: 'center', padding: 8 }}>
                <T w="semibold" size={12.5} color={C.chipInk}>{t('load_earlier')}</T>
              </Pressable>
            ) : undefined}
            renderItem={({ item, index }) => {
              const prev = data[index - 1]
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(item.created_at).toDateString()
              return (
                <>
                  {newDay ? (
                    <View style={{ alignSelf: 'center', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 99, backgroundColor: 'rgba(255,255,255,0.85)', marginVertical: 4 }}>
                      <T size={11.5} color={C.muted}>{new Date(item.created_at).toDateString() === new Date().toDateString() ? t('today') : fmtDate(item.created_at)}</T>
                    </View>
                  ) : null}
                  <Bubble m={item} time={fmtTime(item.created_at)} ann={annotations[item.id]} canTranscribe={ai.transcription} translating={translating} transcribing={transcribing === item.id} onTranscribe={() => void transcribe(item.id)} onRetry={item.local === 'failed' ? () => { setMessages(ms => (ms || []).filter(x => x.id !== item.id)); void send({ text: item.content }, item.content || '') } : undefined} />
                </>
              )
            }}
          />
        )}

        {blocked ? (
          <View style={{ marginHorizontal: 12, marginBottom: 6, padding: 10, borderRadius: 14, backgroundColor: C.dangerBg, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="alert" size={16} color={C.danger} />
            <T size={12.5} color={C.danger} style={{ flex: 1 }}>{t('blocked_banner')}</T>
            <Pressable accessibilityRole="button" onPress={() => void setBlock(false)} hitSlop={8}>
              <T w="semibold" size={12.5} color={C.danger}>{t('unblock')}</T>
            </Pressable>
          </View>
        ) : null}

        {numberDown ? (
          <View style={{ marginHorizontal: 12, marginBottom: 6, padding: 10, borderRadius: 14, backgroundColor: C.dangerBg, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="unlink" size={16} color={C.danger} />
            <T size={12.5} color={C.danger} style={{ flex: 1 }}>{channelConv ? ti('ib_err_account_disabled') : t('no_number_for_chat')}</T>
          </View>
        ) : null}

        {suggestion ? (
          <View style={{ marginHorizontal: 12, marginBottom: 6, padding: 12, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: '#BFE6DF', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="sparkle" size={14} color={C.chipInk} />
              <T w="semibold" size={12} color={C.chipInk}>{t('suggest_reply')}</T>
              <View style={{ flex: 1 }} />
              <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={() => setSuggestion(null)} hitSlop={10}><Icon name="close" size={16} color={C.muted} /></Pressable>
            </View>
            <T size={13.5}>{suggestion}</T>
            <Btn title={t('use_suggestion')} size="sm" variant="dark" onPress={() => { setText(suggestion); setSuggestion(null) }} style={{ alignSelf: 'flex-start' }} />
          </View>
        ) : null}

        {chState ? <ChannelNote state={chState} emailFrom={conv.channel_account?.name} /> : null}
        {translating && trPref?.customer_lang && trPref.customer_lang !== lang ? (
          <View style={{ marginHorizontal: 12, marginBottom: 6, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="globe" size={13} color={C.chipInk} />
            <T size={12} color={C.chipInk} style={{ flex: 1 }}>{ti('ib_translating_send', { lang: trPref.customer_lang.toUpperCase() })}</T>
          </View>
        ) : null}

        {windowClosed ? (
          <View style={{ marginHorizontal: 12, marginBottom: 6, padding: 12, borderRadius: 16, backgroundColor: C.warningBg, gap: 10 }}>
            <T size={13} color={C.warning}>{t('window_closed')}</T>
            <Btn title={t('send_template')} icon="template" size="sm" variant="dark" onPress={() => setTplOpen(true)} style={{ alignSelf: 'flex-start' }} />
          </View>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 12, paddingBottom: 6 }}>
            {ai.suggest && !chBlocked && !numberDown ? (
              <Pressable accessibilityRole="button" onPress={suggest} disabled={suggesting} style={{ height: 34, paddingHorizontal: 10, borderRadius: 17, backgroundColor: C.surface, borderWidth: 1, borderColor: '#BFE6DF', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="sparkle" size={13} color={C.chipInk} stroke={2.2} />
                <T w="semibold" size={12} color={C.chipInk}>{suggesting ? t('ai_thinking') : t('suggest_reply')}</T>
              </Pressable>
            ) : null}
            {ai.summary ? (
              <Pressable accessibilityRole="button" onPress={() => setSummaryOpen(true)} style={{ height: 34, paddingHorizontal: 10, borderRadius: 17, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="note" size={13} color={C.ink} />
                <T size={12}>{ti('ib_summary')}</T>
              </Pressable>
            ) : null}
            {ai.translation && trPref ? (
              <Pressable accessibilityRole="switch" accessibilityState={{ checked: translating }} onPress={() => void toggleTranslate()} style={{ height: 34, paddingHorizontal: 10, borderRadius: 17, backgroundColor: translating ? C.chip : C.surface, borderWidth: 1, borderColor: translating ? '#BFE6DF' : C.line, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="globe" size={13} color={translating ? C.chipInk : C.ink} />
                <T w={translating ? 'semibold' : 'regular'} size={12} color={translating ? C.chipInk : C.ink}>{ti('ib_translate')}</T>
              </Pressable>
            ) : null}
            {cloud && !channelConv ? (
              <Pressable accessibilityRole="button" onPress={() => setTplOpen(true)} style={{ height: 32, paddingHorizontal: 10, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Icon name="template" size={13} color={C.ink} />
                <T size={12}>{t('send_template')}</T>
              </Pressable>
            ) : null}
          </ScrollView>
        )}
        {chState ? <ChannelCounter state={chState} /> : null}

        <SafeAreaView edges={['bottom']} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 2, paddingBottom: 10 }}>
          <View style={{ flex: 1, minHeight: 50, borderRadius: 25, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 6 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('attach')} onPress={openAttach} disabled={windowClosed || numberDown || chBlocked || (!!chState && !chState.attachments)} style={{ width: 40, height: 48, alignItems: 'center', justifyContent: 'center', opacity: windowClosed || numberDown || chBlocked || (!!chState && !chState.attachments) ? 0.4 : 1 }}>
              <Icon name="attach" size={20} color={C.muted} />
            </Pressable>
            <TextInput
              value={text}
              onChangeText={setText}
              placeholder={t('type_message')}
              placeholderTextColor="#8AA0A2"
              multiline
              editable={!windowClosed && !numberDown && chState?.window?.mode !== 'closed'}
              accessibilityLabel={t('type_message')}
              style={[{ flex: 1, minHeight: 48, maxHeight: 130, paddingVertical: 13, fontFamily: F.regular, fontSize: 15, color: C.ink }, Platform.OS === 'web' ? { textAlign: isRTL ? 'right' : 'left', outlineStyle: 'none' } as object : null]}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('send')}
            onPress={sendText}
            disabled={!text.trim() || sending || windowClosed || numberDown || chBlocked}
            style={[{ width: 50, height: 50, borderRadius: 25, overflow: 'hidden', opacity: !text.trim() || windowClosed || numberDown || chBlocked ? 0.5 : 1 }, shadow.glow]}
          >
            <LinearGradient colors={[C.teal, C.deep2]} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="send" size={20} color="#FFFFFF" />
            </LinearGradient>
          </Pressable>
        </SafeAreaView>
      </KeyboardAvoidingView>

      {summaryOpen ? <SummarySheet contactId={conv.contact_id} instanceId={conv.instance_id} onClose={() => setSummaryOpen(false)} /> : null}
      {tplOpen && conv.instance_id ? (
        <TemplateSheet
          instanceId={conv.instance_id}
          onClose={() => setTplOpen(false)}
          onSend={async template => {
            const ok = await send({ template })
            if (ok) setTplOpen(false)
          }}
        />
      ) : null}
    </SafeAreaView>
  )
}

function Bubble({ m, time, onRetry, ann, canTranscribe, translating, transcribing, onTranscribe }: { m: Message; time: string; onRetry?: () => void; ann?: Annotation; canTranscribe: boolean; translating: boolean; transcribing: boolean; onTranscribe: () => void }) {
  const { t } = useI18n()
  const out = m.direction === 'outbound'
  const ml = mediaLabel(m.type)
  const isImage = m.type === 'image' && !!m.media_url
  const text = messageText(m.media_url ? m : { content: m.content }, t)
  const body = (
    <>
      {isImage ? (
        <Image source={{ uri: m.media_url as string }} style={{ width: 220, height: 220, borderRadius: 12, marginBottom: m.content ? 6 : 2 }} contentFit="cover" accessibilityLabel={t('media_photo')} />
      ) : ml && m.media_url ? (
        <Pressable accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync(m.media_url as string)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: m.content ? 6 : 2 }}>
          <Icon name={m.type === 'document' ? 'doc' : 'attach'} size={18} color={out ? '#FFFFFF' : C.chipInk} />
          <T w="semibold" size={13.5} color={out ? '#FFFFFF' : C.chipInk} numberOfLines={1}>{m.media_filename || t(ml)}</T>
        </Pressable>
      ) : null}
      {extraFiles(m).map(f => f.mime.startsWith('image/') ? (
        <Image key={f.url} source={{ uri: f.url }} style={{ width: 220, height: 220, borderRadius: 12, marginBottom: 6 }} contentFit="cover" accessibilityLabel={t('media_photo')} />
      ) : (
        <Pressable key={f.url} accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync(f.url)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <Icon name="doc" size={18} color={out ? '#FFFFFF' : C.chipInk} />
          <T w="semibold" size={13.5} color={out ? '#FFFFFF' : C.chipInk} numberOfLines={1}>{f.filename || t('media_document')}</T>
        </Pressable>
      ))}
      {text ? <T size={14.5} color={out ? '#FFFFFF' : C.ink} selectable>{text}</T> : null}
      <MessageAiExtra out={out} audio={isAudio(m)} ann={ann} canTranscribe={canTranscribe && !m.local} busy={transcribing} onTranscribe={onTranscribe} translating={translating} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 }}>
        {m.meta?.edited ? <T size={10.5} color={out ? 'rgba(255,255,255,0.8)' : C.muted}>{t('message_edited')}</T> : null}
        <Ltr size={10.5} color={out ? 'rgba(255,255,255,0.8)' : C.muted}>{time}</Ltr>
        {out ? <Ticks status={m.local === 'sending' ? 'sent' : m.status || 'sent'} color="rgba(255,255,255,0.85)" /> : null}
      </View>
    </>
  )
  // The "tail" corner sits at the bottom, on the bubble's own side (logical start/end follow the language).
  const radius = { borderRadius: 18, ...(out ? { borderBottomEndRadius: 6 } : { borderBottomStartRadius: 6 }) }
  return (
    <View style={{ alignSelf: out ? 'flex-end' : 'flex-start', maxWidth: '80%' }}>
      {out ? (
        <LinearGradient colors={m.local === 'failed' ? [C.dangerDot, C.danger] : ['#0E8F96', C.deep2]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, opacity: m.local === 'sending' ? 0.7 : 1 }, radius]}>
          {body}
        </LinearGradient>
      ) : (
        <View style={[{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, backgroundColor: C.surface }, radius]}>{body}</View>
      )}
      {onRetry ? (
        <Pressable accessibilityRole="button" onPress={onRetry} style={{ alignSelf: 'flex-end', marginTop: 4, flexDirection: 'row', gap: 4, alignItems: 'center' }}>
          <Icon name="refresh" size={13} color={C.danger} />
          <T w="semibold" size={12} color={C.danger}>{t('send_failed')} {t('retry')}</T>
        </Pressable>
      ) : null}
    </View>
  )
}

type PickedFile = { uri: string; name: string; mime: string; size?: number }

/** A photo or video of the phone as JPEG / PNG or MP4: WhatsApp takes neither HEIC nor MOV, the iPhone's own formats. */
async function pickMedia(mediaTypes: ImagePicker.MediaType[]): Promise<PickedFile | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!perm.granted) return null
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes,
    quality: 0.85,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
  })
  const a = r.assets?.[0]
  return a ? { uri: a.uri, name: a.fileName || `photo-${Date.now()}.jpg`, mime: a.mimeType || (a.type === 'video' ? 'video/mp4' : 'image/jpeg'), size: a.fileSize } : null
}

async function pickDocument(type = '*/*'): Promise<PickedFile | null> {
  const r = await DocumentPicker.getDocumentAsync({ type, copyToCacheDirectory: true, multiple: false })
  const a = r.assets?.[0]
  return a ? { uri: a.uri, name: a.name, mime: a.mimeType || 'application/octet-stream', size: a.size } : null
}

async function uploadFile(file: PickedFile) {
  const form = new FormData()
  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob()
    form.append('file', blob, file.name)
  } else {
    form.append('file', { uri: file.uri, name: file.name, type: file.mime } as unknown as Blob)
  }
  return api<{ url: string; mimeType: string; filename: string }>('/api/whatsapp/chat-upload', { method: 'POST', form })
}

/** File types and size Meta takes in the header of a template. */
const TPL_FILES = {
  image: { types: ['image/jpeg', 'image/png'], mb: 5 },
  video: { types: ['video/mp4', 'video/3gpp'], mb: 16 },
  document: { types: ['application/pdf'], mb: 16 },
}

function TemplateSheet({ instanceId, onClose, onSend }: { instanceId: string; onClose: () => void; onSend: (template: ReturnType<typeof templateRequest>) => Promise<void> }) {
  const { t } = useI18n()
  const ti = useInboxT()
  const errText = useErrorText()
  const [list, setList] = useState<Template[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pick, setPick] = useState<Template | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [media, setMedia] = useState<{ url: string; filename: string; mime_type: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [fileError, setFileError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    api<{ templates: Template[] }>('/api/whatsapp/templates', { query: { instance_id: instanceId } })
      .then(r => setList((r.templates || []).filter(x => x.status === 'APPROVED')))
      .catch(e => setError(e))
  }, [instanceId])

  const open = (tpl: Template | null) => { setPick(tpl); setValues({}); setMedia(null); setFileError('') }
  const file = pick ? tplFile(pick) : undefined
  const fields: { key: string; label: string; max: number; url?: string }[] = pick ? [
    ...(pick.headerVariableCount ? [{ key: TPL_HEADER, label: ti('ib_tpl_header_var'), max: 60 }] : []),
    ...tplVars(pick).map(k => ({ key: k, label: pick.parameterFormat === 'NAMED' ? k : t('template_value', { n: k }), max: 1024 })),
    ...(pick.urlButtons || []).map(b => ({ key: tplLink(b.index), label: ti('ib_tpl_link', { label: b.text }), max: 2000, url: b.url })),
  ] : []

  const chooseFile = async (kind: keyof typeof TPL_FILES) => {
    setUploading(true)
    setFileError('')
    try {
      const f = kind === 'document' ? await pickDocument('application/pdf') : await pickMedia([kind === 'image' ? 'images' : 'videos'])
      if (!f) return
      const { types, mb } = TPL_FILES[kind]
      if (!types.includes(f.mime)) return setFileError(ti('ib_tpl_file_type'))
      if ((f.size || 0) > mb * 1024 * 1024) return setFileError(ti('ib_tpl_file_size', { n: mb }))
      const up = await uploadFile(f)
      setMedia({ url: up.url, filename: up.filename, mime_type: up.mimeType })
    } catch (e) {
      setFileError(errText(e))
    } finally {
      setUploading(false)
    }
  }

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable accessibilityLabel={t('close')} onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.55)' }} />
        <SafeAreaView edges={['bottom']} style={{ maxHeight: '80%', backgroundColor: C.surface, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 20, gap: 12 }}>
          <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }} />
          <T w="bold" size={18} accessibilityRole="header">{pick ? pick.name : t('choose_template')}</T>
          <ScrollView contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
            {error ? <T color={C.danger}>{errText(error)}</T> : list === null ? <Loader /> : pick ? (
              <>
                <View style={{ padding: 12, borderRadius: 14, backgroundColor: C.bg, gap: 4 }}>
                  {pick.headerText ? <T w="semibold" size={13.5}>{pick.headerText}</T> : null}
                  <T size={13.5}>{pick.body}</T>
                </View>
                {file ? (
                  <>
                    <Btn title={media ? ti('ib_tpl_file_change') : ti(`ib_tpl_file_${file}`)} variant="outline" size="md" icon="attach" loading={uploading} onPress={() => void chooseFile(file)} />
                    {media ? <Ltr size={12.5} color={C.muted} numberOfLines={1}>{media.filename}</Ltr> : null}
                    {fileError ? <T size={12.5} color={C.danger}>{fileError}</T> : null}
                  </>
                ) : null}
                {fields.map(f => (
                  <Field
                    key={f.key}
                    label={f.label}
                    hint={f.url?.replace(/\{\{\s*1\s*\}\}/, m => values[f.key]?.trim() || m)}
                    ltr={!!f.url}
                    autoCapitalize={f.url ? 'none' : undefined}
                    autoCorrect={!f.url}
                    maxLength={f.max}
                    value={values[f.key] || ''}
                    onChangeText={v => setValues(vs => ({ ...vs, [f.key]: v }))}
                  />
                ))}
                <Btn
                  title={t('send')}
                  variant="teal"
                  loading={busy}
                  disabled={fields.some(f => !values[f.key]?.trim()) || (!!file && !media) || uploading}
                  onPress={async () => {
                    setBusy(true)
                    await onSend(templateRequest(pick, values, media))
                    setBusy(false)
                  }}
                />
                <Btn title={t('back')} variant="ghost" size="md" disabled={uploading} onPress={() => open(null)} />
              </>
            ) : list.length === 0 ? (
              <T color={C.muted}>{t('no_templates')}</T>
            ) : (
              list.map(tpl => (
                <Pressable
                  key={`${tpl.name}-${tpl.language}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!tpl.blocked }}
                  disabled={!!tpl.blocked}
                  onPress={() => open(tpl)}
                  style={{ padding: 14, borderRadius: 16, borderWidth: 1, borderColor: C.line, gap: 4, backgroundColor: tpl.blocked ? C.bg : undefined }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                    <Ltr w="semibold" size={14}>{tpl.name}</Ltr>
                    <Ltr size={12} color={C.muted}>{tpl.language}</Ltr>
                  </View>
                  <T size={12.5} color={C.muted} numberOfLines={2}>{tpl.body}</T>
                  {tpl.blocked ? <T size={12} color={C.warning}>{ti(`ib_tpl_no_${tpl.blocked}`)}</T> : null}
                </Pressable>
              ))
            )}
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  )
}
