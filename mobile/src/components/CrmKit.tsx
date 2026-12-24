// Shared pieces of the CRM parity screens (deals, orders, COD, tickets, appointments).
import React, { useCallback, useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, TextInput, View, type KeyboardTypeOptions, type StyleProp, type ViewStyle } from 'react-native'
import { Modal } from '@/components/AppModal'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n, type Key } from '@/i18n'
import { gateOf } from '@/lib/gate'
import { useErrorText } from '@/lib/useApi'
import { C, F, R, shadow } from '@/lib/theme'
import { Icon, type IconName } from './Icon'
import { Btn, Empty, ErrorView, Ltr, T, Toggle } from './ui'
import { latinDigits } from '@/lib/digits'

// ── Locked / forbidden / not ready / error ───────────────────────────────────

/** Full-screen state for a CRM area that cannot load. `area` names it in the plan message. */
export function GateView({ error, area, onRetry, notFound }: { error: unknown; area: string; onRetry?: () => void; notFound?: Key }) {
  const { t } = useI18n()
  const errText = useErrorText()
  const kind = gateOf(error)
  if (kind === 'plan') return <Empty icon="lock" title={t('gate_plan_title')} subtitle={t('gate_plan_sub', { area })} action={{ label: t('crm_see_plans'), onPress: () => router.push('/setup/plans') }} />
  if (kind === 'forbidden') return <Empty icon="shield" title={t('gate_forbidden_title')} subtitle={t('gate_forbidden_sub', { area })} />
  if (kind === 'not_ready') return <Empty icon="clock" title={t('gate_not_ready_title')} subtitle={t('gate_not_ready_sub')} action={onRetry ? { label: t('retry'), onPress: onRetry } : undefined} />
  if (kind === 'not_found') return <Empty icon="search" title={t(notFound || 'gate_not_found')} />
  return <ErrorView message={errText(error)} onRetry={onRetry} />
}

// ── Inputs ───────────────────────────────────────────────────────────────────

export function SearchBox({ value, onChange, placeholder, style }: { value: string; onChange: (v: string) => void; placeholder: string; style?: StyleProp<ViewStyle> }) {
  const { t, isRTL } = useI18n()
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 12, borderRadius: 14, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }, style]}>
      <Icon name="search" size={17} color={C.muted} />
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor="#8AA0A2" returnKeyType="search" autoCorrect={false}
        accessibilityLabel={placeholder}
        style={[{ flex: 1, height: '100%', fontFamily: F.regular, fontSize: 14, color: C.ink, writingDirection: isRTL ? 'rtl' : 'ltr' }, Platform.OS === 'web' ? ({ textAlign: isRTL ? 'right' : 'left', outlineStyle: 'none' } as object) : null]} />
      {value ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('cx_clear')} hitSlop={10} onPress={() => onChange('')}>
          <Icon name="close" size={16} color={C.muted} />
        </Pressable>
      ) : null}
    </View>
  )
}

/** Debounced copy of a value (search boxes). */
export function useDebounced<V>(value: V, ms = 350): V {
  const [v, setV] = useState(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  React.useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setV(value), ms)
    return () => { if (timer.current) clearTimeout(timer.current) }
  }, [value, ms])
  return v
}

// ── Rows, pills, sections ────────────────────────────────────────────────────

/** "Label ……… value" line; tappable when `onPress` is set. */
export function InfoRow({ icon, label, value, onPress, ltr, valueColor, last }: { icon?: IconName; label: string; value: string; onPress?: () => void; ltr?: boolean; valueColor?: string; last?: boolean }) {
  const V = ltr ? Ltr : T
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.lineSoft }}>
      {icon ? <Icon name={icon} size={16} color={C.muted} /> : null}
      <T size={13} color={C.muted} style={{ flexShrink: 0 }}>{label}</T>
      <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-end' }}>
        <V w="medium" size={13.5} color={valueColor || (onPress ? C.brandInk : C.ink)} numberOfLines={2}>{value}</V>
      </View>
      {onPress ? <Icon name="chevron" size={14} color="#9BB0B2" stroke={2.2} /> : null}
    </View>
  )
  if (!onPress) return body
  return <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.6 }}>{body}</Pressable>
}

