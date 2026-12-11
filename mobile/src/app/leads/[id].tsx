import React from 'react'
import { ActivityIndicator, FlatList, RefreshControl, Share, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { submissionsCsv } from '@/lib/growth/core'
import type { LeadSubmission } from '@/lib/growth/types'
import { Btn, Empty, IconBtn, Loader, Screen, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard } from '@/components/GrowthKit'

interface Answer { submissions: LeadSubmission[]; next_before: string | null }

export default function FormSubmissions() {
  const gt = useGT()
  const { name } = useLocalSearchParams<{ name?: string }>()
  return (
    <Screen>
      <Guard feature="allow_lead_forms" perm="lead_capture" area={gt('gr_leads')}><Body title={name || gt('gr_ld_submissions')} /></Guard>
    </Screen>
  )
}

function Body({ title }: { title: string }) {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { fmtDate, fmtTime } = useI18n()
  const gt = useGT()
  const d = useApi<Answer>(id ? `/api/lead-capture/forms/${id}/submissions` : null, { query: { limit: 50 } })
  const [more, setMore] = React.useState<LeadSubmission[]>([])
  const [next, setNext] = React.useState<string | null | undefined>(undefined)
  const [loadingMore, setLoadingMore] = React.useState(false)
  React.useEffect(() => { setMore([]); setNext(undefined) }, [d.data])
  const cursor = next === undefined ? d.data?.next_before : next
  const rows = [...(d.data?.submissions || []), ...more]

  const loadMore = async () => {
    if (!cursor || loadingMore) return
    setLoadingMore(true)
    try {
      const r = await api<Answer>(`/api/lead-capture/forms/${id}/submissions`, { query: { limit: 50, before: cursor } })
      setMore(m => [...m, ...r.submissions]); setNext(r.next_before)
    } catch { /* next scroll retries */ } finally { setLoadingMore(false) }
  }
  const shareCsv = () => void Share.share({ title: `${title}.csv`, message: submissionsCsv(rows) }).catch(() => undefined)

  if (d.error && !d.data) return <><TopBar title={title} /><GateView error={d.error} area={gt('gr_leads')} onRetry={d.reload} /></>
  return (
    <View style={{ flex: 1 }}>
      <TopBar title={title} subtitle={gt('gr_ld_submissions')} right={rows.length ? <IconBtn name="download" label={gt('gr_ld_share_csv')} size={40} onPress={shareCsv} /> : undefined} />
      <FlatList
        data={rows}
        keyExtractor={s => s.id}
        contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => void loadMore()}
        ListHeaderComponent={d.loading && !d.data ? <Loader /> : undefined}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        renderItem={({ item }) => {
          const entries = Object.entries(item.data || {}).filter(([, v]) => v !== null && v !== undefined && String(v) !== '')
          return (
            <View style={{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 8 }}>
              <T size={12} color={C.muted}>{`${fmtDate(item.created_at)} ${fmtTime(item.created_at)}`}</T>
              {entries.slice(0, 8).map(([k, v]) => (
                <View key={k} style={{ flexDirection: 'row', gap: 10 }}>
                  <T size={12.5} color={C.muted} style={{ width: 96 }} numberOfLines={1}>{k}</T>
                  <T size={13.5} style={{ flex: 1 }} selectable>{Array.isArray(v) ? v.join(', ') : String(v)}</T>
                </View>
              ))}
              {item.utm?.utm_source ? <T size={11.5} color={C.muted}>{gt('gr_ld_source', { s: item.utm.utm_source })}</T> : null}
              {item.contact_id || item.deal_id ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {item.contact_id ? <Btn title={gt('gr_open_contact')} icon="user" variant="outline" size="sm" style={{ flex: 1 }} onPress={() => router.push(`/contact/${item.contact_id}`)} /> : null}
                  {item.deal_id ? <Btn title={gt('gr_open_deal')} icon="trend" variant="outline" size="sm" style={{ flex: 1 }} onPress={() => router.push(`/deals/${item.deal_id}`)} /> : null}
                </View>
              ) : null}
            </View>
          )
        }}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={C.teal} style={{ marginTop: 12 }} /> : undefined}
        ListEmptyComponent={d.loading && !d.data ? undefined : <Empty icon="doc" title={gt('gr_ld_no_subs')} />}
      />
    </View>
  )
}
