// The team: who is in it, what each one may open, and how they answer. GET /api/team, /api/team/performance.
import React, { useState } from 'react'
import { FlatList, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useWT, type WorkKey } from '@/i18n/work'
import { useAuth } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { MEMBER_TONE, memberState, rateTone, timeTone, type Figures, type Member, type TeamAnswer } from '@/lib/work/core'
import { C } from '@/lib/theme'
import { Avatar, Badge, Chips, Empty, Loader, Ltr, Screen, Segmented, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Fab, Notice, Panel, Tiles, ToneBadge } from '@/components/GrowthKit'
import { Icon } from '@/components/Icon'

type Range = '1d' | '7d' | '30d'

export default function Team() {
  const wt = useWT()
  const { me } = useAuth()
  const owner = !!me && !me.sub_account_of
  const [tab, setTab] = useState<'members' | 'perf'>('members')
  return (
    <Screen>
      <TopBar title={wt('wk_tm_title')} subtitle={wt('wk_tm_sub')} />
      <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
        <Segmented items={[{ key: 'members', label: wt('wk_tm_members') }, { key: 'perf', label: wt(owner ? 'wk_tm_perf' : 'wk_tm_mine') }]} value={tab} onChange={setTab} />
      </View>
      {tab === 'members' ? <Members owner={owner} /> : <Performance />}
    </Screen>
  )
}

function Members({ owner }: { owner: boolean }) {
  const { lang, fmtNumber } = useI18n()
  const wt = useWT()
  const d = useApi<TeamAnswer>('/api/team', { query: { catalog: lang } })
  if (d.error && !d.data) return <GateView error={d.error} area={wt('wk_tm_title')} onRetry={d.reload} />
  if (!d.data) return <Loader />
  const { seats, catalog } = d.data
  const full = seats.limit > 0 && seats.used >= seats.limit
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={d.data.members}
        keyExtractor={m => m.id}
        contentContainerStyle={{ paddingBottom: 110, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}
        ItemSeparatorComponent={() => <View style={{ height: 8 }} />}
        ListHeaderComponent={
          <View style={{ gap: 10, paddingBottom: 10 }}>
            {!owner ? <Notice tone="info" icon="users" text={wt('wk_tm_member_note')} />
              : full ? <Notice text={wt('wk_tm_seats_full', { limit: fmtNumber(seats.limit) })} action={{ label: wt('wk_tm_plans'), onPress: () => router.push('/setup/plans') }} />
                : seats.limit > 0 ? <T size={12.5} color={C.muted} style={{ paddingHorizontal: 20 }}>{wt('wk_tm_seats', { used: fmtNumber(seats.used), limit: fmtNumber(seats.limit) })}</T> : null}
          </View>
        }
        renderItem={({ item }) => <MemberCard m={item} role={catalog?.presets.find(p => p.key === item.preset)?.label} onPress={owner ? () => router.push(`/team/${item.id}`) : undefined} />}
        ListEmptyComponent={<Empty icon="users" title={wt('wk_tm_empty')} subtitle={owner ? wt('wk_tm_empty_sub') : undefined} action={owner && !full ? { label: wt('wk_tm_invite'), onPress: () => router.push('/team/invite') } : undefined} />}
      />
      {owner && !full && d.data.members.length ? <Fab label={wt('wk_tm_invite')} onPress={() => router.push('/team/invite')} /> : null}
    </View>
  )
}

function MemberCard({ m, role, onPress }: { m: Member; role?: string; onPress?: () => void }) {
  const wt = useWT()
  const state = memberState(m)
  const name = m.name || m.email || '—'
  return (
    <Pressable disabled={!onPress} accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={[name, role, wt(`wk_tm_s_${state}` as WorkKey)].filter(Boolean).join(', ')} onPress={onPress}
      style={({ pressed }) => [{ marginHorizontal: 16, padding: 13, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: m.status === 'suspended' ? 0.7 : 1 }, pressed && { opacity: 0.7 }]}>
      <Avatar name={name} size={44} />
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <T w="semibold" size={15} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{name}</T>
        <Ltr size={12} color={C.muted} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{m.email || ''}</Ltr>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {role ? <Badge label={role} tone={m.preset === 'admin' ? 'violet' : m.preset === 'viewer' ? 'neutral' : 'brand'} /> : null}
          <ToneBadge label={wt(`wk_tm_s_${state}` as WorkKey)} tone={MEMBER_TONE[state] || 'neutral'} />
        </View>
      </View>
      {onPress ? <Icon name="chevron" size={17} color="#9BB0B2" /> : null}
    </Pressable>
  )
}

type Person = Figures & { id: string; name: string | null; email: string | null }
interface Perf { mode: 'team' | 'self'; stats?: Figures; members?: Person[]; owner?: Person }

function Performance() {
  const { fmtNumber } = useI18n()
  const wt = useWT()
  const [range, setRange] = useState<Range>('7d')
  const d = useApi<Perf>('/api/team/performance', { query: { range } })
  const people = [...(d.data?.owner ? [{ ...d.data.owner, name: wt('wk_tm_you_owner') }] : []), ...(d.data?.members || [])].sort((a, b) => b.messages_sent - a.messages_sent)
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 40, gap: 12 }} refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
      <Chips items={(['1d', '7d', '30d'] as Range[]).map(r => ({ key: r, label: wt(`wk_tm_d${r.slice(0, -1)}` as WorkKey) }))} value={range} onChange={setRange} />
      {d.error && !d.data ? <GateView error={d.error} area={wt('wk_tm_perf')} onRetry={d.reload} /> : !d.data ? <Loader />
        : d.data.mode === 'self' && d.data.stats ? <FiguresOf f={d.data.stats} />
          : people.map(p => (
            <Panel key={p.id} title={p.name || p.email || '—'}>
              {p.messages_sent ? <FiguresOf f={p} inside /> : <T size={13} color={C.muted}>{wt('wk_tm_p_none')}</T>}
            </Panel>
          ))}
      {d.data ? <T size={12} color={C.muted} style={{ paddingHorizontal: 20 }}>{wt('wk_tm_p_note')}</T> : null}
    </ScrollView>
  )
}

function FiguresOf({ f, inside }: { f: Figures; inside?: boolean }) {
  const { fmtNumber, fmtRelative } = useI18n()
  const wt = useWT()
  const tone = (t: string) => (t === 'success' || t === 'warning' || t === 'danger' ? t : 'ink')
  const min = f.avg_response_minutes
  return (
    <View style={{ gap: 8, marginHorizontal: inside ? -16 : 0 }}>
      <Tiles items={[
        { label: wt('wk_tm_p_chats'), value: fmtNumber(f.conversations_handled) },
        { label: wt('wk_tm_p_sent'), value: fmtNumber(f.messages_sent) },
        { label: wt('wk_tm_p_rate'), value: f.response_rate === null ? '—' : `${fmtNumber(f.response_rate)}%`, tone: tone(rateTone(f.response_rate)) },
        { label: wt('wk_tm_p_time'), value: min === null ? '—' : min < 90 ? wt('wk_tm_p_min', { n: fmtNumber(min) }) : wt('wk_tm_p_hours', { n: fmtNumber(Math.round(min / 6) / 10) }), tone: tone(timeTone(min)) },
      ]} />
      {f.last_active ? <T size={12} color={C.muted} style={{ paddingHorizontal: 18 }}>{wt('wk_tm_p_last', { when: fmtRelative(f.last_active) })}</T> : null}
    </View>
  )
}
