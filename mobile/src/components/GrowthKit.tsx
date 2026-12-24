// Shared pieces of the growth / marketing / portal / partner screens (track M3).
import React, { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, Share, View } from 'react-native'
import { Modal } from '@/components/AppModal'
import { router } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import * as WebBrowser from 'expo-web-browser'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { api, API_URL } from '@/lib/api'
import { useFeatures } from '@/lib/features'
import { C, R, shadow } from '@/lib/theme'
import { Icon, type IconName } from './Icon'
import { Badge, Btn, Empty, IconBtn, Ltr, T, useToast } from './ui'
import { SearchBox, useDebounced } from './CrmKit'
import type { Tone } from '@/lib/growth/core'
import { usePhone } from '@/lib/usePhone'

/**
 * Hides a screen the plan or the member's role does not include (deep links,
 * pushes). Renders the same plan / no-access states as GateView.
 */
export function Guard({ feature, perm, need, area, children }: { feature?: string | string[]; perm?: string; need?: 'view' | 'edit'; area: string; children: React.ReactNode }) {
  const { t } = useI18n()
  const { ready, hasFeature, allowed } = useFeatures()
  if (ready && feature && !hasFeature(feature)) {
    return <Empty icon="lock" title={t('gate_plan_title')} subtitle={t('gate_plan_sub', { area })} action={{ label: t('crm_see_plans'), onPress: () => router.push('/setup/plans') }} />
  }
  if (perm && !allowed(perm, need)) return <Empty icon="shield" title={t('gate_forbidden_title')} subtitle={t('gate_forbidden_sub', { area })} />
  return <>{children}</>
}

/** May the member change things in this permission group (owners and admins always may)? */
export function useCanEdit(perm: string) {
  const { allowed } = useFeatures()
  return allowed(perm, 'edit')
}

/** Card with a title row. */
export function Panel({ title, right, children, style }: { title?: string; right?: React.ReactNode; children: React.ReactNode; style?: object }) {
  return (
    <View style={[{ marginHorizontal: 16, padding: 14, borderRadius: R.xl, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 10 }, style]}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <T w="bold" size={15} style={{ flex: 1 }} accessibilityRole="header">{title}</T>
          {right}
        </View>
      ) : null}
      {children}
    </View>
  )
}

/** Status badge with the track's tone names. */
export function ToneBadge({ label, tone }: { label: string; tone: Tone }) {
  return <Badge label={label} tone={tone} dot />
}

/** A short notice (warning / info) inside a list header. */
export function Notice({ text, tone = 'warning', icon = 'alert', action }: { text: string; tone?: 'warning' | 'info' | 'danger'; icon?: IconName; action?: { label: string; onPress: () => void } }) {
  const [bg, fg] = tone === 'danger' ? [C.dangerBg, C.danger] : tone === 'info' ? [C.chip, C.chipInk] : [C.warningBg, C.warning]
  return (
    <View style={{ marginHorizontal: 16, flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12, borderRadius: 16, backgroundColor: bg }}>
      <Icon name={icon} size={17} color={fg} />
      <T size={12.5} color={fg} style={{ flex: 1 }}>{text}</T>
      {action ? (
        <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={8} style={{ minHeight: 32, justifyContent: 'center' }}>
          <T w="semibold" size={12.5} color={fg}>{action.label}</T>
        </Pressable>
      ) : null}
    </View>
  )
}

