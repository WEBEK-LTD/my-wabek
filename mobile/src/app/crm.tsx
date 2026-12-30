import React, { useMemo, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useLayout } from '@/lib/layout'
import { useApi } from '@/lib/useApi'
import { gateOf } from '@/lib/gate'
import { CRM_HUB_ITEMS, type HubItem, type HubTone } from '@/lib/hub'
import { useFeatures } from '@/lib/features'
import { useAuth } from '@/lib/auth'
import { C, shadow } from '@/lib/theme'
import { DeepBg, IconBtn, T } from '@/components/ui'
import { Icon } from '@/components/Icon'

const TONES: Record<HubTone, [string, string]> = {
  teal: [C.chip, C.chipInk], violet: [C.violetBg, C.violet], warning: [C.warningBg, C.warning],
  success: [C.successBg, C.success], blue: [C.blueBg, C.blue], pink: [C.pinkBg, C.pink],
}

export default function CrmHub() {
  const { t } = useI18n()
  const [tick, setTick] = useState(0)
  const { can } = useFeatures()
  const { me } = useAuth()
  const items = CRM_HUB_ITEMS.filter(i => can({ feature: i.feature, perm: i.perm }) && (!i.ownerOnly || !me?.sub_account_of))
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => setTick(x => x + 1)} tintColor={C.green} />}>
        <DeepBg rounded style={{ paddingBottom: 30 }}>
          <SafeAreaView edges={['top']} style={{ paddingHorizontal: 14, paddingTop: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <IconBtn name="back" label={t('back')} tone="dark" size={40} onPress={() => (router.canGoBack() ? router.back() : router.replace('/home'))} />
            </View>
            <View style={{ paddingHorizontal: 6, paddingTop: 16, gap: 4 }}>
              <T w="bold" size={28} color={C.onDeep} accessibilityRole="header">{t('hub_title')}</T>
              <T size={13.5} color={C.onDeepMuted}>{t('hub_sub')}</T>
            </View>
          </SafeAreaView>
        </DeepBg>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 16, marginTop: 18 }}>
          {items.map(item => <HubCard key={`${item.key}:${tick}`} item={item} />)}
        </View>
      </ScrollView>
    </View>
  )
}

function HubCard({ item }: { item: HubItem }) {
  const { t, fmtNumber } = useI18n()
  const query = useMemo(() => item.count?.query?.(), [item])
  const c = useApi<Record<string, unknown>>(item.count ? item.count.path : null, { query })
  const [bg, fg] = TONES[item.tone]
  const { tablet, split } = useLayout()
  const gate = c.error ? gateOf(c.error) : null
  const n = c.data && item.count ? item.count.pick(c.data) : null

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t(item.title)} onPress={() => router.push(item.route as never)}
      style={({ pressed }) => [{ flexBasis: split ? '23%' : tablet ? '31%' : '47%', maxWidth: split ? '24%' : tablet ? '32.2%' : undefined, flexGrow: 1, minHeight: 150, padding: 14, borderRadius: 22, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 10 }, shadow.card, { shadowOpacity: 0.05 }, pressed && { transform: [{ scale: 0.98 }] }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={item.icon} size={21} color={fg} />
        </View>
        {gate === 'plan' || gate === 'forbidden' ? <Icon name="lock" size={16} color={C.faint} /> : <Icon name="chevron" size={15} color="#9BB0B2" stroke={2.2} />}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T w="bold" size={15} numberOfLines={2}>{t(item.title)}</T>
        <T size={12} color={C.muted} numberOfLines={2}>{t(item.subtitle)}</T>
      </View>
      {item.count ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 20 }}>
          {gate === 'plan' ? <T w="semibold" size={12} color={C.faint}>{t('hub_locked')}</T>
            : gate === 'forbidden' ? <T w="semibold" size={12} color={C.faint}>{t('hub_no_access')}</T>
              : n !== null ? (
                <>
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: n > 0 ? fg : C.lineStrong }} />
                  <T w="semibold" size={12} color={n > 0 ? fg : C.muted}>{t(item.count.label, { n: fmtNumber(n) })}</T>
                </>
              ) : c.loading ? <View style={{ width: 64, height: 10, borderRadius: 5, backgroundColor: C.lineSoft }} /> : null}
        </View>
      ) : null}
    </Pressable>
  )
}
