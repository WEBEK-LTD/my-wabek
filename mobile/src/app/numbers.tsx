import React from 'react'
import { Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n, type Key } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { problemKey, removalText, useNumberErrorText, type NumberImpact } from '@/lib/numbers'
import { C } from '@/lib/theme'
import { type Instance, fmtPhone, instanceName, isCloud, isConnected, numberState } from '@/lib/types'
import { showOptions, type SheetItem } from '@/components/Crm'
import { Badge, Empty, ErrorView, IconBtn, Loader, Ltr, T, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { PulseDot } from '@/components/Floating'
import { TabBar, TAB_BAR_SPACE } from '@/components/TabBar'

const STATES: Record<string, { label: Key; tone: 'success' | 'warning' | 'danger' }> = {
  connected: { label: 'st_connected', tone: 'success' },
  qr_pending: { label: 'st_pending', tone: 'warning' },
  initializing: { label: 'st_initializing', tone: 'warning' },
  reconnecting: { label: 'st_reconnecting', tone: 'warning' },
  unregistered: { label: 'st_unregistered', tone: 'warning' },
  activating: { label: 'st_activating', tone: 'warning' },
}

export default function Numbers() {
  const { t, fmtNumber } = useI18n()
  const toast = useToast()
  const errText = useNumberErrorText()
  const q = useApi<{ instances: Instance[] }>('/api/whatsapp/instances', { pollMs: 15000 })
  const list = q.data?.instances || []

  const statusOf = (i: Instance) => {
    const state = numberState(i)
    return STATES[state] ? { label: t(STATES[state].label), tone: STATES[state].tone } : { label: t('st_disconnected'), tone: 'danger' as const }
  }

  const activate = async (i: Instance) => {
    try {
      const r = await api<{ instance: Instance }>(`/api/whatsapp/instances/${i.id}/register`, { method: 'POST', body: {} })
      toast(t(numberState(r.instance) === 'connected' ? 'number_activated' : 'st_activating'))
    } catch (e) { toast(errText(e), 'error') }
    void q.silentReload()
  }

  const remove = async (i: Instance) => {
    const name = instanceName(i, t('pending_name'))
    let impact: NumberImpact | null = null
    if (isCloud(i) || fmtPhone(i.phone_number)) {
      try { impact = (await api<{ impact: NumberImpact }>(`/api/whatsapp/instances/${i.id}`, { query: { impact: 1 } })).impact } catch (e) { toast(errText(e), 'error'); return }
    }
    Alert.alert(t('remove_number_q', { name }), removalText(t, impact, fmtNumber), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('delete'), style: 'destructive', onPress: async () => {
        try { await api(`/api/whatsapp/instances/${i.id}`, { method: 'DELETE' }) } catch (e) { toast(errText(e), 'error') }
        void q.silentReload()
      } },
    ])
  }

  const act = (i: Instance) => {
    const state = numberState(i)
    const items: SheetItem[] = []
    if (!isCloud(i) && !isConnected(i.status)) {
      items.push({ label: t('m_code_title'), run: () => router.push({ pathname: '/numbers/pair', params: { instanceId: i.id, phone: fmtPhone(i.phone_number) } }) })
      items.push({ label: t('m_qr_title'), run: () => router.push({ pathname: '/numbers/qr', params: { instanceId: i.id } }) })
    }
    if (isCloud(i) && (state === 'unregistered' || state === 'activating')) items.push({ label: t(state === 'activating' ? 'check_again' : 'activate_number'), run: () => void activate(i) })
    if (isCloud(i) && (state !== 'connected' || i.webhook_error)) items.push({ label: t('reconnect'), run: () => router.push({ pathname: '/numbers/cloud', params: { instanceId: i.id } }) })
    if (!i.is_default) {
      items.push({
        label: t('make_default'),
        run: async () => {
          try { await api(`/api/whatsapp/instances/${i.id}`, { method: 'PUT', body: { is_default: true } }); toast(t('saved')); void q.silentReload() } catch (e) { toast(errText(e), 'error') }
        },
      })
    }
    items.push({ label: t('remove_number'), destructive: true, run: () => void remove(i) })
    const problem = state === 'unregistered' ? i.registration_error : state === 'connected' ? i.webhook_error : null
    const message = !isCloud(i) ? undefined
      : problem ? `${state === 'connected' ? `${t('no_receive')}. ` : ''}${t(problemKey(problem))}`
        : state === 'unregistered' ? t('cloud_unregistered') : state === 'disconnected' ? t('cloud_lost') : undefined
    showOptions(instanceName(i, t('pending_name')), items, t('cancel'), message)
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <SafeAreaView edges={['top']} style={{ paddingHorizontal: 18, paddingTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <T w="bold" size={26} style={{ flex: 1 }} accessibilityRole="header">{t('numbers')}</T>
        <IconBtn name="plus" label={t('add_number')} tone="teal" size={42} onPress={() => router.push('/numbers/add')} />
      </SafeAreaView>
      {q.loading && !q.data ? <Loader /> : q.error && !q.data ? <ErrorView message={errText(q.error)} onRetry={q.reload} /> : (
        <ScrollView contentContainerStyle={{ padding: 18, gap: 10, paddingBottom: TAB_BAR_SPACE }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
          {list.length === 0 ? (
            <Empty icon="phone" title={t('no_numbers_title')} subtitle={t('no_numbers_sub')} action={{ label: t('add_number'), onPress: () => router.push('/numbers/add') }} />
          ) : list.map(i => {
            const st = statusOf(i)
            const down = st.tone === 'danger'
            const cloud = isCloud(i)
            return (
              <Pressable
                key={i.id}
                accessibilityRole="button"
                accessibilityLabel={`${instanceName(i, t('pending_name'))}, ${st.label}`}
                onPress={() => act(i)}
                style={({ pressed }) => [{ padding: 14, borderRadius: 22, backgroundColor: C.surface, borderWidth: down ? 1.5 : 1, borderColor: down ? '#F2B8AE' : C.line, flexDirection: 'row', alignItems: 'center', gap: 12 }, pressed && { opacity: 0.8 }]}
              >
                <View style={{ width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: down ? C.dangerBg : cloud ? C.blueBg : C.chip }}>
                  <Icon name={down ? 'unlink' : cloud ? 'cloud' : 'phone'} size={21} color={down ? C.danger : cloud ? C.blue : C.chipInk} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <T w="semibold" size={15} numberOfLines={1} style={{ flexShrink: 1 }}>{instanceName(i, t('pending_name'))}</T>
                    {i.is_default ? <Badge label={t('default_number')} tone="brand" /> : null}
                  </View>
                  <T size={12.5} color={C.muted} numberOfLines={1}>{cloud ? t('type_cloud') : t('type_web')}</T>
                  {fmtPhone(i.phone_number) ? <Ltr size={12.5} color={C.muted} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{fmtPhone(i.phone_number)}</Ltr> : null}
                  {cloud && i.webhook_error && isConnected(i.status) ? <T w="semibold" size={12.5} color={C.danger}>{t('no_receive')}</T> : null}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 26, paddingHorizontal: 10, borderRadius: 99, backgroundColor: st.tone === 'success' ? C.successBg : st.tone === 'warning' ? C.warningBg : C.dangerBg }}>
                  {down ? <PulseDot color={C.dangerDot} size={7} /> : <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: st.tone === 'success' ? C.successDot : C.warning }} />}
                  <T w="semibold" size={12} color={st.tone === 'success' ? C.success : st.tone === 'warning' ? C.warning : C.danger}>{st.label}</T>
                </View>
              </Pressable>
            )
          })}
        </ScrollView>
      )}
      <TabBar active="numbers" />
    </View>
  )
}
