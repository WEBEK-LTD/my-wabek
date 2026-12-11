// A WhatsApp group thread: who said what (sender names in the bubbles), reply as the number.
// GET/POST /api/wa-groups/:id/messages (plan: allow_wa_groups, team area: channels).
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import { Image } from 'expo-image'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useInboxT, type InboxKey } from '@/i18n/inbox'
import { api, ApiError } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { avatarFor, C, F, shadow } from '@/lib/theme'
import { fmtPhone } from '@/lib/types'
import { Avatar, IconBtn, Loader, Ltr, T, useToast } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Icon, Ticks } from '@/components/Icon'
import { mediaLabel } from '@/components/ConversationRow'
import { cachedGroup, type WaGroup } from '@/components/inbox/Groups'

interface GroupMessage {
  id: string
  direction: 'inbound' | 'outbound'
  sender_phone: string | null
  sender_name: string | null
  type: string | null
  content: string | null
  media_url: string | null
  media_filename: string | null
  status: string | null
  created_at: string
  local?: 'sending' | 'failed'
}

const SEND_ERRORS: Record<string, InboxKey> = {
  not_in_group: 'ib_group_err_not_in_group', admins_only: 'ib_group_err_admins_only',
  not_connected: 'ib_group_err_not_connected', session_missing: 'ib_group_err_not_connected', daily_cap: 'ib_group_err_daily_cap',
}

