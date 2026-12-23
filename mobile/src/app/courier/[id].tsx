// Courier mode: one stop — navigate / call / WhatsApp, status, proof, cash.
import React, { useEffect, useState } from 'react'
import { Linking, Pressable, ScrollView, TextInput, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as ImagePicker from 'expo-image-picker'
import { useI18n, type Key } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { ApiError } from '@/lib/api'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { FAILURE_REASONS, STOP_TONE, isOpen, nextStep, stopAction, type CourierRoute, type Stop } from '@/lib/courier'
import { Badge, Btn, Card, Chips, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon, type IconName } from '@/components/Icon'
import { ActionBar, CardTitle, GateView, InfoRow, useRunner } from '@/components/CrmKit'
import { SignaturePad, type Strokes } from '@/components/SignaturePad'

const inputStyle = { minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface2, paddingHorizontal: 14, fontSize: 16, color: C.ink } as const

export default function StopScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t } = useI18n()
  const money = useMoney()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const q = useApi<CourierRoute>('/api/delivery/me', { pollMs: 60000 })
  const [local, setLocal] = useState<Stop | null>(null)
  const stop = local || q.data?.jobs.find(j => j.id === id) || null
  const proof = q.data?.proof
  const [mode, setMode] = useState<'none' | 'deliver' | 'fail'>('none')
  const [cash, setCash] = useState('')
  const [code, setCode] = useState('')
  const [sig, setSig] = useState<Strokes>([])
  const [reason, setReason] = useState<string>('no_answer')
  const [note, setNote] = useState('')
  // Again when the order was paid or changed while the stop was open.
  useEffect(() => { setCash(stop?.cod_amount ? String(stop.cash_collected ?? stop.cod_amount) : '') }, [stop?.id, stop?.cod_amount]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setLocal(null) }, [q.data])

  const act = (key: string, body: Record<string, unknown>, ok?: string, after?: () => void) =>
    run(key, async () => { const r = await stopAction(String(id), body); setLocal(r.job) }, ok, () => { after?.(); void q.silentReload() })

  const photo = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync()
    const r = perm.granted
      ? await ImagePicker.launchCameraAsync({ quality: 0.6, base64: true, allowsEditing: false })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6, base64: true })
    const a = r.canceled ? null : r.assets?.[0]
    if (!a?.base64) return
    await act('photo', { action: 'photo', photo: `data:${a.mimeType === 'image/png' ? 'image/png' : 'image/jpeg'};base64,${a.base64}` }, t('courier_photo_saved'))
  }
  const open = (url: string | null) => { if (url) void Linking.openURL(url) }

  if (q.error && !q.data) return <Screen><TopBar title={t('courier_title')} /><GateView error={q.error} area={t('hub_courier')} onRetry={q.reload} notFound="courier_not_courier" /></Screen>
  if (!q.data) return <Screen><TopBar title={t('courier_title')} /><Loader /></Screen>
  if (!stop) return <Screen><TopBar title={t('courier_title')} /><GateView error={new ApiError(404, 'not_found')} area={t('hub_courier')} notFound="courier_stop_gone" /></Screen>

  const live = isOpen(stop.status)
  const step = nextStep(stop.status)
  const quick: { icon: IconName; label: string; url: string | null }[] = [
    { icon: 'pin', label: t('courier_navigate'), url: stop.links.navigate },
    { icon: 'call', label: t('courier_call'), url: stop.links.call },
    { icon: 'whatsapp', label: t('courier_whatsapp'), url: stop.links.whatsapp },
  ]

  return (
    <Screen>
      <TopBar title={stop.order_ref ? `#${stop.order_ref}` : t('courier_title')} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 140 }} keyboardShouldPersistTaps="handled">
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <T w="bold" size={18} style={{ flexShrink: 1 }}>{stop.customer_name || t('courier_customer')}</T>
            <Badge label={t(`courier_st_${stop.status}` as Key)} tone={STOP_TONE[stop.status]} dot />
          </View>
          {stop.customer_phone ? <Ltr size={13.5} color={C.muted} style={{ alignSelf: 'flex-start' }}>{`+${stop.customer_phone}`}</Ltr> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Icon name="pin" size={16} color={C.muted} />
            <T size={14} style={{ flex: 1 }}>{[stop.address_text, stop.city].filter(Boolean).join(', ') || t('courier_no_address')}</T>
          </View>
          {stop.notes ? <View style={{ padding: 10, borderRadius: 12, backgroundColor: C.surface2 }}><T size={13.5}>{stop.notes}</T></View> : null}
          <View>{stop.cod_amount > 0 ? (stop.cash_collected !== null && !live
            ? <Badge label={t('courier_collected', { amount: money(stop.cash_collected, stop.currency) })} tone="success" />
            : <Badge label={t('courier_collect', { amount: money(stop.cod_amount, stop.currency) })} tone="warning" />) : <Badge label={t('courier_prepaid')} tone="success" />}</View>
          {stop.failure_reason ? <T size={13} color={C.danger}>{t(`courier_r_${stop.failure_reason}` as Key)}</T> : null}
        </Card>

        {live ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {quick.map(x => (
              <Pressable key={x.label} accessibilityRole="button" accessibilityLabel={x.label} disabled={!x.url} onPress={() => open(x.url)}
                style={({ pressed }) => [{ flex: 1, minWidth: 0, height: 64, borderRadius: 18, borderWidth: 1.5, borderColor: C.lineStrong, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center', gap: 4, opacity: x.url ? 1 : 0.45 }, pressed && { backgroundColor: C.surface2 }]}>
                <Icon name={x.icon} size={20} color={x.icon === 'whatsapp' ? C.success : C.chipInk} />
                <T w="semibold" size={12.5} numberOfLines={1}>{x.label}</T>
              </Pressable>
            ))}
          </View>
        ) : null}

        {live && mode === 'deliver' && proof ? (
          <Card style={{ gap: 14 }}>
            <CardTitle>{t('courier_confirm_title')}</CardTitle>
            {stop.cod_amount > 0 ? (
              <View style={{ gap: 6 }}>
                <T w="semibold" size={13.5}>{t('courier_cash_received')}</T>
                <TextInput value={cash} onChangeText={v => setCash(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" style={[inputStyle, { textAlign: 'left', writingDirection: 'ltr' }]} accessibilityLabel={t('courier_cash_received')} />
              </View>
            ) : null}
            {proof.require_photo || stop.has_photo ? (
              <InfoRow icon="image" label={t('courier_photo')} value={stop.has_photo ? t('courier_saved') : t('courier_required')} valueColor={stop.has_photo ? C.success : C.warning} onPress={() => void photo()} />
            ) : null}
            {proof.require_signature ? (
              stop.has_signature ? <InfoRow icon="note" label={t('courier_signature')} value={t('courier_saved')} valueColor={C.success} /> : (
                <View style={{ gap: 8 }}>
                  <T w="semibold" size={13.5}>{t('courier_signature')}</T>
                  <T size={12.5} color={C.muted}>{t('courier_sign_here')}</T>
                  <SignaturePad value={sig} onChange={setSig} />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Btn title={t('courier_clear')} variant="ghost" size="sm" style={{ flex: 1 }} onPress={() => setSig([])} />
                    <Btn title={t('courier_save_signature')} variant="outline" size="sm" style={{ flex: 1.4 }} disabled={!sig.length} loading={busy === 'signature'}
                      onPress={() => void act('signature', { action: 'signature', strokes: sig }, t('courier_saved'))} />
                  </View>
                </View>
              )
            ) : null}
            {proof.require_otp ? (
              stop.otp_verified_at ? <InfoRow icon="key" label={t('courier_code')} value={t('courier_code_ok')} valueColor={C.success} /> : (
                <View style={{ gap: 8 }}>
                  <T w="semibold" size={13.5}>{t('courier_code')}</T>
                  {stop.otp_sent_at && !stop.otp_locked ? (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TextInput value={code} onChangeText={v => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" placeholder="0000" placeholderTextColor={C.faint}
                        style={[inputStyle, { flex: 1, textAlign: 'center', letterSpacing: 6, writingDirection: 'ltr' }]} accessibilityLabel={t('courier_code')} />
                      <Btn title={t('courier_confirm')} variant="teal" size="md" disabled={code.length < 4} loading={busy === 'otp_verify'}
                        onPress={() => void act('otp_verify', { action: 'otp_verify', code }, t('courier_code_ok'), () => setCode(''))} />
                    </View>
                  ) : null}
                  <Btn title={stop.otp_sent_at ? t('courier_code_resend') : t('courier_code_send')} variant="outline" size="sm" loading={busy === 'otp_send'} disabled={!stop.customer_phone}
                    onPress={() => void act('otp_send', { action: 'otp_send' }, t('courier_code_sent'))} />
                </View>
              )
            ) : null}
          </Card>
        ) : null}

        {live && mode === 'fail' ? (
          <Card style={{ gap: 12 }}>
            <CardTitle>{t('courier_fail_title')}</CardTitle>
            <Chips<string> value={reason} onChange={setReason} items={FAILURE_REASONS.map(r => ({ key: r, label: t(`courier_r_${r}` as Key) }))} />
            <TextInput value={note} onChangeText={setNote} placeholder={t('courier_note')} placeholderTextColor={C.faint} multiline maxLength={500} style={[inputStyle, { minHeight: 80, paddingTop: 12, textAlignVertical: 'top' }]} />
          </Card>
        ) : null}
      </ScrollView>

      {live ? (
        <ActionBar>
          {mode === 'none' ? (
            <>
              <Btn title={t('courier_fail')} variant="outline" size="md" style={{ flex: 1 }} onPress={() => setMode('fail')} />
              {step ? (
                <Btn title={t(step === 'picked_up' ? 'courier_picked_up' : 'courier_start')} icon="truck" variant="teal" size="md" style={{ flex: 1.5 }} loading={busy === step}
                  onPress={() => void act(step, { action: 'status', status: step })} />
              ) : (
                <Btn title={t('courier_deliver')} icon="check" variant="teal" size="md" style={{ flex: 1.5 }} onPress={() => setMode('deliver')} />
              )}
            </>
          ) : mode === 'deliver' ? (
            <>
              <Btn title={t('cancel')} variant="ghost" size="md" style={{ flex: 1 }} onPress={() => setMode('none')} />
              <Btn title={t('courier_deliver')} icon="check" variant="teal" size="md" style={{ flex: 1.5 }} loading={busy === 'delivered'}
                onPress={() => void act('delivered', { action: 'status', status: 'delivered', ...(stop.cod_amount > 0 ? { cash_collected: cash === '' ? null : Number(cash) } : {}) }, t('courier_delivered_toast'), () => setMode('none'))} />
            </>
          ) : (
            <>
              <Btn title={t('cancel')} variant="ghost" size="md" style={{ flex: 1 }} onPress={() => setMode('none')} />
              <Btn title={t('courier_report')} variant="danger" size="md" style={{ flex: 1.5 }} loading={busy === 'failed'}
                onPress={() => void act('failed', { action: 'status', status: 'failed', reason, note }, t('courier_failed_toast'), () => setMode('none'))} />
            </>
          )}
        </ActionBar>
      ) : null}
    </Screen>
  )
}
