import React, { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Platform, RefreshControl, TextInput, View } from 'react-native'
import { router, useGlobalSearchParams } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useInboxT } from '@/i18n/inbox'
import { useAuth } from '@/lib/auth'
import { useFeatures } from '@/lib/features'
import { useApi, useErrorText } from '@/lib/useApi'
import { usePaged } from '@/lib/paged'
import { useInboxAi, useInsights } from '@/lib/inbox/ai'
import { isChannel, matchesAiFilter, type Channel } from '@/lib/inbox/logic'
import { C, F } from '@/lib/theme'
import type { Conversation } from '@/lib/types'
import { Chips, Empty, ErrorView, IconBtn, Loader, T } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { TabBar, TAB_BAR_SPACE } from '@/components/TabBar'
import { ConversationRow } from '@/components/ConversationRow'
import { channelKey } from '@/components/inbox/Bits'
import { PresencePill } from '@/components/inbox/Presence'
import { GroupsList, NewslettersList } from '@/components/inbox/Groups'
import { ContactRow, type ContactLike } from '@/components/ContactRow'
import { dialDigits } from '@/lib/digits'

type Filter = 'open' | 'mine' | 'pending' | 'resolved' | 'all'
/** Second row: one channel, WhatsApp groups / Channels, or an AI filter. */
type View2 = 'any' | Channel | 'groups' | 'newsletters' | 'unhappy' | 'hot' | 'awaiting'