/** A link with copy and share buttons. */
export function LinkBox({ url, shareText, label }: { url: string; shareText?: string; label?: string }) {
  const { t } = useI18n()
  const gt = useGT()
  const toast = useToast()
  return (
    <View style={{ gap: 6 }}>
      {label ? <T w="semibold" size={12.5} color={C.muted}>{label}</T> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingStart: 12, paddingEnd: 6, minHeight: 50, borderRadius: 14, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.line }}>
        <Ltr size={13} color={C.brandInk} numberOfLines={1} selectable style={{ flex: 1 }}>{url.replace(/^https?:\/\//, '')}</Ltr>
        <IconBtn name="copy" label={t('copy')} size={38} onPress={async () => { await Clipboard.setStringAsync(url).catch(() => undefined); toast(t('copied')) }} />
        <IconBtn name="send" label={gt('gr_share')} size={38} onPress={() => void shareLink(url, shareText)} />
      </View>
    </View>
  )
}

export async function shareLink(url: string, text?: string) {
  try {
    await Share.share(Platform.OS === 'ios' ? { url, message: text } : { message: text ? `${text}\n${url}` : url })
  } catch { /* dismissed */ }
}

/** Opens a page of the web app (block editor, OAuth / consent, PDFs) in the in-app browser. */
export function openWeb(pathOrUrl: string) {
  const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${API_URL}${pathOrUrl}`
  return WebBrowser.openBrowserAsync(url).catch(() => undefined)
}

/** Label + value pairs in a wrapping row of small tiles. */
export function Tiles({ items }: { items: { label: string; value: string; tone?: 'ink' | 'success' | 'danger' | 'warning' | 'brand' }[] }) {
  const color = (tone?: string) => (tone === 'success' ? C.success : tone === 'danger' ? C.danger : tone === 'warning' ? C.warning : tone === 'brand' ? C.brandInk : C.ink)
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 }}>
      {items.map(it => (
        <View key={it.label} style={{ flexBasis: '30%', flexGrow: 1, minWidth: 96, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }}>
          <Ltr w="bold" size={17} color={color(it.tone)} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{it.value}</Ltr>
          <T size={11.5} color={C.muted} numberOfLines={2}>{it.label}</T>
        </View>
      ))}
    </View>
  )
}

/** A floating "+" button (bottom end corner). */
export function Fab({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <SafeAreaView edges={['bottom']} pointerEvents="box-none" style={{ position: 'absolute', end: 18, bottom: 10 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 54, paddingHorizontal: 18, borderRadius: 20, backgroundColor: C.deep }, shadow.card, pressed && { transform: [{ scale: 0.97 }] }]}>
        <Icon name="plus" size={20} color={C.green} />
        <T w="bold" size={14.5} color={C.onDeep}>{label}</T>
      </Pressable>
    </SafeAreaView>
  )
}

/** Bottom sheet shell (same look as the prompt sheet). */
export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  const { t, isRTL } = useI18n()
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('cancel')} onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.45)' }} />
        <SafeAreaView edges={['bottom']} style={[{ maxHeight: '88%', backgroundColor: C.surface, borderTopLeftRadius: R.xxl, borderTopRightRadius: R.xxl, paddingHorizontal: 18, paddingTop: 10, gap: 12, direction: isRTL ? 'rtl' : 'ltr' }, shadow.card]}>
          <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.lineStrong, marginBottom: 4 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <T w="bold" size={18} style={{ flex: 1 }} accessibilityRole="header">{title}</T>
            <IconBtn name="close" label={t('cancel')} size={38} onPress={onClose} />
          </View>
          {children}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  )
}

export interface PickedContact { id: string; name: string | null; phone: string; email?: string | null }

/** Contact search sheet (contacts API, needs the member's "contacts" access). */
export function ContactPicker({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (c: PickedContact) => void }) {
  const { t } = useI18n()
  const gt = useGT()
  const { phoneText, who } = usePhone()
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const [rows, setRows] = useState<PickedContact[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!visible) return
    let live = true
    setFailed(false)
    api<{ contacts: PickedContact[] }>('/api/contacts', { query: { search: q, limit: 30 } })
      .then(r => { if (live) setRows(r.contacts || []) })
      .catch(() => { if (live) { setRows([]); setFailed(true) } })
    return () => { live = false }
  }, [q, visible])
  return (
    <Sheet visible={visible} title={gt('gr_pick_contact')} onClose={onClose}>
      <SearchBox value={search} onChange={setSearch} placeholder={gt('gr_search_contacts')} />
      {rows === null ? <ActivityIndicator color={C.teal} style={{ marginVertical: 24 }} /> : (
        <FlatList
          data={rows}
          keyExtractor={c => c.id}
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: 420 }}
          contentContainerStyle={{ paddingBottom: 16 }}
          ListEmptyComponent={<Empty icon="users" title={failed ? gt('gr_contacts_failed') : t('cx_no_results')} />}
          renderItem={({ item }) => (
            <Pressable accessibilityRole="button" accessibilityLabel={who(item.name, item.phone)} onPress={() => { onPick(item); onClose() }}
              style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.lineSoft }, pressed && { opacity: 0.6 }]}>
              <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: C.chip, alignItems: 'center', justifyContent: 'center' }}><Icon name="user" size={17} color={C.chipInk} /></View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="medium" size={14.5} numberOfLines={1}>{who(item.name, item.phone)}</T>
                <Ltr size={12} color={C.muted} style={{ alignSelf: 'flex-start' }}>{phoneText(item.phone)}</Ltr>
              </View>
            </Pressable>
          )}
        />
      )}
    </Sheet>
  )
}

/** Inline option picker (chips that wrap) for forms. */
export function OptionChips<K extends string>({ items, value, onChange, multi }: { items: { key: K; label: string }[]; value: K | K[] | null; onChange: (k: K) => void; multi?: boolean }) {
  const on = (k: K) => (Array.isArray(value) ? value.includes(k) : value === k)
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole={multi ? undefined : 'radiogroup'}>
      {items.map(it => (
        <Pressable key={it.key} accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={multi ? { checked: on(it.key) } : { selected: on(it.key) }} onPress={() => onChange(it.key)}
          style={{ minHeight: 40, paddingHorizontal: 13, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: on(it.key) ? C.deep : C.surface, borderWidth: on(it.key) ? 0 : 1, borderColor: C.line }}>
          {multi && on(it.key) ? <Icon name="check" size={14} color={C.green} /> : null}
          <T w={on(it.key) ? 'semibold' : 'medium'} size={13} color={on(it.key) ? C.onDeep : C.ink}>{it.label}</T>
        </Pressable>
      ))}
    </View>
  )
}

/** Primary action with a busy state, full width. */
export function MainAction(props: React.ComponentProps<typeof Btn>) {
  return <Btn variant="teal" size="md" {...props} />
}
