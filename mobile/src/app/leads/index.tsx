import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { openRow } from '@/lib/layout'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useMorePages } from '@/lib/paged'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import type { ChatSession, LeadForm } from '@/lib/growth/types'
import { Badge, Empty, Loader, Ltr, Screen, Segmented, T, TopBar } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { GateView } from '@/components/CrmKit'
import { Guard, openWeb } from '@/components/GrowthKit'
import { usePhone } from '@/lib/usePhone'

type Tab = 'forms' | 'chats'

export default function Leads() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_leads')} subtitle={gt('gr_leads_sub')} />
      <Guard feature={['allow_lead_forms', 'allow_chat_widget']} perm="lead_capture" area={gt('gr_leads')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const gt = useGT()
  const { hasFeature } = useFeatures()
  const forms = hasFeature('allow_lead_forms'), chats = hasFeature('allow_chat_widget')
  const [tab, setTab] = useState<Tab>(forms ? 'forms' : 'chats')
  const both = forms && chats
  const seg = both ? <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}><Segmented<Tab> value={tab} onChange={setTab} items={[{ key: 'forms', label: gt('gr_ld_tab_forms') }, { key: 'chats', label: gt('gr_ld_tab_chats') }]} /></View> : null
  return tab === 'forms' && forms ? <Forms header={seg} /> : <Chats header={seg} />
}

function Forms({ header }: { header: React.ReactNode }) {
  const { fmtNumber, fmtRelative } = useI18n()
  const gt = useGT()
  const d = useApi<{ forms: LeadForm[]; limit: number; active: number }>('/api/lead-capture/forms')
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_leads')} onRetry={d.reload} />
  return (
    <FlatList
      data={d.data?.forms || []}
      keyExtractor={f => f.id}
      contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}
      ListHeaderComponent={<View>{header}{d.loading && !d.data ? <Loader /> : null}</View>}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" accessibilityLabel={item.name} onPress={() => openRow({ pathname: '/leads/[id]', params: { id: item.id, name: item.name } })}
          style={({ pressed }) => [{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, flexDirection: 'row', alignItems: 'center', gap: 12 }, pressed && { opacity: 0.8 }]}>
          <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: C.pinkBg, alignItems: 'center', justifyContent: 'center' }}><Icon name="doc" size={19} color={C.pink} /></View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <T w="semibold" size={15} numberOfLines={1}>{item.name}</T>
            <T size={12} color={C.muted} numberOfLines={1}>{item.last_submission_at ? gt('gr_ld_last', { when: fmtRelative(item.last_submission_at) }) : gt('gr_ld_no_subs_yet')}</T>
          </View>
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <Ltr w="bold" size={16}>{fmtNumber(item.submissions_count)}</Ltr>
            {!item.is_active ? <Badge label={gt('gr_paused')} /> : null}
          </View>
        </Pressable>
      )}
      ListEmptyComponent={d.loading && !d.data ? undefined : <Empty icon="doc" title={gt('gr_ld_no_forms')} subtitle={gt('gr_ld_no_forms_sub')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/lead-capture') }} />}
    />
  )
}

function Chats({ header }: { header: React.ReactNode }) {
  const { fmtRelative } = useI18n()
  const gt = useGT()
  const { who } = usePhone()
  type Page = { sessions: ChatSession[]; next_before?: string | null }
  const d = useApi<Page>('/api/lead-capture/chats', { query: { limit: 50 } })
  const more = useMorePages<Page>('chats', d.data, last => (last.next_before ? api<Page>('/api/lead-capture/chats', { query: { limit: 50, before: last.next_before } }) : null))
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_ld_tab_chats')} onRetry={d.reload} />
  return (
    <FlatList
      data={more.all.flatMap(p => p.sessions)}
      onEndReachedThreshold={0.4}
      onEndReached={() => void more.loadMore()}
      ListFooterComponent={more.loading ? <ActivityIndicator color={C.teal} style={{ marginTop: 12 }} /> : undefined}
      keyExtractor={s => s.id}
      contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={() => { more.reset(); void d.refresh() }} tintColor={C.teal} />}
      ListHeaderComponent={<View>{header}{d.loading && !d.data ? <Loader /> : null}</View>}
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" accessibilityLabel={who(item.contact?.name || item.name, item.phone, gt('gr_ld_visitor'))} disabled={!item.contact} onPress={() => item.contact && router.push(`/contact/${item.contact.id}`)}
          style={({ pressed }) => [{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 6 }, pressed && { opacity: 0.8 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <T w="semibold" size={14.5} style={{ flex: 1 }} numberOfLines={1}>{who(item.contact?.name || item.name, item.phone, gt('gr_ld_visitor'))}</T>
            <Badge label={item.status === 'handed_off' ? gt('gr_ld_handed_off') : gt('gr_ld_open')} tone={item.status === 'handed_off' ? 'success' : 'brand'} dot />
          </View>
          {item.question ? <T size={13} numberOfLines={3}>{item.question}</T> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <T size={11.5} color={C.muted} style={{ flex: 1 }} numberOfLines={1}>{[fmtRelative(item.created_at), item.page_url?.replace(/^https?:\/\//, '')].filter(Boolean).join(' · ')}</T>
            {item.contact ? <Icon name="chevron" size={14} color="#9BB0B2" /> : null}
          </View>
        </Pressable>
      )}
      ListEmptyComponent={d.loading && !d.data ? undefined : <Empty icon="chat" title={gt('gr_ld_no_chats')} />}
    />
  )
}
