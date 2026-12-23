// One team chat channel or DM: messages (polled every 5 s with ?after=, like the web),
// @mentions, links to a conversation / deal / contact, delete my own messages.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from 'react-native'
import { Modal } from '@/components/AppModal'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import { useI18n } from '@/i18n'
import { useInboxT, type InboxKey } from '@/i18n/inbox'
import { api } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { insertMention, mentionQuery, splitMentions } from '@/lib/inbox/logic'
import { cachedOverview, channelTitle, refHref, rememberOverview, type TcMessage, type TcOverview, type TcRef } from '@/lib/inbox/teamChat'
import { C, F, shadow } from '@/lib/theme'
import { Avatar, Empty, IconBtn, Loader, Ltr, T, useToast } from '@/components/ui'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { Icon } from '@/components/Icon'

const REF_KEY: Record<TcRef['type'], InboxKey> = { conversation: 'ib_tc_ref_conversation', deal: 'ib_tc_ref_deal', contact: 'ib_tc_ref_contact' }

export default function TeamThread() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t, fmtTime, fmtDate, isRTL } = useI18n()
  const ti = useInboxT()
  const toast = useToast()
  const errText = useErrorText()
  const [ov, setOv] = useState<TcOverview | null>(cachedOverview())
  const [messages, setMessages] = useState<TcMessage[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [text, setText] = useState('')
  const [refs, setRefs] = useState<TcRef[]>([])
  const [linking, setLinking] = useState(false)
  const [sending, setSending] = useState(false)
  const listRef = useRef<FlatList<TcMessage>>(null)
  const lastAt = useRef<string | null>(null)

  const channel = ov?.channels.find(c => c.id === id) || null
  const people = ov?.people || []
  const me = ov?.me
  const title = channel ? channelTitle(channel, people) : ''
  const nameOf = (uid: string) => (uid === me ? ti('ib_tc_you') : people.find(p => p.id === uid)?.name || '—')

  const markRead = useCallback(() => { api(`/api/team-chat/channels/${id}/read`, { method: 'POST' }).catch(() => {}) }, [id])

  // People and channel names (a DM opened from a notification may not be cached yet).
  useEffect(() => {
    if (channel) return
    api<TcOverview>('/api/team-chat/channels').then(o => { rememberOverview(o); setOv(o) }).catch(() => {})
  }, [channel])

  const first = useCallback(async () => {
    try {
      const r = await api<{ messages: TcMessage[]; has_more: boolean }>(`/api/team-chat/channels/${id}/messages`)
      setMessages(r.messages || [])
      setHasMore(r.has_more)
      lastAt.current = r.messages?.length ? r.messages[r.messages.length - 1].created_at : new Date(0).toISOString()
      setError(null)
      markRead()
    } catch (e) {
      setError(e)
    }
  }, [id, markRead])
  useEffect(() => { void first() }, [first])

  // Polling: only what is new since the last message.
  const poll = useCallback(async () => {
    if (!lastAt.current) return
    try {
      const r = await api<{ messages: TcMessage[] }>(`/api/team-chat/channels/${id}/messages`, { query: { after: lastAt.current } })
      const fresh = r.messages || []
      if (!fresh.length) return
      lastAt.current = fresh[fresh.length - 1].created_at
      setMessages(ms => {
        const have = new Set((ms || []).map(m => m.id))
        return [...(ms || []).filter(m => !m.local), ...fresh.filter(m => !have.has(m.id)), ...(ms || []).filter(m => m.local === 'failed')]
      })
      markRead()
    } catch { /* next tick */ }
  }, [id, markRead])
  useFocusEffect(useCallback(() => {
    const iv = setInterval(() => void poll(), 5000)
    return () => clearInterval(iv)
  }, [poll]))

  const older = async () => {
    const firstMsg = messages?.find(m => !m.local)
    if (!firstMsg) return
    try {
      const r = await api<{ messages: TcMessage[]; has_more: boolean }>(`/api/team-chat/channels/${id}/messages`, { query: { before: firstMsg.created_at } })
      setMessages(ms => [...(r.messages || []), ...(ms || [])])
      setHasMore(r.has_more)
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const send = async () => {
    const body = text.trim()
    if (!body) return
    const temp: TcMessage = { id: `local-${Date.now()}`, channel_id: String(id), author_id: me || '', body, refs, mentions: [], edited_at: null, deleted: false, created_at: new Date().toISOString(), local: 'sending' }
    setMessages(ms => [...(ms || []), temp])
    setText('')
    const sentRefs = refs
    setRefs([])
    setSending(true)
    try {
      const r = await api<{ message: TcMessage }>(`/api/team-chat/channels/${id}/messages`, { method: 'POST', body: { body, ...(sentRefs.length ? { refs: sentRefs } : {}) } })
      setMessages(ms => (ms || []).map(m => (m.id === temp.id ? r.message : m)))
      if (!lastAt.current || r.message.created_at > lastAt.current) lastAt.current = r.message.created_at
    } catch (e) {
      setMessages(ms => (ms || []).filter(m => m.id !== temp.id))
      setText(body)
      setRefs(sentRefs)
      toast(errText(e), 'error')
    } finally {
      setSending(false)
    }
  }

  const remove = (m: TcMessage) => {
    const go = async () => {
      try {
        await api(`/api/team-chat/messages/${m.id}`, { method: 'DELETE' })
        setMessages(ms => (ms || []).map(x => (x.id === m.id ? { ...x, deleted: true, body: '', refs: [] } : x)))
      } catch (e) {
        toast(errText(e), 'error')
      }
    }
    if (Platform.OS === 'web') { void go(); return }
    Alert.alert(ti('ib_tc_delete'), ti('ib_tc_delete_q'), [{ text: t('cancel'), style: 'cancel' }, { text: ti('ib_tc_delete'), style: 'destructive', onPress: () => void go() }])
  }

  const mq = mentionQuery(text)
  const suggestions = mq !== null ? people.filter(p => p.id !== me && (p.name || '').toLowerCase().includes(mq.toLowerCase())).slice(0, 5) : []

  const data = messages || []
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.surface, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <IconBtn name="back" label={t('back')} size={40} onPress={() => (router.canGoBack() ? router.back() : router.replace('/team-chat'))} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="semibold" size={16} numberOfLines={1}>{channel?.kind === 'dm' ? title : `# ${title}`}</T>
          {channel?.topic ? <T size={12} color={C.muted} numberOfLines={1}>{channel.topic}</T> : null}
        </View>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {messages === null ? (error ? <GateView error={error} area={ti('ib_team_chat')} onRetry={() => void first()} /> : <Loader />) : (
          <FlatList
            ref={listRef}
            data={data}
            keyExtractor={m => m.id}
            contentContainerStyle={{ padding: 14, gap: 4, flexGrow: 1 }}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            ListEmptyComponent={<Empty icon="users" title={ti('ib_tc_empty')} subtitle={ti('ib_tc_empty_sub')} />}
            ListHeaderComponent={hasMore ? (
              <Pressable accessibilityRole="button" onPress={() => void older()} style={{ alignSelf: 'center', padding: 10 }}>
                <T w="semibold" size={12.5} color={C.chipInk}>{ti('ib_tc_older')}</T>
              </Pressable>
            ) : undefined}
            renderItem={({ item, index }) => {
              const prev = data[index - 1]
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(item.created_at).toDateString()
              const grouped = !newDay && prev && prev.author_id === item.author_id && new Date(item.created_at).getTime() - new Date(prev.created_at).getTime() < 5 * 60000
              const mine = item.author_id === me
              const mentionsMe = !!me && item.mentions.includes(me)
              return (
                <>
                  {newDay ? <T size={11.5} color={C.muted} style={{ alignSelf: 'center', marginVertical: 8 }}>{fmtDate(item.created_at)}</T> : null}
                  <Pressable onLongPress={mine && !item.deleted && !item.local ? () => remove(item) : undefined} accessibilityHint={mine ? ti('ib_tc_delete') : undefined}
                    style={{ flexDirection: 'row', gap: 10, paddingVertical: grouped ? 2 : 8, paddingHorizontal: 6, borderRadius: 12, backgroundColor: mentionsMe ? C.warningBg : 'transparent', opacity: item.local ? 0.6 : 1 }}>
                    <View style={{ width: 36 }}>{grouped ? null : <Avatar name={nameOf(item.author_id)} size={36} />}</View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      {grouped ? null : (
                        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'baseline' }}>
                          <T w="bold" size={13.5} numberOfLines={1} style={{ flexShrink: 1 }}>{nameOf(item.author_id)}</T>
                          <Ltr size={11} color={C.muted}>{fmtTime(item.created_at)}</Ltr>
                        </View>
                      )}
                      {item.deleted ? <T size={13.5} color={C.faint} style={{ fontStyle: 'italic' }}>{ti('ib_tc_deleted')}</T> : (
                        <T size={14.5} selectable>
                          {splitMentions(item.body).map((p, i) => ('id' in p
                            ? <T key={i} w="semibold" size={14.5} color={p.id === me ? C.warning : C.chipInk}>{`@${p.mention}`}</T>
                            : <T key={i} size={14.5}>{p.text}</T>))}
                          {item.edited_at ? <T size={11} color={C.muted}>{` (${ti('ib_tc_edited')})`}</T> : null}
                        </T>
                      )}
                      {!item.deleted && item.refs.length ? (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                          {item.refs.map(r => <RefChip key={`${r.type}:${r.id}`} r={r} onPress={() => router.push(refHref(r) as never)} />)}
                        </View>
                      ) : null}
                    </View>
                  </Pressable>
                </>
              )
            }}
          />
        )}

        {suggestions.length ? (
          <View style={{ marginHorizontal: 12, marginBottom: 6, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>
            {suggestions.map(p => (
              <Pressable key={p.id} accessibilityRole="button" onPress={() => setText(tx => insertMention(tx, p.name || '', p.id))} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, paddingHorizontal: 12 }, pressed && { backgroundColor: C.surface2 }]}>
                <Avatar name={p.name || '—'} size={28} />
                <T w="semibold" size={14} style={{ flex: 1 }} numberOfLines={1}>{p.name || '—'}</T>
                {p.status === 'away' ? <T size={11.5} color={C.warning}>{ti('ib_tc_away')}</T> : null}
              </Pressable>
            ))}
          </View>
        ) : null}

        {refs.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 12, paddingBottom: 6 }}>
            {refs.map(r => <RefChip key={`${r.type}:${r.id}`} r={r} onRemove={() => setRefs(rs => rs.filter(x => x !== r))} />)}
          </View>
        ) : null}

        <SafeAreaView edges={['bottom']} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 4, paddingBottom: 10 }}>
          <View style={{ flex: 1, minHeight: 50, borderRadius: 25, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 6 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={ti('ib_tc_link_title')} onPress={() => setLinking(true)} disabled={refs.length >= 5} style={{ width: 40, height: 48, alignItems: 'center', justifyContent: 'center', opacity: refs.length >= 5 ? 0.4 : 1 }}>
              <Icon name="link" size={19} color={C.muted} />
            </Pressable>
            <TextInput value={text} onChangeText={setText} multiline maxLength={4000}
              placeholder={channel?.kind === 'dm' ? ti('ib_tc_placeholder_dm', { name: title }) : ti('ib_tc_placeholder', { name: title })}
              placeholderTextColor="#8AA0A2" accessibilityLabel={ti('ib_team_chat')}
              style={[{ flex: 1, minHeight: 48, maxHeight: 130, paddingVertical: 13, fontFamily: F.regular, fontSize: 15, color: C.ink }, Platform.OS === 'web' ? ({ textAlign: isRTL ? 'right' : 'left', outlineStyle: 'none' } as object) : null]} />
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={t('send')} onPress={() => void send()} disabled={!text.trim() || sending}
            style={[{ width: 50, height: 50, borderRadius: 25, overflow: 'hidden', opacity: !text.trim() ? 0.5 : 1 }, shadow.glow]}>
            <LinearGradient colors={[C.teal, C.deep2]} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="send" size={20} color="#FFFFFF" />
            </LinearGradient>
          </Pressable>
        </SafeAreaView>
      </KeyboardAvoidingView>
      {linking ? <LinkSheet onClose={() => setLinking(false)} onPick={r => { setRefs(rs => (rs.some(x => x.type === r.type && x.id === r.id) ? rs : [...rs, r].slice(0, 5))); setLinking(false) }} /> : null}
    </SafeAreaView>
  )
}

