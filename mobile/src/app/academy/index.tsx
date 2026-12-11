import React from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { pickLang } from '@/lib/growth/core'
import type { AcademyCert, AcademyCourse } from '@/lib/growth/types'
import { Badge, Btn, Empty, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { GateView, useRunner } from '@/components/CrmKit'
import { Guard, LinkBox, Panel, openWeb } from '@/components/GrowthKit'

interface Answer { courses: AcademyCourse[]; certification: { is_reseller: boolean; required: { id: string; passed: boolean }[]; eligible: boolean }; certificate: AcademyCert | null }

export default function Academy() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_academy')} subtitle={gt('gr_academy_sub')} />
      <Guard feature="allow_academy" area={gt('gr_academy')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { lang, fmtNumber, fmtDate } = useI18n()
  const gt = useGT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const d = useApi<Answer>('/api/platform-growth/academy')
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_academy')} onRetry={d.reload} />
  const cert = d.data?.certificate
  const certState = d.data?.certification
  return (
    <FlatList
      data={d.data?.courses || []}
      keyExtractor={c => c.id}
      contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
      refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}
      ListHeaderComponent={
        <View style={{ gap: 12, paddingBottom: 10 }}>
          {d.loading && !d.data ? <Loader /> : null}
          {cert ? (
            <Panel title={gt('gr_ac_my_cert')} right={<Badge label={gt('gr_ac_verified')} tone="success" dot />}>
              <T size={13.5}>{gt('gr_ac_cert_line', { name: cert.holder_name, date: fmtDate(cert.issued_at) })}</T>
              <Ltr size={12.5} color={C.muted} style={{ alignSelf: 'flex-start' }}>{cert.serial}</Ltr>
              <LinkBox url={cert.verify_url} label={gt('gr_ac_verify_link')} shareText={gt('gr_ac_share_text')} />
              <Btn title={gt('gr_ac_pdf')} icon="download" variant="outline" size="sm" onPress={() => void openWeb('/dashboard/academy')} />
            </Panel>
          ) : certState?.is_reseller ? (
            <Panel title={gt('gr_ac_certification')}>
              <T size={13} color={C.muted}>{gt('gr_ac_cert_progress', { n: fmtNumber(certState.required.filter(r => r.passed).length), total: fmtNumber(certState.required.length) })}</T>
              {certState.eligible ? <Btn title={gt('gr_ac_claim')} icon="trophy" variant="teal" size="md" loading={busy === 'claim'}
                onPress={() => void run('claim', () => api('/api/platform-growth/academy/certificate', { method: 'POST' }), gt('gr_ac_claimed'), d.silentReload)} /> : null}
            </Panel>
          ) : null}
        </View>
      }
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
      renderItem={({ item }) => (
        <Pressable accessibilityRole="button" accessibilityLabel={pickLang(item.title, lang)} onPress={() => router.push(`/academy/${item.slug}`)}
          style={({ pressed }) => [{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 8 }, pressed && { opacity: 0.8 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
            <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: item.passed_at ? C.successBg : C.violetBg, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={item.passed_at ? 'checkCircle' : 'book'} size={19} color={item.passed_at ? C.success : C.violet} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <T w="semibold" size={15} numberOfLines={2}>{pickLang(item.title, lang)}</T>
              <T size={12.5} color={C.muted} numberOfLines={2}>{pickLang(item.summary, lang)}</T>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Badge label={gt(`gr_acl_${item.level}` as GrowthKey)} tone="violet" />
            {item.is_certification ? <Badge label={gt('gr_ac_cert_course')} tone="brand" /> : null}
            <T size={12} color={C.muted}>{gt('gr_ac_meta', { lessons: item.lessons, min: item.duration_min })}</T>
          </View>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: C.lineSoft, overflow: 'hidden' }} accessibilityLabel={gt('gr_ac_progress', { n: item.progress_pct })}>
            <View style={{ width: `${Math.max(0, Math.min(100, item.progress_pct))}%`, height: '100%', backgroundColor: item.passed_at ? C.successDot : C.teal }} />
          </View>
        </Pressable>
      )}
      ListEmptyComponent={d.loading && !d.data ? undefined : <Empty icon="book" title={gt('gr_ac_empty')} />}
    />
  )
}
