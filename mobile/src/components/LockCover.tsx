// App lock: a cover over the whole app, whatever screen is open below it. Only
// Face ID / fingerprint or signing out removes it; it is no screen of its own,
// so neither Back nor a tapped notification can leave it.
import React, { useCallback, useEffect, useState } from 'react'
import { ActionSheetIOS, BackHandler, Keyboard, Platform, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { authenticate, biometricInfo, setLocked } from '@/lib/lock'
import { useSignOut } from '@/lib/useSignOut'
import { LogoTile } from '@/components/Brand'
import { Btn, T } from '@/components/ui'
import { DeepBackdrop } from '@/components/Onboard'
import { C } from '@/lib/theme'

export function LockCover() {
  const { t } = useI18n()
  const signOut = useSignOut()
  const [kind, setKind] = useState<'face' | 'finger'>('face')

  const unlock = useCallback(async () => {
    if (await authenticate(t('unlock_prompt'), t('cancel'))) setLocked(false)
  }, [t])

  useEffect(() => {
    Keyboard.dismiss()
    if (Platform.OS === 'ios') ActionSheetIOS.dismissActionSheet()
    void biometricInfo().then(b => setKind(b.kind))
    void unlock()
    // Back leaves the app, as on any first screen. This handler is the newest one, so no screen below sees the press.
    const back = BackHandler.addEventListener('hardwareBackPress', () => { BackHandler.exitApp(); return true })
    return () => back.remove()
    // Once per lock.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const method = kind === 'face' ? t('biometric_face') : t('biometric_finger')
  return (
    <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: C.deepest, zIndex: 1000, elevation: 1000 }]}>
      <DeepBackdrop />
      <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 }}>
        <LogoTile size={110} />
        <T w="bold" size={24} color={C.onDeep} style={{ marginTop: 12 }} accessibilityRole="header">{t('locked_title')}</T>
        <T size={14} color={C.onDeepMuted}>{t('locked_sub')}</T>
        <View style={{ alignSelf: 'stretch', gap: 12, marginTop: 24 }}>
          <Btn title={t('sign_in_biometric', { method })} icon="face" onPress={unlock} />
          <Btn title={t('sign_out_instead')} variant="glass" size="md" onPress={signOut} />
        </View>
      </SafeAreaView>
    </View>
  )
}
