import React, { useEffect } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { router, usePathname } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { C } from '@/lib/theme'
import { useI18n, type Key } from '@/i18n'
import { Icon, type IconName } from './Icon'
import { T } from './ui'
import { useFeatures } from '@/lib/features'
import { shareBadges, useLayout, useShared } from '@/lib/layout'
import { railFor, type RailKey } from '@/lib/panes'
import { LogoTile } from './Brand'

export type TabKey = 'home' | 'inbox' | 'tasks' | 'contacts' | 'analytics' | 'numbers' | 'account'

const TABS: { key: TabKey; icon: IconName; label: Key }[] = [
  { key: 'home', icon: 'home', label: 'tab_home' },
  { key: 'inbox', icon: 'chat', label: 'tab_inbox' },
  { key: 'tasks', icon: 'tasks', label: 'tab_tasks' },
  { key: 'analytics', icon: 'chart', label: 'tab_analytics' },
  { key: 'numbers', icon: 'phone', label: 'tab_numbers' },
  { key: 'account', icon: 'user', label: 'tab_account' },
]

/** Tasks belong to the CRM: a plan without it gets the contacts in their place. */
const CONTACTS: (typeof TABS)[number] = { key: 'contacts', icon: 'users', label: 'contacts_total' }

/** Height to keep free at the bottom of tab screens' scroll content. */
export const TAB_BAR_SPACE = 110

const useTabs = () => {
  const { ready, hasFeature } = useFeatures()
  return ready && !hasFeature('allow_crm_customers') ? TABS.map(x => (x.key === 'tasks' ? CONTACTS : x)) : TABS
}

/** On a tablet the root layout shows <Rail> instead; the screen only passes on its counts. */
export function TabBar(props: { active: TabKey; badges?: Partial<Record<TabKey, number>>; dark?: boolean }) {
  const { rail } = useLayout()
  const counts = JSON.stringify(props.badges || {})
  useEffect(() => { shareBadges(JSON.parse(counts)) }, [counts])
  return rail ? null : <BottomBar {...props} />
}

function BottomBar({ active, badges, dark }: { active: TabKey; badges?: Partial<Record<TabKey, number>>; dark?: boolean }) {
  const { t } = useI18n()
  const insets = useSafeAreaInsets()
  const tabs = useTabs()
  return (
    <View
      accessibilityRole="tablist"
      style={{
        position: 'absolute', left: 14, right: 14, bottom: Math.max(insets.bottom, 12) + 4, height: 70, borderRadius: 26,
        backgroundColor: dark ? 'rgba(9,50,55,0.96)' : 'rgba(4,40,44,0.96)', borderWidth: dark ? 1 : 0, borderColor: 'rgba(234,247,245,0.1)',
        flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6,
        shadowColor: '#04282C', shadowOpacity: 0.35, shadowRadius: 26, shadowOffset: { width: 0, height: 16 }, elevation: 12,
      }}
    >
      {tabs.map(tab => {
        const on = tab.key === active
        const count = badges?.[tab.key] || 0
        return (
          <Pressable
            key={tab.key}
            accessibilityRole="tab"
            accessibilityLabel={t(tab.label)}
            accessibilityState={{ selected: on }}
            onPress={() => { if (!on) router.replace(`/${tab.key}`) }}
            style={{ flex: 1, alignItems: 'center', gap: 3, paddingVertical: 8 }}
          >
            <View>
              <Icon name={tab.icon} size={22} color={on ? C.green : 'rgba(234,247,245,0.6)'} />
              <Count n={count} />
            </View>
            <T w={on ? 'semibold' : 'regular'} size={11} color={on ? C.green : 'rgba(234,247,245,0.6)'} style={{ lineHeight: 15 }} numberOfLines={1}>{t(tab.label)}</T>
          </Pressable>
        )
      })}
    </View>
  )
}

function Count({ n }: { n: number }) {
  if (n <= 0) return null
  return (
    <View style={{ position: 'absolute', top: -6, end: -12, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' }}>
      <T w="bold" size={10.5} color={C.deep} style={{ lineHeight: 14 }}>{n > 99 ? '99+' : String(n)}</T>
    </View>
  )
}

/** Tablets: the same places down the side, on every screen, with the CRM hub added. */
export function Rail() {
  const { t } = useI18n()
  const insets = useSafeAreaInsets()
  const path = usePathname()
  const { badges, pane } = useShared()
  const tabs = useTabs()
  const items: { key: RailKey; icon: IconName; label: Key }[] = [...tabs.slice(0, 3), ...(tabs[2].key === 'tasks' ? [CONTACTS] : []), { key: 'crm', icon: 'trend', label: 'tab_crm' }, ...tabs.slice(3)]
  const active = railFor(path, pane)
  const go = (key: string) => {
    if (path === `/${key}`) return
    if (router.canDismiss()) router.dismissAll()
    router.replace(`/${key}` as never)
  }
  return (
    <View accessibilityRole="tablist" style={{ width: 92, paddingTop: insets.top + 14, paddingBottom: Math.max(insets.bottom, 14), backgroundColor: C.deep, alignItems: 'center' }}>
      <LogoTile size={46} />
      <ScrollView showsVerticalScrollIndicator={false} style={{ flex: 1, alignSelf: 'stretch', marginTop: 16 }} contentContainerStyle={{ gap: 4, paddingHorizontal: 8 }}>
        {items.map(x => {
          const on = x.key === active
          return (
            <Pressable
              key={x.key}
              accessibilityRole="tab"
              accessibilityLabel={t(x.label)}
              accessibilityState={{ selected: on }}
              onPress={() => go(x.key)}
              style={({ pressed }) => [{ minHeight: 62, borderRadius: 18, alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 2, backgroundColor: on ? 'rgba(139,224,122,0.14)' : 'transparent' }, pressed && { opacity: 0.7 }]}
            >
              <View>
                <Icon name={x.icon} size={23} color={on ? C.green : 'rgba(234,247,245,0.66)'} />
                <Count n={badges[x.key] || 0} />
              </View>
              <T w={on ? 'semibold' : 'regular'} size={11.5} color={on ? C.green : 'rgba(234,247,245,0.66)'} style={{ lineHeight: 16 }} numberOfLines={1}>{t(x.label)}</T>
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  )
}