const PILL: Record<string, [string, string]> = {
  neutral: [C.lineSoft, C.muted], success: [C.successBg, C.success], danger: [C.dangerBg, C.danger], warning: [C.warningBg, C.warning],
  brand: [C.chip, C.chipInk], violet: [C.violetBg, C.violet], blue: [C.blueBg, C.blue], pink: [C.pinkBg, C.pink],
}

/** A tappable status / stage pill (opens a picker). */
export function PillButton({ label, tone = 'brand', icon, onPress, dotColor, disabled }: { label: string; tone?: keyof typeof PILL; icon?: IconName; onPress?: () => void; dotColor?: string; disabled?: boolean }) {
  const [bg, fg] = PILL[tone] || PILL.brand
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled || !onPress} onPress={onPress}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 10, backgroundColor: bg }, pressed && { opacity: 0.7 }]}>
      {dotColor ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dotColor }} /> : icon ? <Icon name={icon} size={14} color={fg} /> : null}
      <T w="semibold" size={12.5} color={fg} numberOfLines={1}>{label}</T>
      {onPress && !disabled ? <Icon name="chevron" size={12} color={fg} /> : null}
    </Pressable>
  )
}

export function CardTitle({ children, right }: { children: string; right?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
      <T w="bold" size={15} style={{ flex: 1 }} accessibilityRole="header">{children}</T>
      {right}
    </View>
  )
}

/** Small stat tile (value + label). */
export function Stat({ value, label, tone = 'ink', style }: { value: string; label: string; tone?: 'ink' | 'success' | 'danger' | 'warning' | 'brand'; style?: StyleProp<ViewStyle> }) {
  const color = tone === 'success' ? C.success : tone === 'danger' ? C.danger : tone === 'warning' ? C.warning : tone === 'brand' ? C.brandInk : C.ink
  return (
    <View style={[{ flex: 1, minWidth: 0, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }, style]}>
      <Ltr w="bold" size={18} color={color} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{value}</Ltr>
      <T size={11.5} color={C.muted} numberOfLines={1}>{label}</T>
    </View>
  )
}

/** One entry of an activity timeline. */
export function TimelineItem({ icon, tone = 'brand', title, when, body, last }: { icon: IconName; tone?: keyof typeof PILL; title: string; when: string; body?: string | null; last?: boolean }) {
  const [bg, fg] = PILL[tone] || PILL.brand
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <View style={{ alignItems: 'center' }}>
        <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={14} color={fg} />
        </View>
        {!last ? <View style={{ flex: 1, width: 2, marginVertical: 3, borderRadius: 1, backgroundColor: C.lineSoft }} /> : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, paddingBottom: last ? 0 : 14, gap: 2 }}>
        <T w="semibold" size={13.5}>{title}</T>
        <T size={11.5} color={C.muted}>{when}</T>
        {body ? (
          <View style={{ alignSelf: 'flex-start', maxWidth: '100%', marginTop: 4, borderRadius: 14, paddingHorizontal: 11, paddingVertical: 7, backgroundColor: C.bg }}>
            <T size={13.5} selectable>{body}</T>
          </View>
        ) : null}
      </View>
    </View>
  )
}

/** Sticky bottom bar for a detail screen's main actions. */
export function ActionBar({ children }: { children: React.ReactNode }) {
  return (
    <SafeAreaView edges={['bottom']} style={[{ flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 12, backgroundColor: C.surface, borderTopWidth: 1, borderTopColor: C.line }]}>
      {children}
    </SafeAreaView>
  )
}

// ── Prompt sheet (text + optional switch), the same on iOS, Android and web ──

export interface PromptOptions {
  title: string
  message?: string
  placeholder?: string
  initial?: string
  multiline?: boolean
  keyboardType?: KeyboardTypeOptions
  /** Text is required to confirm. */
  required?: boolean
  /** Optional switch under the text (e.g. "Tell the customer on WhatsApp"). */
  toggle?: { label: string; initial: boolean }
  confirm: string
  destructive?: boolean
  /** Hide the text box (a confirmation with a switch only). */
  noInput?: boolean
}

