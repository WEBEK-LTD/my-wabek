import React from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { EMAIL_TONE, emailRates } from '@/lib/growth/core'
import type { EmailCampaign } from '@/lib/growth/types'
import { Empty, Loader, Ltr, Screen, T, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Guard, Notice, Tiles, ToneBadge, openWeb } from '@/components/GrowthKit'

interface Answer { campaigns: EmailCampaign[]; total?: number; usage: { sent_this_month: number; limit: number }; ready: boolean; suppressed: number }

export default function EmailCampaigns() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_email')} subtitle={gt('gr_email_sub')} />
      <Guard feature="allow_email_marketing" perm="email_marketing" area={gt('gr_email')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { fmtNumber } = useI18n()
  const gt = useGT()
  const d = useApi<Answer>('/api/email-marketing/campaigns')
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_email')} onRetry={d.reload} />
  const u = d.data?.usage
  return (
    <FlatList
      data={d.data?.campaigns || []}
      keyExtractor={c => c.id}
      contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}
      ListHeaderComponent={
        <View style={{ gap: 12, paddingBottom: 10 }}>
          {d.loading && !d.data ? <Loader /> : null}
          {d.data && !d.data.ready ? <Notice text={gt('gr_e_not_ready')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/email-marketing') }} /> : null}
          {u ? <Tiles items={[
            { label: u.limit >= 0 ? gt('gr_e_sent_month_of', { max: fmtNumber(u.limit) }) : gt('gr_e_sent_month'), value: fmtNumber(u.sent_this_month) },
            { label: gt('gr_e_campaigns'), value: fmtNumber(d.data?.total ?? d.data?.campaigns.length ?? 0) },
            { label: gt('gr_e_suppressed'), value: fmtNumber(d.data?.suppressed || 0) },
          ]} /> : null}
          <Notice tone="info" icon="template" text={gt('gr_e_editor_web')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/email-marketing') }} />
        </View>
      }
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
      renderItem={({ item }) => {
        const r = emailRates(item.stats)
        return (
          <Pressable accessibilityRole="button" accessibilityLabel={item.name} onPress={() => router.push(`/email/${item.id}`)}
            style={({ pressed }) => [{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 8 }, pressed && { opacity: 0.8 }]}>
            <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="semibold" size={15} numberOfLines={1}>{item.name}</T>
                <T size={12.5} color={C.muted} numberOfLines={1}>{item.subject || gt('gr_e_no_subject')}</T>
              </View>
              <ToneBadge label={gt(`gr_es_${item.status}` as GrowthKey)} tone={EMAIL_TONE[item.status] || 'neutral'} />
            </View>
            {item.stats.sent ? (
              <View style={{ flexDirection: 'row', gap: 16 }}>
                <Ltr size={12.5} color={C.muted}>{`${gt('gr_e_sent')}: ${fmtNumber(item.stats.sent)}`}</Ltr>
                <Ltr size={12.5} color={C.muted}>{`${gt('gr_e_opens')}: ${r.openPct === null ? '—' : `${fmtNumber(r.openPct)}%`}`}</Ltr>
                <Ltr size={12.5} color={C.muted}>{`${gt('gr_e_clicks')}: ${r.clickPct === null ? '—' : `${fmtNumber(r.clickPct)}%`}`}</Ltr>
              </View>
            ) : null}
          </Pressable>
        )
      }}
      ListEmptyComponent={d.loading && !d.data ? undefined : <Empty icon="mail" title={gt('gr_e_empty')} subtitle={gt('gr_e_empty_sub')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/email-marketing') }} />}
    />
  )
}
