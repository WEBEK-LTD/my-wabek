// Warranty: scan a label's QR / barcode (or type the serial) to check it, then register it for the customer.
import React, { useRef, useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api, ApiError } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { normalizeSerial, parseWarrantyScan } from '@/lib/ops/logic'
import type { SerialInfo } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Field, Screen, T, Toggle, TopBar, useToast } from '@/components/ui'
import { CardTitle, InfoRow } from '@/components/CrmKit'
import { Guard } from '@/components/ops/OpsKit'
import { Icon } from '@/components/Icon'

const REG_ERRORS = ['serial_unknown', 'serial_used', 'serial_void', 'rate_limited', 'not_found']

export default function Warranty() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('wr_title')} subtitle={o('wr_sub')} />
      <Guard feature="allow_warranty_labels" perm="field_team" area={o('wr_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtDate } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const { allowed } = useFeatures()
  const [perm, askPerm] = useCameraPermissions()
  const [scanning, setScanning] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState<SerialInfo | null>(null)
  const [slugFromQr, setSlugFromQr] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [done, setDone] = useState<{ product: string; until: string } | null>(null)
  const lock = useRef(false)

  const check = async (serial: string, slug: string | null) => {
    setBusy(true); setError(null); setInfo(null); setDone(null); setSlugFromQr(slug)
    try {
      const r = await api<{ serial: SerialInfo }>('/api/v1/field/warranty-serials', { query: { serial } })
      setInfo(r.serial)
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'serial_unknown' ? o('wr_unknown') : e instanceof ApiError && e.code === 'invalid_serial' ? o('wr_invalid') : errText(e))
    } finally { setBusy(false); lock.current = false }
  }
  const onScan = (data: string) => {
    if (lock.current) return
    lock.current = true
    setScanning(false)
    const p = parseWarrantyScan(data)
    if (!p.serial) { setError(o('wr_invalid')); lock.current = false; return }
    setTyped(p.serial)
    void check(p.serial, p.pageSlug)
  }
  const startScan = async () => {
    setError(null)
    if (!perm?.granted) {
      const r = await askPerm()
      if (!r.granted) return setError(o('wr_camera_denied'))
    }
    setScanning(true)
  }
  const submitTyped = () => {
    const s = normalizeSerial(typed)
    if (!s) return setError(o('wr_invalid'))
    void check(s, null)
  }

  const slug = info?.page?.slug || slugFromQr
  const register = async () => {
    if (!info || !slug) return
    if (!name.trim() || phone.replace(/\D/g, '').length < 8) return toast(o('wr_fill'), 'error')
    if (!consent) return toast(o('wr_need_consent'), 'error')
    setBusy(true)
    try {
      // The registration page's own endpoint is the one that claims the serial for the customer.
      // The sign-in goes along: staff at a counter share one address and may register more per hour.
      const r = await api<{ product_name: string; expires_on: string; already?: boolean }>(`/api/public/warranty/${slug}`, {
        method: 'POST', body: { name: name.trim(), phone: phone.trim(), serial_number: info.serial, consent: true },
      })
      setDone({ product: r.product_name, until: r.expires_on })
      setInfo({ ...info, status: 'registered' })
      toast(r.already ? o('wr_already') : o('wr_registered'))
    } catch (e) {
      toast(e instanceof ApiError && e.code && REG_ERRORS.includes(e.code) ? o(`wr_err_${e.code}` as OpsKey) : errText(e), 'error')
    } finally { setBusy(false) }
  }

  if (scanning) {
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <CameraView style={{ flex: 1 }} facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr', 'code128', 'code39', 'datamatrix', 'ean13'] }}
          onBarcodeScanned={r => onScan(r.data)} />
        <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }} pointerEvents="none">
          <View style={{ width: 240, height: 240, borderRadius: 28, borderWidth: 3, borderColor: C.green }} />
          <T w="semibold" size={14} color="#FFFFFF" style={{ marginTop: 16 }}>{o('wr_aim')}</T>
        </View>
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: 32 }}>
          <Btn title={o('ops_cancel')} variant="glass" size="md" onPress={() => setScanning(false)} />
        </View>
      </View>
    )
  }

  const canRegister = allowed('field_team', 'edit') && info?.status === 'unused' && !!slug && !done
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {Platform.OS !== 'web' ? <Btn title={o('wr_scan')} icon="scan" variant="teal" onPress={() => void startScan()} /> : null}
        <Card style={{ gap: 10 }}>
          <Field label={o('wr_serial')} icon="qr" value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} ltr returnKeyType="search" onSubmitEditing={submitTyped} placeholder="WB-XXXXXXXX-X" />
          <Btn title={o('wr_check')} variant="outline" size="md" loading={busy && !info} onPress={submitTyped} />
        </Card>
        {error ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 12, borderRadius: 16, backgroundColor: C.dangerBg }}>
            <Icon name="alert" size={16} color={C.danger} /><T size={13.5} color={C.danger} style={{ flex: 1 }}>{error}</T>
          </View>
        ) : null}
        {info ? (
          <Card style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <T w="bold" size={16} style={{ flex: 1, writingDirection: 'ltr' }} selectable>{info.serial}</T>
              <Badge label={o(`wr_st_${info.status}` as OpsKey)} tone={info.status === 'unused' ? 'success' : info.status === 'registered' ? 'brand' : 'danger'} />
            </View>
            {info.page ? <InfoRow icon="bag" label={o('wr_product')} value={info.page.product_name} /> : null}
            {info.batch ? <InfoRow icon="list" label={o('wr_batch')} value={info.batch.name} /> : null}
            <InfoRow icon="scan" label={o('wr_scans')} value={String(info.scans)} ltr />
            {info.registered_at ? <InfoRow icon="calendar" label={o('wr_registered_on')} value={fmtDate(info.registered_at)} last /> : null}
            {info.status === 'unused' && !slug ? <T size={12.5} color={C.warning}>{o('wr_no_page')}</T> : null}
          </Card>
        ) : null}
        {done ? (
          <Card style={{ gap: 6, backgroundColor: C.successBg }}>
            <CardTitle>{o('wr_registered')}</CardTitle>
            <T size={13.5}>{o('wr_done_body', { product: done.product, date: fmtDate(done.until) })}</T>
          </Card>
        ) : null}
        {canRegister ? (
          <Card style={{ gap: 10 }}>
            <CardTitle>{o('wr_register')}</CardTitle>
            <Field label={o('wr_customer_name')} icon="user" value={name} onChangeText={setName} autoComplete="name" />
            <Field label={o('wr_customer_phone')} icon="phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" ltr placeholder="+966…" />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <T size={13} style={{ flex: 1 }}>{o('wr_consent')}</T>
              <Toggle value={consent} onChange={setConsent} label={o('wr_consent')} />
            </View>
            <Btn title={o('wr_register')} variant="teal" size="md" loading={busy} onPress={() => void register()} />
          </Card>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
