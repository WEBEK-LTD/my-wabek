import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { usePaged } from '@/lib/paged'
import { C } from '@/lib/theme'
import { PRIORITY_TONE, TICKET_STATUSES, TICKET_TONE, slaState, type Ticket, type TicketFilter, type TicketList } from '@/lib/helpdesk'
import { Badge, Chips, Empty, Loader, Ltr, Screen, Segmented, T, TopBar } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { GateView, SearchBox, useDebounced } from '@/components/CrmKit'
import { usePhone } from '@/lib/usePhone'

type Scope = 'mine' | 'all'

export default function Tickets() {
  const { t } = useI18n()
  const [scope, setScope] = useState<Scope>('all')
  const [filter, setFilter] = useState<TicketFilter>('active')
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const list = usePaged<TicketList, Ticket>('/api/crm/tickets', { status: filter, q, assignee: scope === 'mine' ? 'me' : undefined }, { pick: r => r.tickets, style: 'offset', size: 40, pollMs: 30000 })
  const counts = list.data?.counts || {}
  const active = (counts.open || 0) + (counts.pending || 0) + (counts.on_hold || 0)
  const people = new Map((list.data?.people || []).map(p => [p.id, p.name]))

  return (
    <Screen>
      <TopBar title={t('tk_title')} subtitle={list.data?.breached ? t('tk_breached_n', { n: String(list.data.breached) }) : t('tk_sub')} />
      {list.error && !list.data ? (
        <GateView error={list.error} area={t('hub_tickets')} onRetry={list.reload} />
      ) : (
        <>
          <View style={{ paddingHorizontal: 16, gap: 10 }}>
            <Segmented<Scope> value={scope} onChange={setScope} items={[{ key: 'all', label: t('tasks_everyone') }, { key: 'mine', label: t('tk_assigned_me') }]} />
            <SearchBox value={search} onChange={setSearch} placeholder={t('tk_search')} />
          </View>
          <View style={{ marginTop: 12 }}>
            <Chips<TicketFilter> value={filter} onChange={setFilter}
              items={[{ key: 'active' as TicketFilter, label: t('tk_active'), count: active || undefined }, ...TICKET_STATUSES.map(s => ({ key: s as TicketFilter, label: t(`tk_st_${s}` as Key), count: s === 'resolved' || s === 'closed' ? undefined : counts[s] || undefined }))]} />
          </View>
          {list.loading && !list.data ? <Loader /> : (
            <FlatList
              data={list.items}
              keyExtractor={x => x.id}
              contentContainerStyle={{ padding: 16, paddingTop: 12, gap: 10, paddingBottom: 48, flexGrow: 1 }}
              refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
              onEndReachedThreshold={0.4}
              onEndReached={() => void list.loadMore()}
              ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} /> : undefined}
              renderItem={({ item }) => <TicketRow ticket={item} assignee={item.assignee_id ? people.get(item.assignee_id) || null : null} me={list.data?.me || ''} />}
              ListEmptyComponent={<Empty icon="ticket" title={q ? t('cx_no_results') : filter === 'active' ? t('tk_empty_active') : t('tk_empty')} subtitle={!q && filter === 'active' ? t('tk_empty_active_sub') : undefined} />}
            />
          )}
        </>
      )}
    </Screen>
  )
}

function TicketRow({ ticket: x, assignee, me }: { ticket: Ticket; assignee: string | null; me: string }) {
  const { t, fmtRelative } = useI18n()
  const sla = slaState(x)
  const { who } = usePhone()
  const contact = x.contact ? who(x.contact.name, x.contact.phone, '') : ''
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={x.subject} onPress={() => router.push(`/tickets/${x.id}`)}
      style={({ pressed }) => [{ padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: sla.state === 'breached' ? '#F2C6BF' : C.line, gap: 8 }, pressed && { backgroundColor: C.surface2 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        {x.category ? <View style={{ marginTop: 7, width: 8, height: 8, borderRadius: 4, backgroundColor: x.category.color }} /> : null}
        <T w="semibold" size={15} style={{ flex: 1 }} numberOfLines={2}>{x.subject}</T>
        <T size={11.5} color={C.muted}>{fmtRelative(x.updated_at)}</T>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <Ltr size={12} color={C.muted}>{`#${x.number}`}</Ltr>
        {contact ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '50%' }}>
            <Icon name="user" size={13} color={C.chipInk} />
            <T size={12} color={C.chipInk} numberOfLines={1}>{contact}</T>
          </View>
        ) : null}
        <T size={12} color={C.muted} numberOfLines={1}>· {x.assignee_id === me ? t('you') : assignee || t('unassigned')}</T>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <Badge label={t(`tk_st_${x.status}` as Key)} tone={TICKET_TONE[x.status]} dot />
        {x.priority !== 'normal' ? <Badge label={t(`prio_${x.priority}` as Key)} tone={PRIORITY_TONE[x.priority]} /> : null}
        {sla.state === 'breached' ? <Badge label={t('tk_sla_breached')} tone="danger" /> : sla.state === 'due_soon' ? <Badge label={t('tk_sla_due_soon')} tone="warning" /> : null}
      </View>
    </Pressable>
  )
}
