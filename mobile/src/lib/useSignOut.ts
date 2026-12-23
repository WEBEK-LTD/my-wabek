import { useCallback } from 'react'
import { Alert, Platform } from 'react-native'
import { useI18n } from '@/i18n'
import { useFieldT } from '@/i18n/field'
import { useAuth } from './auth'
import { pendingCount } from './field/store'

/** Asks, then signs out (the root layout opens the welcome screen). Says so when field visits were not sent yet. */
export function useSignOut(): () => void {
  const { t, fmtNumber } = useI18n()
  const ft = useFieldT()
  const { signOut } = useAuth()
  return useCallback(() => {
    if (Platform.OS === 'web') return void signOut()
    const n = pendingCount()
    Alert.alert(t('sign_out'), n ? ft('fv_sign_out_pending', { n: fmtNumber(n) }) : t('sign_out_q'),
      [{ text: t('cancel'), style: 'cancel' }, { text: t('sign_out'), style: 'destructive', onPress: () => void signOut() }])
  }, [t, ft, fmtNumber, signOut])
}