export default function Inbox() {
  const { t, isRTL } = useI18n()
  const ti = useInboxT()
  const { me } = useAuth()
  const { can, allowed, ready } = useFeatures()
  const errText = useErrorText()
  const ai = useInboxAi()
  const [filter, setFilter] = useState<Filter>('open')
  const p = useGlobalSearchParams<{ view?: string }>()
  const [view, setView] = useState<View2>(p.view === 'awaiting' ? 'awaiting' : 'any')
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    const id = setTimeout(() => setQ(search.trim()), 350)
    return () => clearTimeout(id)
  }, [search])

  // What this plan and this member may see besides WhatsApp chats.
  const omni = ready && can({ feature: 'allow_omnichannel', perm: 'inbox' })
  const groupsOn = ready && can({ feature: 'allow_wa_groups', perm: 'channels' })
  const newslettersOn = ready && can({ feature: 'allow_wa_newsletters', perm: 'channels' })
  const teamChatOn = ready && can({ feature: 'allow_team_chat', perm: 'inbox' })

  // Connected Instagram / Messenger / Telegram / SMS / email accounts → one chip per channel.
  const chInbox = useApi<{ enabled?: boolean; accounts?: { channel: string; status?: string }[] }>(omni ? '/api/channels/inbox' : null)
  const channels = useMemo(() => {
    const set = new Set<Channel>()
    for (const a of chInbox.data?.accounts || []) if (isChannel(a.channel) && a.channel !== 'whatsapp') set.add(a.channel)
    return Array.from(set)
  }, [chInbox.data])

  const channelFilter = view !== 'any' && isChannel(view) ? view : undefined
  const aiFilter = view === 'unhappy' || view === 'hot' || view === 'awaiting' ? view : null
  const showsChats = view !== 'groups' && view !== 'newsletters'

  const query = {
    status: filter === 'mine' ? 'open' : filter,
    assigned_to: filter === 'mine' ? me?.id : undefined,
    search: q || undefined,
    channel: channelFilter,
    ai: aiFilter || undefined,
  }
  const list = usePaged<{ conversations: Conversation[]; total: number; ai?: string[] }, Conversation>(showsChats ? '/api/inbox' : null, query, { pick: r => r.conversations || [], style: 'inbox', size: 30, pollMs: 10000 })
  const open = useApi<{ total: number }>('/api/inbox', { query: { status: 'open' }, pollMs: 30000 })
  const all = list.items
  const insights = useInsights(all.map(c => c.contact_id), ai.sentiment)
  // Unhappy / Hot leads: the server's filter; one that does not know it answers without `ai`,
  // then the rows here are checked and a few more pages fetched until a screen is full.
  const checkHere = !!aiFilter && !!list.data && !list.data.ai?.includes(aiFilter)
  const rows = checkHere ? all.filter(c => matchesAiFilter(insights[c.contact_id], aiFilter, c.last_message?.direction)) : all
  const searching = checkHere && list.hasMore && rows.length < 10 && all.length < 300
  const { loadMore } = list
  useEffect(() => { if (searching && !list.loadingMore) void loadMore() }, [searching, list.loadingMore, loadMore])

  // Nothing here: is a number connected at all, and is the person searched for a saved contact without a chat?
  const empty = showsChats && !!list.data && !searching && rows.length === 0
  const inst = useApi<{ instances: unknown[]; limited?: boolean }>(empty && !q && allowed('numbers', 'edit') ? '/api/whatsapp/instances' : null)
  const noNumber = !!inst.data && !inst.data.limited && inst.data.instances.length === 0
  const saved = useApi<{ contacts: ContactLike[] }>(empty && q && filter === 'open' && view === 'any' && allowed('contacts') ? '/api/contacts' : null, { query: { search: q, limit: 5 } })
  const found = empty && q ? (saved.data?.contacts || []).filter(c => dialDigits(c.phone)) : []

  // Header badges: unread team chat, replies waiting for review.
  const tc = useApi<{ channels: { unread?: number }[] }>(teamChatOn ? '/api/team-chat/channels' : null, { pollMs: 30000 })
  const tcUnread = (tc.data?.channels || []).reduce((n, c) => n + (Number(c.unread) || 0), 0)
  const review = useApi<{ pending_reviews?: number }>(ai.review ? '/api/ai-crm/actions' : null, { query: { status: 'pending_review', limit: 1, count_only: 1 }, pollMs: 30000 })
  const pending = Number(review.data?.pending_reviews) || 0

  const viewItems: { key: View2; label: string }[] = [
    { key: 'any', label: ti('ib_ch_all') },
    { key: 'awaiting', label: ti('ib_f_waiting') },
    ...(channels.length ? [{ key: 'whatsapp' as View2, label: ti('ib_ch_whatsapp') }, ...channels.map(c => ({ key: c as View2, label: ti(channelKey(c)) }))] : []),
    ...(groupsOn ? [{ key: 'groups' as View2, label: ti('ib_groups') }] : []),
    ...(newslettersOn ? [{ key: 'newsletters' as View2, label: ti('ib_wa_channels') }] : []),
    ...(ai.sentiment ? [{ key: 'unhappy' as View2, label: ti('ib_f_unhappy') }, { key: 'hot' as View2, label: ti('ib_f_hot') }] : []),
  ]
  // A chip that went away (plan changed): back to everything.
  useEffect(() => {
    if (view !== 'any' && viewItems.length && !viewItems.some(v => v.key === view)) setView('any')
  }, [view, viewItems])

  return (
    <View style={{ flex: 1, backgroundColor: C.surface }}>
      <SafeAreaView edges={['top']} style={{ paddingHorizontal: 18, paddingTop: 10, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <T w="bold" size={26} style={{ flex: 1 }} accessibilityRole="header" numberOfLines={1}>{t('chats')}</T>
          {ai.review ? <IconBtn name="sparkle" label={`${ti('ib_review_title')}${pending ? ` (${pending})` : ''}`} size={42} badge={pending > 0} onPress={() => router.push('/ai-review')} /> : null}
          {teamChatOn ? <IconBtn name="users" label={ti('ib_team_chat')} size={42} badge={tcUnread > 0} onPress={() => router.push('/team-chat')} /> : null}
          <IconBtn name="plus" label={t('new_message')} tone="teal" size={42} onPress={() => router.push('/new-message')} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1, height: 46, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 }}>
            <Icon name="search" size={18} color={C.muted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder={t('search_chats')}
              placeholderTextColor="#8AA0A2"
              accessibilityLabel={t('search_chats')}
              returnKeyType="search"
              style={[{ flex: 1, height: '100%', fontFamily: F.regular, fontSize: 14, color: C.ink }, Platform.OS === 'web' ? { textAlign: isRTL ? 'right' : 'left' } : null]}
            />
          </View>
          <PresencePill />
        </View>
      </SafeAreaView>
      {showsChats ? (
        <View style={{ marginTop: 12 }}>
          <Chips<Filter>
            value={filter}
            onChange={setFilter}
            items={[
              { key: 'open', label: t('f_open'), count: open.data?.total },
              { key: 'mine', label: t('f_mine') },
              { key: 'pending', label: t('f_pending') },
              { key: 'resolved', label: t('f_resolved') },
              { key: 'all', label: t('f_all') },
            ]}
          />
        </View>
      ) : null}
      {viewItems.length > 1 ? (
        <View style={{ marginTop: 8 }}>
          <Chips<View2> value={view} onChange={setView} items={viewItems} />
        </View>
      ) : null}
      <View style={{ height: 6 }} />
      {view === 'groups' ? <GroupsList /> : view === 'newsletters' ? <NewslettersList /> : list.loading && !list.data ? (
        <Loader />
      ) : list.error && !list.data ? (
        <ErrorView message={errText(list.error)} onRetry={list.reload} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={c => c.id}
          renderItem={({ item, index }) => <ConversationRow c={item} insight={ai.sentiment ? insights[item.contact_id] : null} last={index === rows.length - 1} />}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE, flexGrow: 1 }}
          onEndReachedThreshold={0.4}
          onEndReached={() => void loadMore()}
          ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} style={{ marginVertical: 18 }} /> : undefined}
          ListEmptyComponent={searching ? undefined : saved.loading && !saved.data ? <Loader /> : noNumber && !q
            ? <Empty icon="phone" title={t('no_numbers_title')} subtitle={t('no_numbers_sub')} action={{ label: t('add_number'), onPress: () => router.push('/numbers/add') }} />
            : found.length ? (
              <View>
                <T size={13} color={C.muted} style={{ paddingHorizontal: 18, paddingVertical: 10 }}>{t('contacts_without_chat')}</T>
                {found.map((c, i) => <ContactRow key={c.id} contact={c} action={t('start_chat')} last={i === found.length - 1} onPress={() => router.push({ pathname: '/new-message', params: { phone: dialDigits(c.phone), name: c.name || '' } })} />)}
              </View>
            ) : <Empty title={t('no_chats')} subtitle={aiFilter || q ? undefined : t('no_chats_sub')} />}
        />
      )}
      <TabBar active="inbox" badges={{ inbox: open.data?.total || 0 }} />
    </View>
  )
}
