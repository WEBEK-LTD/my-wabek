// Shared pieces of the sales / automation / insights / journeys screens (track M2).
import React from 'react'
import { Pressable, RefreshControl, ScrollView, View, type StyleProp, type ViewStyle } from 'react-native'
import * as WebBrowser from 'expo-web-browser'
import { API_URL } from '@/lib/api'
import { C } from '@/lib/theme'
import { Card, Loader, Ltr, Screen, T, TopBar } from './ui'
import { GateView } from './CrmKit'
import { Icon, type IconName } from './Icon'

/** Screen + top bar + pull-to-refresh scroll body, with loading and gate states. */
export function AreaScreen({ title, subtitle, right, loading, error, area, onRetry, refreshing, onRefresh, children, footer, pad = true }: {
  title: string; subtitle?: string; right?: React.ReactNode
  loading?: boolean; error?: unknown; area: string; onRetry?: () => void
  refreshing?: boolean; onRefresh?: () => void
  children?: React.ReactNode; footer?: React.ReactNode; pad?: boolean
}) {
  return (
    <Screen>
      <TopBar title={title} subtitle={subtitle} right={right} />
      {loading ? <Loader /> : error ? (
        <ScrollView contentContainerStyle={{ flexGrow: 1 }}
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.teal} /> : undefined}>
          <GateView error={error} area={area} onRetry={onRetry} />
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={pad ? { padding: 16, gap: 14, paddingBottom: 48 } : { paddingBottom: 48 }} keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.teal} /> : undefined}>
          {children}
        </ScrollView>
      )}
      {footer}
    </Screen>
  )
}

/** Two-per-row grid of small tiles (KPIs). */
export function Grid({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }, style]}>{children}</View>
}

/** KPI tile: value, label and an optional change line (green up / red down, flipped when `inverse`). */
export function Kpi({ value, label, change, inverse, tone }: { value: string; label: string; change?: number | null; inverse?: boolean; tone?: string }) {
  const good = change == null ? null : inverse ? change <= 0 : change >= 0
  return (
    <View style={{ flexBasis: '47%', flexGrow: 1, minWidth: 0, paddingVertical: 11, paddingHorizontal: 12, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 2 }}>
      <T size={11.5} color={C.muted} numberOfLines={1}>{label}</T>
      <Ltr w="bold" size={18} color={tone || C.ink} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{value}</Ltr>
      {change != null ? (
        <Ltr w="semibold" size={11.5} color={good ? C.success : C.danger} style={{ alignSelf: 'flex-start' }}>{`${change >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(change * 10) / 10)}%`}</Ltr>
      ) : null}
    </View>
  )
}

/** One horizontal bar with a label and value; `pct` is 0–100 of the track. */
export function BarRow({ label, value, pct, color = C.teal, sub, onPress }: { label: string; value: string; pct: number; color?: string; sub?: string; onPress?: () => void }) {
  const w = Math.max(2, Math.min(100, Number.isFinite(pct) ? pct : 0))
  const body = (
    <View style={{ gap: 5, paddingVertical: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
        <T w="medium" size={13} style={{ flex: 1 }} numberOfLines={1}>{label}</T>
        <Ltr w="semibold" size={13}>{value}</Ltr>
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: C.lineSoft, overflow: 'hidden' }}>
        <View style={{ width: `${w}%`, height: 8, borderRadius: 4, backgroundColor: color }} />
      </View>
      {sub ? <T size={11.5} color={C.muted}>{sub}</T> : null}
    </View>
  )
  if (!onPress) return body
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.6 }}>{body}</Pressable>
}

/** Progress bar with an optional "expected by today" marker. */
export function Progress({ pct, expected, color = C.teal }: { pct: number; expected?: number | null; color?: string }) {
  const w = Math.max(0, Math.min(100, pct || 0))
  return (
    <View style={{ height: 10, borderRadius: 5, backgroundColor: C.lineSoft, overflow: 'visible', justifyContent: 'center' }}>
      <View style={{ width: `${w}%`, height: 10, borderRadius: 5, backgroundColor: color }} />
      {expected != null ? <View style={{ position: 'absolute', start: `${Math.max(0, Math.min(100, expected))}%`, width: 2, height: 16, borderRadius: 1, backgroundColor: C.ink, opacity: 0.55 }} /> : null}
    </View>
  )
}

/** Card holding a list of tappable rows that open sub-screens. */
export function NavCard({ items }: { items: { key: string; icon: IconName; title: string; subtitle?: string; onPress: () => void; tone?: [string, string] }[] }) {
  if (!items.length) return null
  return (
    <Card padded={false}>
      {items.map((it, i) => (
        <Pressable key={it.key} accessibilityRole="button" accessibilityLabel={it.title} onPress={it.onPress}
          style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: i === items.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }, pressed && { backgroundColor: C.surface2 }]}>
          <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: it.tone?.[0] || C.chip, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={it.icon} size={18} color={it.tone?.[1] || C.chipInk} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <T w="semibold" size={14.5} numberOfLines={1}>{it.title}</T>
            {it.subtitle ? <T size={12} color={C.muted} numberOfLines={2}>{it.subtitle}</T> : null}
          </View>
          <Icon name="chevron" size={15} color="#9BB0B2" stroke={2.2} />
        </Pressable>
      ))}
    </Card>
  )
}

/** Small muted note with an icon (e.g. "Create rules on the web"). */
export function Note({ icon = 'globe', text, action }: { icon?: IconName; text: string; action?: { label: string; onPress: () => void } }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, backgroundColor: C.chip }}>
      <Icon name={icon} size={17} color={C.chipInk} />
      <T size={12.5} color={C.chipInk} style={{ flex: 1 }}>{text}</T>
      {action ? (
        <Pressable accessibilityRole="link" accessibilityLabel={action.label} hitSlop={10} onPress={action.onPress}>
          <T w="bold" size={12.5} color={C.chipInk}>{action.label}</T>
        </Pressable>
      ) : null}
    </View>
  )
}

/** Opens a dashboard page of the web app (signed-in session there). */
export const openWeb = (path: string) => { void WebBrowser.openBrowserAsync(`${API_URL}${path}`) }

/** "3 days" / "4 hours" / "20 min" from minutes. */
export function durationText(min: number, st: (k: 'unit_days' | 'unit_hours' | 'unit_min', v: { n: string }) => string, n: (v: number) => string): string {
  if (min >= 1440) return st('unit_days', { n: n(Math.round(min / 144) / 10) })
  if (min >= 60) return st('unit_hours', { n: n(Math.round(min / 6) / 10) })
  return st('unit_min', { n: n(min) })
}
