import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { Image } from 'expo-image'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useErrorText } from '@/lib/useApi'
import { C, shadow } from '@/lib/theme'
import { Btn, ErrorView, Loader, Screen, T, TopBar } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { PulseDot } from '@/components/Floating'
import { refusalText, useAbandon, type LinkRefusal } from '@/lib/numbers'

export default function Qr() {
  const p = useLocalSearchParams<{ instanceId?: string }>()
  const { t } = useI18n()
  const errText = useErrorText()
  const [instanceId, setInstanceId] = useState<string | undefined>(p.instanceId || undefined)
  const [qr, setQr] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [linked, setLinked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [expired, setExpired] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [refused, setRefused] = useState<LinkRefusal | null>(null)
  const started = useRef(false)
  useAbandon(instanceId, linked)

  const start = useCallback(async (fresh = false) => {
    setError(null)
    setBusy(true)
    try {
      if (instanceId) {
        const r = await api<{ qrCode?: string | null; status?: string; reconnecting?: boolean; refused?: LinkRefusal }>('/api/whatsapp/wa-web', { method: 'POST', body: { action: 'request_qr', instanceId, ...(fresh ? { fresh } : {}) } })
        if (r.status === 'connected') setLinked(true)
        setQr(r.qrCode || null)
        setReconnecting(!!r.reconnecting)
        setRefused(r.refused || null)
        setExpired(!!r.refused)
      } else {
        const r = await api<{ instance?: { id: string }; qrCode?: string }>('/api/whatsapp/wa-web', { method: 'POST', body: { action: 'create' } })
        if (r.instance?.id) setInstanceId(r.instance.id)
        if (r.qrCode) setQr(r.qrCode)
      }
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }, [instanceId])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void start()
  }, [start])

  // Poll for a fresh QR and the connection.
  useEffect(() => {
    if (!instanceId || linked) return
    const id = setInterval(async () => {
      try {
        const r = await api<{ status?: string; qrCode?: string | null; expired?: boolean; reconnecting?: boolean; refused?: LinkRefusal }>('/api/whatsapp/wa-web', { query: { instanceId } })
        if (r.status === 'connected') { setLinked(true); return }
        if (r.qrCode || r.expired) setQr(r.qrCode || null)
        setExpired(!!r.expired)
        setRefused(r.refused || null)
        setReconnecting(!!r.reconnecting)
      } catch { /* keep polling */ }
    }, 3000)
    return () => clearInterval(id)
  }, [instanceId, linked])

  return (
    <Screen>
      <TopBar title={t('qr_title')} />
      <ScrollView contentContainerStyle={{ padding: 18, gap: 16, alignItems: 'stretch' }}>
        {linked ? (
          <View style={{ alignItems: 'center', gap: 14, paddingVertical: 30 }}>
            <View style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: C.successBg, alignItems: 'center', justifyContent: 'center' }}><Icon name="check" size={36} color={C.success} stroke={2.6} /></View>
            <T w="bold" size={19} style={{ textAlign: 'center' }} accessibilityLiveRegion="polite">{t('linked')}</T>
            <Btn title={t('done')} variant="teal" onPress={() => router.replace('/numbers')} style={{ alignSelf: 'stretch' }} />
          </View>
        ) : error ? (
          <ErrorView message={errText(error)} onRetry={() => void start()} />
        ) : (
          <>
            <T size={14} color={C.muted}>{t('qr_step')}</T>
            <View style={[{ alignSelf: 'center', width: 290, height: 290, borderRadius: 26, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }, shadow.card]}>
              {qr ? (
                <Image source={{ uri: qr }} style={{ width: 260, height: 260 }} contentFit="contain" accessibilityLabel={t('qr_title')} />
              ) : (expired && !busy) || reconnecting ? (
                <T size={14} color={C.muted} style={{ textAlign: 'center', paddingHorizontal: 24 }} accessibilityLiveRegion="polite">{refused ? refusalText(t, refused) : t(reconnecting ? 'qr_reconnecting' : 'qr_expired')}</T>
              ) : (
                <View style={{ alignItems: 'center', gap: 10 }}><Loader /><T size={13} color={C.muted}>{t('qr_loading')}</T></View>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
              <PulseDot color={C.teal} />
              <T size={13} color={C.muted}>{t('waiting_link')}</T>
            </View>
            <Btn title={t(reconnecting || expired ? 'new_code' : 'qr_refresh')} icon="refresh" variant={expired ? 'teal' : 'outline'} size="md" onPress={() => void start(true)} loading={busy} />
          </>
        )}
      </ScrollView>
    </Screen>
  )
}
