import React from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { LogoTile } from './Brand'
import { DeepBg, IconBtn, T } from './ui'
import { Floating } from './Floating'
import { useLayout } from '@/lib/layout'
import { C, shadow } from '@/lib/theme'

/** Deep header with the logo + a white card that overlaps it (sign in, sign up, codes). */
export function AuthShell({ title, subtitle, children, footer, back = true }: { title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode; back?: boolean }) {
  const { t } = useI18n()
  const { split } = useLayout()
  const head = (
    <>
      <View style={{ height: 52, paddingHorizontal: 16, justifyContent: 'center' }}>
        {back && router.canGoBack() ? <IconBtn name="back" label={t('back')} tone="dark" size={40} onPress={() => router.back()} /> : null}
      </View>
      <View style={[{ alignItems: 'center', paddingBottom: 6 }, split && { flex: 1, justifyContent: 'center', paddingBottom: 52 }]}>
        <Floating distance={6} duration={2000}>
          <LogoTile size={split ? 132 : 96} />
        </Floating>
        <T w="bold" size={split ? 32 : 26} color={C.onDeep} style={{ marginTop: 18, textAlign: 'center' }} accessibilityRole="header">{title}</T>
        {subtitle ? <T size={14} color={C.onDeepMuted} style={{ marginTop: 4, textAlign: 'center', paddingHorizontal: 24 }}>{subtitle}</T> : null}
      </View>
    </>
  )
  const card = [{ padding: 20, borderRadius: 28, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 14 }, shadow.card]
  // A tablet in landscape: the brand on one side, the form on the other.
  if (split) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: C.surface2 }}>
        <DeepBg style={{ flex: 1 }}><SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }}>{head}</SafeAreaView></DeepBg>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 32, gap: 24 }} keyboardShouldPersistTaps="handled">
            <View style={[card, { width: '100%', maxWidth: 480 }]}>{children}</View>
            {footer}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    )
  }
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.surface2 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <DeepBg rounded style={{ paddingBottom: 60 }}>
          <SafeAreaView edges={['top']}>
            {head}
          </SafeAreaView>
        </DeepBg>
        <View style={{ marginTop: -36, paddingHorizontal: 18, width: '100%', maxWidth: 556, alignSelf: 'center' }}>
          <View style={card}>
            {children}
          </View>
        </View>
        <SafeAreaView edges={['bottom']} style={{ marginTop: 'auto', paddingVertical: 24, alignItems: 'center' }}>{footer}</SafeAreaView>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