export default function GroupThread() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t, fmtTime, isRTL } = useI18n()
  const ti = useInboxT()
  const toast = useToast()
  const errText = useErrorText()
  const [group, setGroup] = useState<WaGroup | null>(() => cachedGroup(String(id)))
  const [messages, setMessages] = useState<GroupMessage[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<FlatList<GroupMessage>>(null)
  const pagedOlder = useRef(false)

  const load = useCallback(async () => {
    try {
      const r = await api<{ group: WaGroup; messages: GroupMessage[]; has_more: boolean }>(`/api/wa-groups/${id}/messages`)
      setGroup(r.group)
      setMessages(prev => {
        const older = (prev || []).filter(m => !m.local && !(r.messages || []).some(x => x.id === m.id) && (r.messages?.[0] ? m.created_at < r.messages[0].created_at : false))
        const pending = (prev || []).filter(m => m.local)
        return [...older, ...(r.messages || []), ...pending]
      })
      // Once older pages were loaded, "more" follows those pages, not the polled latest one.
      if (!pagedOlder.current) setHasMore(r.has_more)
      setError(null)
    } catch (e) {
      setError(e)
    }
  }, [id])

  useEffect(() => { void load() }, [load])
  useFocusEffect(useCallback(() => {
    const iv = setInterval(() => void load(), 8000)
    return () => clearInterval(iv)
  }, [load]))

  const loadOlder = async () => {
    const first = messages?.find(m => !m.local)
    if (!first) return
    try {
      const r = await api<{ messages: GroupMessage[]; has_more: boolean }>(`/api/wa-groups/${id}/messages`, { query: { before: first.created_at } })
      setMessages(ms => [...(r.messages || []).filter(m => !(ms || []).some(x => x.id === m.id)), ...(ms || [])])
      pagedOlder.current = true
      setHasMore(r.has_more)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const send = async () => {
    const body = text.trim()
    if (!body) return
    setText('')
    const temp: GroupMessage = { id: `local-${Date.now()}`, direction: 'outbound', sender_phone: null, sender_name: null, type: 'text', content: body, media_url: null, media_filename: null, status: 'pending', created_at: new Date().toISOString(), local: 'sending' }
    setMessages(m => [...(m || []), temp])
    setSending(true)
    try {
      await api(`/api/wa-groups/${id}/messages`, { method: 'POST', body: { text: body } })
      setMessages(m => (m || []).filter(x => x.id !== temp.id))
      await load()
    } catch (e) {
      setMessages(m => (m || []).map(x => (x.id === temp.id ? { ...x, local: 'failed' } : x)))
      const code = e instanceof ApiError ? e.code || '' : ''
      toast(SEND_ERRORS[code] ? ti(SEND_ERRORS[code]) : errText(e), 'error')
      setText(body)
    } finally {
      setSending(false)
    }
  }

  const readOnly = !!group?.left_at || (!!group?.announce && !group?.is_admin)
  const title = group?.subject || '—'
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.lineSoft }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <IconBtn name="back" label={t('back')} size={40} onPress={() => (router.canGoBack() ? router.back() : router.replace('/inbox'))} />
        <Avatar name={title} size={42} square />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="semibold" size={15.5} numberOfLines={1}>{title}</T>
          <T size={12} color={C.muted}>{ti('ib_group_members', { n: group?.size || 0 })}</T>
        </View>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {messages === null ? (error ? <GateView error={error} area={ti('ib_groups_title')} onRetry={() => void load()} /> : <Loader />) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={m => m.id}
            contentContainerStyle={{ padding: 12, gap: 8 }}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            ListHeaderComponent={hasMore ? (
              <Pressable accessibilityRole="button" onPress={() => void loadOlder()} style={{ alignSelf: 'center', padding: 10 }}>
                <T w="semibold" size={12.5} color={C.chipInk}>{t('load_earlier')}</T>
              </Pressable>
            ) : undefined}
            renderItem={({ item, index }) => {
              const prev = messages[index - 1]
              // Sender name on the first bubble of a run from the same person.
              const showName = item.direction === 'inbound' && (!prev || prev.direction !== 'inbound' || prev.sender_phone !== item.sender_phone)
              return <GroupBubble m={item} time={fmtTime(item.created_at)} showName={showName} unknown={ti('ib_unknown_sender')} />
            }}
          />
        )}
        {readOnly ? (
          <View style={{ margin: 12, padding: 12, borderRadius: 14, backgroundColor: C.warningBg, flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Icon name="lock" size={16} color={C.warning} />
            <T size={12.5} color={C.warning} style={{ flex: 1 }}>{ti(group?.left_at ? 'ib_group_left' : 'ib_group_admins_only')}</T>
          </View>
        ) : (
          <SafeAreaView edges={['bottom']} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10 }}>
            <View style={{ flex: 1, minHeight: 50, borderRadius: 25, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, paddingHorizontal: 16 }}>
              <TextInput value={text} onChangeText={setText} placeholder={t('type_message')} placeholderTextColor="#8AA0A2" multiline maxLength={4096} accessibilityLabel={t('type_message')}
                style={[{ minHeight: 48, maxHeight: 130, paddingVertical: 13, fontFamily: F.regular, fontSize: 15, color: C.ink }, Platform.OS === 'web' ? ({ textAlign: isRTL ? 'right' : 'left', outlineStyle: 'none' } as object) : null]} />
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={t('send')} onPress={() => void send()} disabled={!text.trim() || sending}
              style={[{ width: 50, height: 50, borderRadius: 25, overflow: 'hidden', opacity: !text.trim() ? 0.5 : 1 }, shadow.glow]}>
              <LinearGradient colors={[C.teal, C.deep2]} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="send" size={20} color="#FFFFFF" />
              </LinearGradient>
            </Pressable>
          </SafeAreaView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

function GroupBubble({ m, time, showName, unknown }: { m: GroupMessage; time: string; showName: boolean; unknown: string }) {
  const { t } = useI18n()
  const out = m.direction === 'outbound'
  const ml = mediaLabel(m.type)
  const who = m.sender_name || fmtPhone(m.sender_phone) || unknown
  const nameColor = avatarFor(m.sender_phone || who)[1]
  const radius = { borderRadius: 18, ...(out ? { borderBottomEndRadius: 6 } : { borderBottomStartRadius: 6 }) }
  const body = (
    <>
      {showName ? (
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'baseline', marginBottom: 2 }}>
          <T w="bold" size={12.5} color={nameColor} numberOfLines={1} style={{ flexShrink: 1 }}>{who}</T>
          {m.sender_name && m.sender_phone ? <Ltr size={11} color={C.faint} numberOfLines={1}>{fmtPhone(m.sender_phone)}</Ltr> : null}
        </View>
      ) : null}
      {m.type === 'image' && m.media_url ? (
        <Image source={{ uri: m.media_url }} style={{ width: 220, height: 220, borderRadius: 12, marginBottom: m.content ? 6 : 2 }} contentFit="cover" accessibilityLabel={t('media_photo')} />
      ) : ml && m.media_url ? (
        <Pressable accessibilityRole="link" onPress={() => void WebBrowser.openBrowserAsync(m.media_url as string)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: m.content ? 6 : 2 }}>
          <Icon name={m.type === 'document' ? 'doc' : 'attach'} size={18} color={out ? '#FFFFFF' : C.chipInk} />
          <T w="semibold" size={13.5} color={out ? '#FFFFFF' : C.chipInk} numberOfLines={1}>{m.media_filename || t(ml)}</T>
        </Pressable>
      ) : null}
      {m.content ? <T size={14.5} color={out ? '#FFFFFF' : C.ink} selectable>{m.content}</T> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 }}>
        <Ltr size={10.5} color={out ? 'rgba(255,255,255,0.8)' : C.muted}>{time}</Ltr>
        {out ? <Ticks status={m.local === 'sending' ? 'sent' : m.status || 'sent'} color="rgba(255,255,255,0.85)" /> : null}
      </View>
    </>
  )
  return (
    <View style={{ alignSelf: out ? 'flex-end' : 'flex-start', maxWidth: '82%' }}>
      {out ? (
        <LinearGradient colors={m.local === 'failed' ? [C.dangerDot, C.danger] : ['#0E8F96', C.deep2]} style={[{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, opacity: m.local === 'sending' ? 0.7 : 1 }, radius]}>{body}</LinearGradient>
      ) : (
        <View style={[{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, backgroundColor: C.surface }, radius]}>{body}</View>
      )}
    </View>
  )
}
