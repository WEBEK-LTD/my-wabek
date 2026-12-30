// Option menus: the system's action sheet on iPhone, our own sheet elsewhere:
// an Android dialog holds three buttons at most and drops the rest, and on an iPad the
// system's one wants to know the button it belongs to.
import React, { useEffect, useState } from 'react'
import { ActionSheetIOS, Platform, Pressable, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { C, R, shadow } from '@/lib/theme'
import { Modal } from './AppModal'
import { T } from './ui'

export interface SheetItem { label: string; run: () => void; destructive?: boolean }
interface Menu { title: string; message?: string; items: SheetItem[]; cancel: string }

let show: ((m: Menu) => void) | null = null

export function showOptions(title: string, items: SheetItem[], cancel: string, message?: string) {
  if (Platform.OS === 'ios' && !Platform.isPad) {
    const destructive = items.map((x, i) => (x.destructive ? i : -1)).filter(i => i >= 0)
    ActionSheetIOS.showActionSheetWithOptions(
      { options: [...items.map(i => i.label), cancel], cancelButtonIndex: items.length, destructiveButtonIndex: destructive, title, message },
      i => items[i]?.run(),
    )
  } else show?.({ title, items, cancel, message })
}

/** Mounted once, in the root layout. */
export function OptionsHost() {
  const { isRTL } = useI18n()
  const [menu, setMenu] = useState<Menu | null>(null)
  useEffect(() => {
    show = setMenu
    return () => { show = null }
  }, [])
  const close = () => setMenu(null)
  if (!menu) return null
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
      <Pressable accessibilityRole="button" accessibilityLabel={menu.cancel} onPress={close} style={{ flex: 1 }} />
      <SafeAreaView edges={['bottom']} style={[{ maxHeight: '80%', backgroundColor: C.surface, borderTopLeftRadius: R.xxl, borderTopRightRadius: R.xxl, paddingTop: 10, direction: isRTL ? 'rtl' : 'ltr' }, shadow.card]}>
        <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.lineStrong, marginBottom: 10 }} />
        <View style={{ paddingHorizontal: 20, paddingBottom: 8, gap: 4 }}>
          <T w="bold" size={17} accessibilityRole="header" numberOfLines={2}>{menu.title}</T>
          {menu.message ? <T size={13} color={C.muted}>{menu.message}</T> : null}
        </View>
        <ScrollView style={{ flexGrow: 0, flexShrink: 1 }}>
          {menu.items.map((item, i) => (
            <Pressable key={i} accessibilityRole="menuitem" onPress={() => { close(); item.run() }}
              style={({ pressed }) => [{ minHeight: 52, justifyContent: 'center', paddingHorizontal: 20, paddingVertical: 10, borderTopWidth: 1, borderTopColor: C.lineSoft }, pressed && { backgroundColor: C.surface2 }]}>
              <T w="medium" size={15.5} color={item.destructive ? C.danger : C.ink}>{item.label}</T>
            </Pressable>
          ))}
        </ScrollView>
        <Pressable accessibilityRole="button" onPress={close} style={({ pressed }) => [{ minHeight: 54, alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: C.line }, pressed && { backgroundColor: C.surface2 }]}>
          <T w="semibold" size={15.5} color={C.muted}>{menu.cancel}</T>
        </Pressable>
      </SafeAreaView>
    </Modal>
  )
}
