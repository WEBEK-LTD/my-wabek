// Small shared pieces of the ops screens (track M4).
import React from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { LinearGradient } from 'expo-linear-gradient'
import { useI18n } from '@/i18n'
import { useOpsT } from '@/i18n/ops'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import type { Tone } from '@/lib/ops/logic'
import { Icon, type IconName } from '../Icon'
import { Empty, T } from '../ui'

/**
 * Renders `children` only when the plan has `feature` and the member may open `perm`.
 * Menus already hide these entries; this covers deep links (push, shared links).
 */
export function Guard({ feature, perm, need, area, children }: { feature?: string | string[]; perm?: string; need?: 'view' | 'edit'; area: string; children: React.ReactNode }) {
  const { t } = useI18n()
  const { ready, hasFeature, allowed } = useFeatures()
  if (ready && feature && !hasFeature(feature)) return <Empty icon="lock" title={t('gate_plan_title')} subtitle={t('gate_plan_sub', { area })} action={{ label: t('crm_see_plans'), onPress: () => router.push('/setup/plans') }} />
  if (perm && !allowed(perm, need)) return <Empty icon="shield" title={t('gate_forbidden_title')} subtitle={t('gate_forbidden_sub', { area })} />
  return <>{children}</>
}

export const TONE_COLORS: Record<Tone | 'brand', [string, string]> = {
  success: [C.successBg, C.success], warning: [C.warningBg, C.warning], danger: [C.dangerBg, C.danger], neutral: [C.lineSoft, C.muted], brand: [C.chip, C.chipInk],
}

/** Horizontal progress bar. */
export function Meter({ value, tone = 'brand', height = 8 }: { value: number | null; tone?: Tone | 'brand'; height?: number }) {
  const w = Math.max(0, Math.min(100, value ?? 0))
  const colors: [string, string] = tone === 'danger' ? [C.warning, C.dangerDot] : tone === 'warning' ? [C.warning, C.warning] : [C.teal, C.green]
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: C.lineSoft, overflow: 'hidden' }}>
      <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ width: `${w}%`, height: '100%' }} />
    </View>
  )
}

/** A tappable list row with a leading tinted icon, two lines and a right slot. */
export function Row({ icon, tone = 'brand', title, subtitle, meta, right, onPress, last, ltrTitle }: {
  icon?: IconName; tone?: Tone | 'brand'; title: string; subtitle?: string | null; meta?: string | null; right?: React.ReactNode; onPress?: () => void; last?: boolean; ltrTitle?: boolean
}) {
  const [bg, fg] = TONE_COLORS[tone]
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 11, paddingHorizontal: 14, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.lineSoft }}>
      {icon ? (
        <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={18} color={fg} />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <T w="semibold" size={14.5} numberOfLines={1} style={ltrTitle ? { writingDirection: 'ltr', alignSelf: 'flex-start' } : undefined}>{title}</T>
        {subtitle ? <T size={12.5} color={C.muted} numberOfLines={2}>{subtitle}</T> : null}
        {meta ? <T size={11.5} color={C.faint} numberOfLines={1}>{meta}</T> : null}
      </View>
      {right}
      {onPress ? <Icon name="chevron" size={15} color="#9BB0B2" stroke={2.2} /> : null}
    </View>
  )
  if (!onPress) return body
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress} style={({ pressed }) => pressed && { backgroundColor: C.surface2 }}>{body}</Pressable>
}

/** "Load more" footer for cursor-paged lists. */
export function MoreButton({ onPress, loading }: { onPress: () => void; loading?: boolean }) {
  const o = useOpsT()
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={loading} style={{ alignSelf: 'center', minHeight: 44, paddingHorizontal: 18, justifyContent: 'center' }}>
      <T w="semibold" size={13.5} color={C.chipInk}>{loading ? o('ops_loading_more') : o('ops_load_more')}</T>
    </Pressable>
  )
}
