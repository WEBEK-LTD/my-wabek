// WhatsApp groups and WhatsApp Channels (newsletters) lists, shown inside the inbox
// (GET /api/wa-groups, GET /api/wa-groups/newsletters — same as the web).
import React from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useInboxT } from '@/i18n/inbox'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { Avatar, Empty, Loader, T } from '../ui'
import { GateView } from '../CrmKit'
import { TAB_BAR_SPACE } from '../TabBar'

export interface WaGroup {
  id: string
  instance_id: string
  subject: string | null
  size: number | null
  is_admin: boolean | null
  announce: boolean | null
  unread: number | null
  last_message_at: string | null
  last_message_preview: string | null
  left_at: string | null
}

export interface Newsletter {
  id: string
  instance_id: string
  name: string | null
  description: string | null
  subscribers: number | null
  role: string | null
  last_posted_at: string | null
  posts?: { id: string; text: string | null; media_url: string | null; status: string; error: string | null; created_at: string }[]
}

let groupCache: Record<string, WaGroup> = {}
export const cachedGroup = (id: string) => groupCache[id] || null
let newsletterCache: Record<string, Newsletter> = {}
export const cachedNewsletter = (id: string) => newsletterCache[id] || null
export const rememberNewsletter = (n: Newsletter) => { newsletterCache[n.id] = n }

function Row({ title, sub, when, unread, onPress, last }: { title: string; sub: string; when?: string; unread?: number; onPress: () => void; last?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${title}. ${sub}`} onPress={onPress}
      style={({ pressed }) => [{ flexDirection: 'row', gap: 12, paddingVertical: 12, paddingHorizontal: 18, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.lineSoft }, pressed && { backgroundColor: C.surface2 }]}>
      <Avatar name={title} size={48} square />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <T w="semibold" size={14.5} numberOfLines={1} style={{ flex: 1 }}>{title}</T>
          {when ? <T size={11.5} color={C.muted}>{when}</T> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <T size={13} color={C.muted} numberOfLines={1} style={{ flex: 1 }}>{sub}</T>
          {unread ? (
            <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: C.teal, alignItems: 'center', justifyContent: 'center' }}>
              <T w="bold" size={11} color="#FFFFFF" style={{ lineHeight: 15 }}>{String(unread)}</T>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  )
}

export function GroupsList() {
  const { fmtRelative } = useI18n()
  const ti = useInboxT()
  const r = useApi<{ groups: WaGroup[] }>('/api/wa-groups', { pollMs: 15000 })
  const groups = (r.data?.groups || []).filter(g => !g.left_at)
  if (r.loading && !r.data) return <Loader />
  if (r.error && !r.data) return <GateView error={r.error} area={ti('ib_groups_title')} onRetry={r.reload} />
  groupCache = Object.fromEntries((r.data?.groups || []).map(g => [g.id, g]))
  return (
    <FlatList
      data={groups}
      keyExtractor={g => g.id}
      renderItem={({ item, index }) => (
        <Row title={item.subject || '—'} sub={item.last_message_preview || ti('ib_group_members', { n: item.size || 0 })} when={item.last_message_at ? fmtRelative(item.last_message_at) : undefined}
          unread={item.unread || 0} last={index === groups.length - 1} onPress={() => router.push({ pathname: '/groups/[id]', params: { id: item.id } })} />
      )}
      refreshControl={<RefreshControl refreshing={r.refreshing} onRefresh={r.refresh} tintColor={C.teal} />}
      contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE, flexGrow: 1 }}
      ListEmptyComponent={<Empty icon="users" title={ti('ib_groups_empty')} subtitle={ti('ib_groups_empty_sub')} />}
    />
  )
}

export function NewslettersList() {
  const { fmtRelative, fmtNumber } = useI18n()
  const ti = useInboxT()
  const r = useApi<{ channels: Newsletter[] }>('/api/wa-groups/newsletters', { pollMs: 30000 })
  const list = r.data?.channels || []
  if (r.loading && !r.data) return <Loader />
  if (r.error && !r.data) return <GateView error={r.error} area={ti('ib_wa_channels')} onRetry={r.reload} />
  newsletterCache = Object.fromEntries(list.map(n => [n.id, n]))
  return (
    <FlatList
      data={list}
      keyExtractor={n => n.id}
      renderItem={({ item, index }) => (
        <Row title={item.name || '—'} sub={item.posts?.[0]?.text || ti('ib_followers', { n: fmtNumber(item.subscribers || 0) })} when={item.last_posted_at ? fmtRelative(item.last_posted_at) : undefined}
          last={index === list.length - 1} onPress={() => router.push({ pathname: '/groups/channel/[id]', params: { id: item.id } })} />
      )}
      refreshControl={<RefreshControl refreshing={r.refreshing} onRefresh={r.refresh} tintColor={C.teal} />}
      contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE, flexGrow: 1 }}
      ListEmptyComponent={<Empty icon="globe" title={ti('ib_newsletters_empty')} subtitle={ti('ib_newsletters_empty_sub')} />}
    />
  )
}
