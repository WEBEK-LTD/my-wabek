import React, { useState } from 'react'
import { Pressable, ScrollView, View } from 'react-native'
import { useI18n, type Key } from '@/i18n'
import { useAuth } from '@/lib/auth'
import { api, ApiError } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { Btn, Card, Field, Screen, T, TopBar, useToast } from '@/components/ui'
import { useOpsT } from '@/i18n/ops'
import { Icon } from '@/components/Icon'

type Mode = 'disabled' | 'new_device' | 'always'
const MODES: { key: Mode; label: Key }[] = [
  { key: 'disabled', label: 'two_step_off' },
  { key: 'new_device', label: 'two_step_new' },
  { key: 'always', label: 'two_step_always' },
]

export default function TwoStep() {
  const { t } = useI18n()
  const { me, refreshMe } = useAuth()
  const toast = useToast()
  const errText = useErrorText()
  const [mode, setMode] = useState<Mode>((me?.otp_mode as Mode) || 'disabled')
  const [busy, setBusy] = useState<Mode | null>(null)
  // Turning two-step down (always → new device → off) needs the current password (server rule).
  const o = useOpsT()
  const [pending, setPending] = useState<Mode | null>(null)
  const [password, setPassword] = useState('')
  const [pwError, setPwError] = useState<string | null>(null)
  const rank = (m: Mode) => MODES.findIndex(x => x.key === m)

  const save = async (m: Mode, currentPassword?: string) => {
    setBusy(m)
    setPwError(null)
    try {
      await api('/api/settings/security', { method: 'PUT', body: { otp_mode: m, ...(currentPassword ? { current_password: currentPassword } : {}) } })
      setMode(m)
      setPending(null)
      setPassword('')
      await refreshMe()
      toast(t('saved'))
    } catch (e) {
      const code = e instanceof ApiError ? e.code : undefined
      if (code === 'password_required' && !currentPassword) { setPending(m); return }
      if (code === 'wrong_password') setPwError(t('err_wrong_password'))
      else if (code === 'password_not_set') setPwError(o('ts_no_password'))
      else toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  const choose = async (m: Mode) => {
    if (m === mode) return setPending(null)
    if (rank(m) < rank(mode)) { setPending(m); setPassword(''); setPwError(null); return }
    await save(m)
  }

  return (
    <Screen>
      <TopBar title={t('two_step')} />
      <ScrollView contentContainerStyle={{ padding: 18 }}>
        <Card padded={false} style={{ overflow: 'hidden' }}>
          {MODES.map((m, i) => {
            const on = m.key === mode
            return (
              <Pressable
                key={m.key}
                accessibilityRole="radio"
                accessibilityState={{ checked: on, busy: busy === m.key }}
                onPress={() => void choose(m.key)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderBottomWidth: i < MODES.length - 1 ? 1 : 0, borderBottomColor: C.lineSoft }}
              >
                <T size={15} style={{ flex: 1 }}>{t(m.label)}</T>
                <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: on ? C.teal : C.lineStrong, backgroundColor: on ? C.teal : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <Icon name="check" size={14} color="#FFFFFF" stroke={3} /> : null}
                </View>
              </Pressable>
            )
          })}
        </Card>
        {pending ? (
          <Card style={{ marginTop: 14, gap: 12 }}>
            <T size={13.5} color={C.muted}>{o('ts_confirm_weaker')}</T>
            <Field label={t('password')} icon="lock" value={password} onChangeText={setPassword} secure autoComplete="password" textContentType="password" ltr error={pwError} onSubmitEditing={() => void save(pending, password)} />
            <Btn title={t('save')} variant="teal" size="md" disabled={!password} loading={busy === pending} onPress={() => void save(pending, password)} />
          </Card>
        ) : null}
      </ScrollView>
    </Screen>
  )
}