function RefChip({ r, onPress, onRemove }: { r: TcRef; onPress?: () => void; onRemove?: () => void }) {
  const ti = useInboxT()
  return (
    <Pressable accessibilityRole={onPress ? 'link' : 'text'} onPress={onPress} disabled={!onPress}
      style={{ minHeight: 32, maxWidth: '100%', paddingHorizontal: 10, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: '#BFE6DF', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Icon name={r.type === 'deal' ? 'trend' : r.type === 'contact' ? 'user' : 'chat'} size={13} color={C.chipInk} />
      <T size={11.5} color={C.muted}>{ti(REF_KEY[r.type])}</T>
      <T w="semibold" size={12.5} color={C.chipInk} numberOfLines={1} style={{ flexShrink: 1 }}>{r.label}</T>
      {onRemove ? (
        <Pressable accessibilityRole="button" accessibilityLabel={ti('ib_tc_delete')} hitSlop={10} onPress={onRemove}>
          <Icon name="close" size={13} color={C.muted} />
        </Pressable>
      ) : null}
    </Pressable>
  )
}

/** Search customers' conversations and deals the member may see (GET /api/team-chat/refs). */
function LinkSheet({ onClose, onPick }: { onClose: () => void; onPick: (r: TcRef) => void }) {
  const { t } = useI18n()
  const ti = useInboxT()
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim(), 300)
  const [items, setItems] = useState<{ type: TcRef['type']; id: string; label: string; sub?: string | null }[] | null>(null)
  useEffect(() => {
    if (dq.length < 2) { setItems(null); return }
    let live = true
    api<{ items: { type: TcRef['type']; id: string; label: string; sub?: string | null }[] }>('/api/team-chat/refs', { query: { q: dq } })
      .then(r => { if (live) setItems(r.items || []) })
      .catch(() => { if (live) setItems([]) })
    return () => { live = false }
  }, [dq])
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel={t('close')} onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.55)' }} />
      <SafeAreaView edges={['bottom']} style={{ height: '70%', backgroundColor: C.surface, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 20, gap: 12 }}>
        <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }} />
        <T w="bold" size={18} accessibilityRole="header">{ti('ib_tc_link_title')}</T>
        <SearchBox value={q} onChange={setQ} placeholder={ti('ib_tc_link_search')} />
        <ScrollView keyboardShouldPersistTaps="handled">
          {dq.length < 2 ? <T size={13} color={C.muted}>{ti('ib_tc_link_hint')}</T> : items === null ? <Loader /> : !items.length ? <T size={13} color={C.muted}>{ti('ib_tc_link_none')}</T> : items.map(it => (
            <Pressable key={`${it.type}:${it.id}`} accessibilityRole="button" onPress={() => onPick({ type: it.type, id: it.id, label: it.label.slice(0, 120) })}
              style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, borderBottomWidth: 1, borderBottomColor: C.lineSoft }, pressed && { backgroundColor: C.surface2 }]}>
              <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: it.type === 'deal' ? C.violetBg : C.chip, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={it.type === 'deal' ? 'trend' : 'chat'} size={17} color={it.type === 'deal' ? C.violet : C.chipInk} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="semibold" size={14} numberOfLines={1}>{it.label}</T>
                <T size={12} color={C.muted} numberOfLines={1}>{[ti(REF_KEY[it.type]), it.sub].filter(Boolean).join(' · ')}</T>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  )
}
