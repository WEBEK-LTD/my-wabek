// One AI video campaign: counts, pause / resume / cancel / send all, and each video's views and plays.
import React, { useEffect, useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { CAMPAIGN_TONE } from '@/lib/ops/logic'
import type { VideoCampaign, VideoItem } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Empty, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, Stat, usePrompt, useRunner } from '@/components/CrmKit'
import { Guard, MoreButton, Row } from '@/components/ops/OpsKit'

type Action = 'pause' | 'resume' | 'cancel' | 'send_all'
const VIDEO_TONE: Record<VideoItem['status'], 'brand' | 'success' | 'danger' | 'neutral' | 'warning'> = { queued: 'neutral', rendering: 'brand', ready: 'warning', sending: 'brand', sent: 'success', failed: 'danger', cancelled: 'neutral' }

export default function VideoCampaignScreen() {
  const o = useOpsT()
  return (
    <Screen>
      <Guard feature="allow_ai_videos" perm="voice_video" area={o('videos_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtNumber, fmtRelative } = useI18n()
  const { allowed } = useFeatures()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const { id } = useLocalSearchParams<{ id: string }>()
  const c = useApi<{ campaign: VideoCampaign }>(id ? `/api/ai-videos/campaigns/${id}` : null, { pollMs: 20000 })
  const v = useApi<{ videos: VideoItem[]; next_before: string | null }>(id ? '/api/ai-videos/videos' : null, { query: { campaign_id: id }, pollMs: 30000 })
  const [extra, setExtra] = useState<VideoItem[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  useEffect(() => { setExtra([]); setCursor(v.data?.next_before ?? null) }, [v.data])

  const x = c.data?.campaign
  if (c.loading && !x) return <><TopBar title={o('videos_title')} /><Loader /></>
  if (!x) return <><TopBar title={o('videos_title')} /><GateView error={c.error} area={o('videos_title')} onRetry={c.reload} /></>

  const canEdit = allowed('voice_video', 'edit')
  const act = async (a: Action) => {
    if (a === 'cancel' || a === 'send_all') {
      const ok = await ask({ title: o(`videos_a_${a}` as OpsKey), message: o(`videos_a_${a}_q` as OpsKey), confirm: o(`videos_a_${a}` as OpsKey), destructive: a === 'cancel', noInput: true })
      if (!ok) return
    }
    await run(a, () => api(`/api/ai-videos/campaigns/${x.id}`, { method: 'PATCH', body: { action: a } }), o('videos_done'), () => { c.silentReload(); v.silentReload() })
  }
  const actions: Action[] = x.status === 'generating' ? ['pause', 'cancel'] : x.status === 'paused' ? ['resume', 'cancel'] : []
  if (x.counts.ready > 0 && x.status !== 'cancelled') actions.unshift('send_all')

  const loadMore = async () => {
    if (!cursor || more) return
    setMore(true)
    try {
      const r = await api<{ videos: VideoItem[]; next_before: string | null }>('/api/ai-videos/videos', { query: { campaign_id: x.id, before: cursor } })
      setExtra(e => [...e, ...r.videos]); setCursor(r.next_before)
    } catch { /* tap again */ } finally { setMore(false) }
  }
  const videos = [...(v.data?.videos || []), ...extra]

  return (
    <>
      {prompt}
      <TopBar title={x.name} subtitle={x.template?.name || undefined} />
      <FlatList data={videos} keyExtractor={i => i.id}
        refreshControl={<RefreshControl refreshing={c.refreshing || v.refreshing} onRefresh={() => { void c.refresh(); void v.refresh() }} tintColor={C.teal} />}
        contentContainerStyle={{ paddingBottom: 40 }}
        ListHeaderComponent={
          <View style={{ padding: 16, gap: 12 }}>
            <Card style={{ gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Badge label={o(`videos_st_${x.status}` as OpsKey)} tone={CAMPAIGN_TONE[x.status]} dot={x.status === 'generating'} />
                <T size={12} color={C.muted} style={{ flex: 1 }}>{o(x.delivery === 'video' ? 'videos_delivery_video' : 'videos_delivery_link')}</T>
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Stat value={fmtNumber(x.counts.total)} label={o('videos_total')} />
                <Stat value={fmtNumber(x.counts.queued + x.counts.rendering)} label={o('videos_rendering')} />
                <Stat value={fmtNumber(x.counts.ready)} label={o('videos_ready')} tone="warning" />
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Stat value={fmtNumber(x.counts.sent)} label={o('videos_sent')} tone="brand" />
                <Stat value={fmtNumber(x.counts.viewed)} label={o('videos_viewed')} tone="success" />
                <Stat value={fmtNumber(x.counts.failed)} label={o('videos_failed')} tone={x.counts.failed ? 'danger' : 'ink'} />
              </View>
              {x.skipped_quota ? <T size={12.5} color={C.warning}>{o('videos_skipped_quota', { n: fmtNumber(x.skipped_quota) })}</T> : null}
              {canEdit && actions.length ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {actions.map(a => (
                    <Btn key={a} title={o(`videos_a_${a}` as OpsKey)} size="sm" variant={a === 'cancel' ? 'dangerText' : a === 'send_all' ? 'teal' : 'outline'} loading={busy === a} onPress={() => void act(a)} style={{ flexGrow: 1 }} />
                  ))}
                </View>
              ) : null}
            </Card>
            <T w="semibold" size={13} color={C.muted}>{o('videos_list')}</T>
          </View>
        }
        ListEmptyComponent={v.loading ? <Loader /> : v.error ? <GateView error={v.error} area={o('videos_title')} onRetry={v.reload} /> : <Empty icon="video" title={o('videos_none')} />}
        renderItem={({ item: i, index }) => (
          <View style={{ marginHorizontal: 16 }}>
            <Card padded={false} style={{ overflow: 'hidden', borderRadius: 0, borderTopWidth: index === 0 ? 1 : 0, borderTopLeftRadius: index === 0 ? 20 : 0, borderTopRightRadius: index === 0 ? 20 : 0, borderBottomLeftRadius: index === videos.length - 1 ? 20 : 0, borderBottomRightRadius: index === videos.length - 1 ? 20 : 0 }}>
              <Row icon={i.status === 'failed' ? 'alert' : i.plays ? 'play' : 'video'} tone={VIDEO_TONE[i.status] === 'warning' ? 'warning' : VIDEO_TONE[i.status] === 'success' ? 'success' : VIDEO_TONE[i.status] === 'danger' ? 'danger' : 'brand'}
                title={i.customer_name || i.phone || '—'}
                subtitle={o('videos_views_plays', { views: fmtNumber(i.views), plays: fmtNumber(i.plays), clicks: fmtNumber(i.cta_clicks) })}
                meta={i.first_viewed_at ? o('videos_first_view', { when: fmtRelative(i.first_viewed_at) }) : i.sent_at ? o('videos_sent_at', { when: fmtRelative(i.sent_at) }) : null}
                right={<Badge label={o(`videos_v_${i.status}` as OpsKey)} tone={VIDEO_TONE[i.status]} />}
                last={index === videos.length - 1} />
            </Card>
          </View>
        )}
        ListFooterComponent={cursor ? <MoreButton onPress={() => void loadMore()} loading={more} /> : undefined} />
    </>
  )
}
