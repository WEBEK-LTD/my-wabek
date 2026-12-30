import React, { useState } from 'react'
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { openRow } from '@/lib/layout'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { api } from '@/lib/api'
import { rememberConversation } from '@/lib/convCache'
import { dialDigits } from '@/lib/digits'
import { useFeatures } from '@/lib/features'
import { chatHref } from '@/lib/inbox/logic'
import { usePaged } from '@/lib/paged'
import { C } from '@/lib/theme'
import type { Conversation } from '@/lib/types'
import { useErrorText } from '@/lib/useApi'
import { Empty, IconBtn, Loader, T, useToast } from '@/components/ui'
import { ContactRow, type ContactLike } from '@/components/ContactRow'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { TabBar, TAB_BAR_SPACE } from '@/components/TabBar'

/** Saved contacts: the bottom bar's place of Tasks on plans without the CRM (components/TabBar.tsx). */
export default function Contacts() {
  const { t } = useI18n()
  const gt = useGT()
  const toast = useToast()
  const errText = useErrorText()
  const { allowed } = useFeatures()
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const [opening, setOpening] = useState<string | null>(null)
  const list = usePaged<{ contacts: ContactLike[]; total?: number }, ContactLike>('/api/contacts', { search: q || undefined }, { pick: r => r.contacts || [], style: 'page1', size: 50 })

  /** Their chat, or a new message when there is none yet. */
  const open = async (c: ContactLike) => {
    setOpening(c.id)
    try {
      const r = await api<{ conversations: Conversation[] }>('/api/inbox', { query: { status: 'all', contact_id: c.id } })
      const conv = r.conversations?.[0]
      if (conv) { rememberConversation(conv); openRow(chatHref(conv.id, c.id) as never) }
      else if (dialDigits(c.phone)) router.push({ pathname: '/new-message', params: { phone: dialDigits(c.phone), name: c.name || '' } })
      else toast(t('contact_no_number'), 'error')
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setOpening(null)
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.surface }}>
      <SafeAreaView edges={['top']} style={{ paddingHorizontal: 18, paddingTop: 10, paddingBottom: 8, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <T w="bold" size={26} style={{ flex: 1 }} accessibilityRole="header">{t('contacts_total')}</T>
          {allowed('contacts', 'edit') ? <IconBtn name="plus" label={t('qa_add_contact')} tone="teal" size={42} onPress={() => router.push('/add-contact')} /> : null}
        </View>
        <SearchBox value={search} onChange={setSearch} placeholder={gt('gr_search_contacts')} />
      </SafeAreaView>
      {list.loading && !list.data ? <Loader /> : list.error && !list.data ? <GateView error={list.error} area={t('contacts_total')} onRetry={list.reload} /> : (
        <FlatList
          data={list.items}
          keyExtractor={c => c.id}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item, index }) => <ContactRow contact={item} busy={opening === item.id} last={index === list.items.length - 1} onPress={() => void open(item)} />}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE, flexGrow: 1 }}
          onEndReachedThreshold={0.4}
          onEndReached={() => void list.loadMore()}
          ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} style={{ marginVertical: 18 }} /> : undefined}
          ListEmptyComponent={q ? <Empty icon="users" title={t('cx_no_results')} />
            : <Empty icon="users" title={t('contacts_empty')} action={allowed('contacts', 'edit') ? { label: t('qa_add_contact'), onPress: () => router.push('/add-contact') } : undefined} />}
        />
      )}
      <TabBar active="contacts" />
    </View>
  )
}
