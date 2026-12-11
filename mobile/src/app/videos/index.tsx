// AI video campaigns: status, how many videos are ready / sent / watched (crm/voice-video).
import React from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { useApi } from '@/lib/useApi'
import { CAMPAIGN_TONE, pct } from '@/lib/ops/logic'
import type { VideoCampaign } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Card, Empty, Loader, Screen, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard, Meter } from '@/components/ops/OpsKit'


export default function Videos() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('videos_title')} subtitle={o('videos_sub')} />
      <Guard feature="allow_ai_videos" perm="voice_video" area={o('videos_title')}><CampaignList /></Guard>
    </Screen>
  )
}

function CampaignList() {
  const o = useOpsT()
  const { fmtNumber, fmtRelative } = useI18n()
  const q = useApi<{ campaigns: VideoCampaign[] }>('/api/ai-videos/campaigns', { pollMs: 30000 })
  if (q.loading && !q.data) return <Loader />
  if (q.error && !q.data) return <GateView error={q.error} area={o('videos_title')} onRetry={q.reload} />
  const list = q.data?.campaigns || []
  return (
    <FlatList data={list} keyExtractor={c => c.id}
      contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}
      ListEmptyComponent={<Empty icon="video" title={o('videos_empty')} subtitle={o('videos_empty_sub')} />}
      renderItem={({ item: c }) => {
        const done = c.counts.sent + c.counts.ready
        const watched = pct(c.counts.viewed, c.counts.sent)
        return (
          <Pressable accessibilityRole="button" accessibilityLabel={c.name} onPress={() => router.push(`/videos/${c.id}`)} style={({ pressed }) => pressed && { opacity: 0.85 }}>
          <Card style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <T w="bold" size={15.5} style={{ flex: 1 }} numberOfLines={1}>{c.name}</T>
                <Badge label={o(`videos_st_${c.status}` as OpsKey)} tone={CAMPAIGN_TONE[c.status]} dot={c.status === 'generating'} />
              </View>
              <T size={12} color={C.muted}>{[c.template?.name, fmtRelative(c.created_at)].filter(Boolean).join(' · ')}</T>
              <Meter value={pct(done, c.counts.total) ?? 0} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                <Fig label={o('videos_total')} value={fmtNumber(c.counts.total)} />
                <Fig label={o('videos_ready')} value={fmtNumber(c.counts.ready)} />
                <Fig label={o('videos_sent')} value={fmtNumber(c.counts.sent)} />
                <Fig label={o('videos_viewed')} value={watched === null ? fmtNumber(c.counts.viewed) : `${fmtNumber(c.counts.viewed)} · ${watched}%`} />
                {c.counts.failed ? <Fig label={o('videos_failed')} value={fmtNumber(c.counts.failed)} danger /> : null}
              </View>
          </Card>
          </Pressable>
        )
      }} />
  )
}

function Fig({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <View style={{ minWidth: 64 }}>
      <T w="bold" size={15} color={danger ? C.danger : C.ink} style={{ writingDirection: 'ltr', alignSelf: 'flex-start' }}>{value}</T>
      <T size={11.5} color={C.muted}>{label}</T>
    </View>
  )
}