export function usePrompt(): [React.ReactNode, (o: PromptOptions) => Promise<{ text: string; toggle: boolean } | null>] {
  const { t, isRTL } = useI18n()
  const [opts, setOpts] = useState<PromptOptions | null>(null)
  const [text, setText] = useState('')
  const [toggle, setToggle] = useState(false)
  const resolver = useRef<((v: { text: string; toggle: boolean } | null) => void) | null>(null)

  const open = useCallback((o: PromptOptions) => new Promise<{ text: string; toggle: boolean } | null>(resolve => {
    resolver.current = resolve
    setText(o.initial || '')
    setToggle(!!o.toggle?.initial)
    setOpts(o)
  }), [])
  const finish = (v: { text: string; toggle: boolean } | null) => {
    resolver.current?.(v)
    resolver.current = null
    setOpts(null)
  }
  const canConfirm = !opts?.required || !!text.trim()

  const node = (
    <Modal visible={!!opts} transparent animationType="fade" onRequestClose={() => finish(null)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('cancel')} onPress={() => finish(null)} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.45)' }} />
        {opts ? (
          <SafeAreaView edges={['bottom']} style={[{ backgroundColor: C.surface, borderTopLeftRadius: R.xxl, borderTopRightRadius: R.xxl, paddingHorizontal: 18, paddingTop: 10, gap: 12, direction: isRTL ? 'rtl' : 'ltr' }, shadow.card]}>
            <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.lineStrong, marginBottom: 4 }} />
            <T w="bold" size={18} accessibilityRole="header">{opts.title}</T>
            {opts.message ? <T size={13.5} color={C.muted}>{opts.message}</T> : null}
            {!opts.noInput ? (
              <TextInput value={text} onChangeText={v => setText(/-pad$|numeric/.test(opts.keyboardType || '') ? latinDigits(v) : v)} placeholder={opts.placeholder} placeholderTextColor="#8AA0A2" autoFocus
                multiline={opts.multiline} keyboardType={opts.keyboardType} accessibilityLabel={opts.placeholder || opts.title} maxLength={opts.multiline ? 4000 : 300}
                style={[{ minHeight: opts.multiline ? 96 : 50, borderRadius: 14, borderWidth: 1.5, borderColor: C.lineStrong, backgroundColor: C.surface2, paddingHorizontal: 14, paddingVertical: 12, fontFamily: F.regular, fontSize: 15, color: C.ink, textAlignVertical: opts.multiline ? 'top' : 'center', writingDirection: isRTL ? 'rtl' : 'ltr' }, Platform.OS === 'web' ? ({ textAlign: isRTL ? 'right' : 'left', outlineStyle: 'none' } as object) : null]} />
            ) : null}
            {opts.toggle ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 }}>
                <Icon name="whatsapp" size={18} color={C.success} />
                <T size={14} style={{ flex: 1 }}>{opts.toggle.label}</T>
                <Toggle value={toggle} onChange={setToggle} label={opts.toggle.label} />
              </View>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10, paddingBottom: 12 }}>
              <Btn title={t('cancel')} variant="outline" size="md" style={{ flex: 1 }} onPress={() => finish(null)} />
              <Btn title={opts.confirm} variant={opts.destructive ? 'danger' : 'teal'} size="md" style={{ flex: 1 }} disabled={!canConfirm} onPress={() => finish({ text: text.trim(), toggle })} />
            </View>
          </SafeAreaView>
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  )
  return [node, open]
}

/** Runs a write, shows the result as a toast, reloads. Returns whether it worked. */
export function useRunner(toast: (m: string, tone?: 'ok' | 'error') => void) {
  const errText = useErrorText()
  const [busy, setBusy] = useState<string | null>(null)
  const run = useCallback(async (key: string, fn: () => Promise<unknown>, ok?: string, after?: () => void) => {
    setBusy(key)
    try {
      await fn()
      if (ok) toast(ok)
      after?.()
      return true
    } catch (e) {
      toast(errText(e), 'error')
      return false
    } finally {
      setBusy(null)
    }
  }, [toast, errText])
  return { busy, run }
}
