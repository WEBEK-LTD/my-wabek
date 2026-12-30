import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AppState, Platform, View } from 'react-native'
import { Stack } from 'expo-router/stack'
import { router, SplashScreen, usePathname } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import * as Notifications from 'expo-notifications'
import {
  useFonts, ReadexPro_300Light, ReadexPro_400Regular, ReadexPro_500Medium, ReadexPro_600SemiBold, ReadexPro_700Bold,
} from '@expo-google-fonts/readex-pro'
import { I18nProvider, useI18n } from '@/i18n'
import { AuthProvider, useAuth } from '@/lib/auth'
import { FeaturesProvider } from '@/lib/features'
import { ToastProvider } from '@/components/ui'
import { routeForNotification } from '@/lib/push'
import { offerRoute, routeVersion, subscribe, takeRoute } from '@/lib/pendingRoute'
import { biometricInfo, isLockEnabled, isLocked, setLocked, useLocked } from '@/lib/lock'
import { LockCover } from '@/components/LockCover'
import { OptionsHost } from '@/components/OptionsSheet'
import { C } from '@/lib/theme'
import { Rail } from '@/components/TabBar'
import { Frame, SidePane } from '@/components/Tablet'
import { useLayout, usePane } from '@/lib/layout'

SplashScreen.preventAutoHideAsync().catch(() => {})

/** Shown without signing in; the first one chooses where to go itself. */
const OPEN_SCREENS = ['/', '/welcome', '/onboarding', '/login', '/register', '/verify', '/forgot', '/card', '/warranty']

/** Shown without the rail of a tablet. */
const ALONE = [...OPEN_SCREENS, '/kiosk']

/** Dark at the top: the clock is written in white there, in black everywhere else. */
const DARK_TOP = /^\/(|welcome|onboarding|login|register|verify|forgot|home|crm|account|analytics|kiosk|deals\/[^/]+)$/

const TAB_SCREENS = ['home', 'inbox', 'tasks', 'contacts', 'analytics', 'numbers', 'account']

/** A tapped notification: its screen waits in lib/pendingRoute until it may open. */
function onTap(r: Notifications.NotificationResponse) {
  if (r.actionIdentifier === 'reply') return // sent by modules/wabek-link
  offerRoute(r.notification.request.identifier, routeForNotification(r.notification.request.content.data as Record<string, unknown>))
}

function Navigator() {
  const { ready, isRTL } = useI18n()
  const { status, ended } = useAuth()
  const [lockChecked, setLockChecked] = useState(false)

  const locked = useLocked()
  const pathname = usePathname()
  const { rail, split } = useLayout()
  const insets = useSafeAreaInsets()
  const withRail = rail && status === 'signedIn' && !ALONE.includes(pathname)
  const pane = usePane(split && status === 'signedIn')
  const taps = useSyncExternalStore(subscribe, routeVersion, routeVersion)

  // Tapped notification → open the right screen, also when the tap started the app.
  useEffect(() => {
    if (Platform.OS === 'web') return
    const sub = Notifications.addNotificationResponseReceivedListener(onTap)
    try {
      const first = Notifications.getLastNotificationResponse()
      if (first) { onTap(first); Notifications.clearLastNotificationResponse() }
    } catch { /* not available on this device */ }
    return () => sub.remove()
  }, [])
  const open = ready && lockChecked && status === 'signedIn'
  useEffect(() => {
    const to = takeRoute({ signedIn: open, locked, pathname })
    if (to) router.push(to as never)
  }, [open, locked, pathname, taps])

  // Signed out by the server (session ended on another device, expired) or from any screen: back to the start.
  const before = useRef(status)
  useEffect(() => {
    // Ended by the server: the sign-in form, which says so.
    // Straight to an inner screen with a session that ended meanwhile (a link in the browser): the same.
    const inside = before.current === 'signedIn' || (before.current === 'loading' && !OPEN_SCREENS.includes(pathname))
    if (status === 'signedOut' && inside) router.replace(ended ? '/login' : '/welcome')
    before.current = status
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, ended])

  // App lock (Face ID / fingerprint) on start and when coming back after a minute.
  useEffect(() => {
    if (status === 'loading') return
    if (status !== 'signedIn' || Platform.OS === 'web') {
      setLocked(false)
      setLockChecked(true)
      return
    }
    let leftAt = 0
    const check = async () => {
      if (isLocked() || !(await isLockEnabled())) return
      if (!(await biometricInfo()).available) return
      setLocked(true)
    }
    // Just signed in with a password: no second question. Otherwise the app starts locked.
    if (!lockChecked) void check().finally(() => setLockChecked(true))
    const sub = AppState.addEventListener('change', s => {
      if (s === 'background') leftAt = Date.now()
      if (s === 'active') {
        if (leftAt && Date.now() - leftAt > 60_000) void check()
        leftAt = 0
      }
    })
    return () => sub.remove()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  if (!ready || status === 'loading' || !lockChecked) return <View style={{ flex: 1, backgroundColor: C.deepest }} />

  return (
    <View style={{ flex: 1, direction: isRTL ? 'rtl' : 'ltr' }}>
      {/* A tablet has a dark strip under the clock, above the rail and every screen; what is below it starts a safe area of its own. */}
      {withRail ? <View style={{ height: insets.top, backgroundColor: C.deep }} /> : null}
      <SafeAreaProvider style={{ flex: 1 }}>
      <View style={{ flex: 1, flexDirection: 'row' }} importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={locked}>
      {withRail ? <Rail /> : null}
      {pane ? <SidePane pane={pane} /> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
      <Stack
        screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: pane ? 'fade' : 'slide_from_right' }}
        screenLayout={({ route, children }) => <Frame name={route.name}>{children}</Frame>}
      >
        <Stack.Screen name="index" options={{ animation: 'fade' }} />
        {TAB_SCREENS.map(n => <Stack.Screen key={n} name={n} options={{ animation: 'none' }} />)}
      </Stack>
      </View>
      </View>
      </SafeAreaProvider>
      <StatusBar style={withRail || DARK_TOP.test(pathname) ? 'light' : 'dark'} />
      <OptionsHost />
      {locked ? <LockCover /> : null}
    </View>
  )
}

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ ReadexPro_300Light, ReadexPro_400Regular, ReadexPro_500Medium, ReadexPro_600SemiBold, ReadexPro_700Bold })
  useEffect(() => {
    if (fontsLoaded) SplashScreen.hideAsync().catch(() => {})
  }, [fontsLoaded])
  if (!fontsLoaded) return null
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <AuthProvider>
          <FeaturesProvider>
          <ToastProvider>
            <Navigator />
          </ToastProvider>
          </FeaturesProvider>
        </AuthProvider>
      </I18nProvider>
    </SafeAreaProvider>
  )
}
