// Team challenges (roadmap #121): live leaderboards and the rep's rank.
import React, { useEffect, useRef, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useFieldT, type FieldKey } from '@/i18n/field'
import { C } from '@/lib/theme'
import { useApi, useErrorText } from '@/lib/useApi'
import { Avatar, Card, Empty, ErrorView, IconBtn, Loader, T } from '@/components/ui'

interface Challenge { id: string; name: string; metric: string; phase: 'upcoming' | 'live' | 'ended'; ends_at: string; prizes: { rank: number; text: string }[] }
interface Row { key: string; member_id: string | null; name: string; score: number | null; rank: number | null; members: string[] }

function Board({ c, me, round }: { c: Challenge; me: string; round: number }) {
  const t = useFieldT()
  const { fmtNumber, fmtRelative } = useI18n()
  const q = useApi<{ leaderboard: { rows: Row[] } }>(`/api/field/challenges/${c.id}`, { pollMs: 60000 })
  const errText = useErrorText()
  // Pulled down on the page: this board as well.
  const seen = useRef(round)
  const { silentReload } = q
  useEffect(() => { if (seen.current !== round) { seen.current = round; void silentReload() } }, [round, silentReload])
  const rows = q.data?.leaderboard.rows || []
  const mine = rows.find(r => r.member_id === me || r.members.includes(me))
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ gap: 2 }}>
        <T w="bold" size={17}>{c.name}</T>
        <T size={12.5} color={C.muted}>{t(`fc_metric_${c.metric}` as FieldKey)} · {t('fc_ends', { when: fmtRelative(c.ends_at) })}</T>
        {c.prizes[0] ? <T size={12.5} color={C.warning}>{t('fc_prize', { text: c.prizes[0].text })}</T> : null}
      </View>
      {!q.data ? (q.error ? <ErrorView message={errText(q.error)} onRetry={q.reload} /> : <Loader />) : <T w="semibold" size={13} color={C.chipInk}>{mine?.rank ? t('fc_rank', { n: fmtNumber(mine.rank) }) : t('fc_not_ranked')}</T>}
      {rows.slice(0, 10).map(r => (
        <View key={r.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.lineSoft, backgroundColor: r === mine ? C.chip : undefined, borderRadius: r === mine ? 10 : 0, paddingHorizontal: r === mine ? 6 : 0 }}>
          <T w="bold" size={13} color={C.muted} style={{ width: 22, textAlign: 'center' }}>{r.rank ? fmtNumber(r.rank) : '–'}</T>
          <Avatar name={r.name} size={28} />
          <T size={14} style={{ flex: 1 }} numberOfLines={1}>{r === mine && r.member_id ? `${r.name} · ${t('fc_you')}` : r.name}</T>
          <T w="semibold" size={14}>{r.score === null ? '—' : fmtNumber(Math.round(r.score * 100) / 100)}</T>
        </View>
      ))}
    </Card>
  )
}

export default function Challenges() {
  const t = useFieldT()
  const errText = useErrorText()
  const list = useApi<{ challenges: Challenge[]; me: string }>('/api/field/challenges', { pollMs: 120000 })
  const live = (list.data?.challenges || []).filter(c => c.phase === 'live')
  const [round, setRound] = useState(0)
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <SafeAreaView edges={['top']} style={{ paddingHorizontal: 18, paddingTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <IconBtn name="back" label={t('fc_title')} onPress={() => router.back()} />
        <T w="bold" size={26} style={{ flex: 1 }} accessibilityRole="header">{t('fc_title')}</T>
      </SafeAreaView>
      {list.loading && !list.data ? <Loader /> : list.error && !list.data ? (
        list.error.status === 403 ? <Empty icon="lock" title={t('fv_locked')} /> : <ErrorView message={errText(list.error)} onRetry={list.reload} />
      ) : (
        <ScrollView contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: 60 }} refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); setRound(n => n + 1) }} tintColor={C.teal} />}>
          {!live.length ? <Empty icon="star" title={t('fc_empty')} /> : live.map(c => <Pressable key={c.id} accessibilityRole="summary"><Board c={c} me={list.data!.me} round={round} /></Pressable>)}
        </ScrollView>
      )}
    </View>
  )
}
