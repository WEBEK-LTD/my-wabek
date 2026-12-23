// Field visits (roadmap #120): today's route, works offline.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useFieldT, type FieldKey } from '@/i18n/field'
import { C } from '@/lib/theme'
import { ApiError } from '@/lib/api'
import { refreshPack, pendingCount, sync, takeMessages, type VisitStatus } from '@/lib/field/store'
import { localDate, routeUrl, useFieldStore } from '@/lib/field/useField'
import { Badge, Btn, Card, Chips, Empty, ErrorView, IconBtn, Loader, Segmented, T, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { usePhone } from '@/lib/usePhone'

const TONE: Record<VisitStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = { planned: 'neutral', in_progress: 'brand', done: 'success', skipped: 'warning', cancelled: 'danger' }

export default function Visits() {
  const { fmtTime, fmtRelative, fmtNumber } = useI18n()
  const { who } = usePhone()
  const t = useFieldT()
  const toast = useToast()
  const store = useFieldStore()
  const [day, setDay] = useState<'today' | 'tomorrow'>('today')
  const [scope, setScope] = useState<'mine' | 'all'>('mine')
  const [loading, setLoading] = useState(!store.pack)
  const [error, setError] = useState<ApiError | null>(null)
  const date = localDate(day === 'today' ? 0 : 1)

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try { await sync(); await refreshPack(date, scope); setError(null); store.setOnline(true) } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(0, 'network')
      if (err.status === 0) store.setOnline(false)
      else setError(err)
    } finally { setLoading(false) }
  }, [date, scope]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    for (const m of takeMessages()) toast(m.startsWith('refused:') ? t('fv_refused', { reason: m.slice(8) }) : t(m as FieldKey))
  })

  const pack = store.pack && store.pack.date === date ? store.pack : null
  const visits = useMemo(() => (pack?.visits || []).slice().sort((a, b) => (a.route_position ?? 999) - (b.route_position ?? 999)), [pack])
  const contacts = useMemo(() => new Map((pack?.contacts || []).map(c => [c.id, c])), [pack])
  const stops = visits.filter(v => v.status !== 'done' && v.status !== 'skipped' && v.status !== 'cancelled')
    .map(v => contacts.get(v.contact_id || '')?.location).filter((l): l is { lat: number; lng: number; address: string | null; status: string } => !!l && l.status === 'ok' && l.lat !== null && l.lng !== null) as { lat: number; lng: number }[]
  const url = routeUrl(stops)
  const pending = pendingCount()
  const locked = error?.status === 403

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <SafeAreaView edges={['top']} style={{ paddingHorizontal: 18, paddingTop: 10, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <IconBtn name="back" label={t('fv_title')} onPress={() => router.back()} />
          <T w="bold" size={26} style={{ flex: 1 }} accessibilityRole="header">{t('fv_title')}</T>
          {url ? <IconBtn name="globe" label={t('fv_route')} tone="teal" onPress={() => void Linking.openURL(url)} /> : null}
        </View>
        <Segmented<'today' | 'tomorrow'> value={day} onChange={setDay} items={[{ key: 'today', label: t('fv_today') }, { key: 'tomorrow', label: t('fv_tomorrow') }]} />
      </SafeAreaView>
      <View style={{ marginTop: 10 }}>
        <Chips<'mine' | 'all'> value={scope} onChange={setScope} items={[{ key: 'mine', label: t('fv_mine') }, { key: 'all', label: t('fv_everyone') }]} />
      </View>
      {!store.online || pending ? (
        <Pressable accessibilityRole="button" onPress={() => void load(true)} style={{ marginHorizontal: 18, marginTop: 10, padding: 12, borderRadius: 14, backgroundColor: store.online ? C.chip : C.warningBg, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon name={store.online ? 'refresh' : 'cloud'} size={18} color={store.online ? C.chipInk : C.warning} />
          <View style={{ flex: 1 }}>
            {!store.online ? <T w="semibold" size={13} color={C.warning}>{t('fv_offline')}</T> : null}
            <T size={12.5} color={store.online ? C.chipInk : C.warning}>{pending ? t('fv_pending', { n: fmtNumber(pending) }) : t('fv_synced')}</T>
          </View>
          <T w="semibold" size={13} color={C.chipInk}>{t('fv_sync_now')}</T>
        </Pressable>
      ) : null}
      {loading && !pack ? <Loader /> : locked ? <Empty icon="lock" title={t('fv_locked')} /> : error && !pack ? <ErrorView message={error.message} onRetry={() => void load()} /> : (
        <ScrollView contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: 60 }} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load(true)} tintColor={C.teal} />}>
          {!visits.length ? <Empty icon="flag" title={t('fv_empty')} subtitle={t('fv_empty_sub')} /> : visits.map((v, i) => {
            const c = contacts.get(v.contact_id || '')
            return (
              <Pressable key={v.id} accessibilityRole="button" accessibilityLabel={who(c?.name, c?.phone)} onPress={() => router.push(`/visit/${v.id}`)}>
                <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                  <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: v.status === 'done' ? C.successBg : C.chip, alignItems: 'center', justifyContent: 'center' }}>
                    {v.status === 'done' ? <Icon name="check" size={18} color={C.success} /> : <T w="bold" size={14} color={C.chipInk}>{fmtNumber(i + 1)}</T>}
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <T w="semibold" size={15.5} numberOfLines={1}>{who(c?.name, c?.phone)}</T>
                    <T size={12.5} color={C.muted} numberOfLines={1}>{c?.location?.address || (c?.location?.status === 'ok' ? '' : t('fv_no_location'))}</T>
                    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: 2 }}>
                      <Badge label={t(`fv_status_${v.status}` as FieldKey)} tone={TONE[v.status]} dot />
                      {v.checkin_at ? <T size={12} color={C.muted}>{fmtTime(v.checkin_at)}</T> : null}
                      {v.photos.length ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}><Icon name="image" size={13} color={C.muted} /><T size={12} color={C.muted}>{fmtNumber(v.photos.length)}</T></View> : null}
                    </View>
                  </View>
                  <Icon name="chevron" size={16} color="#9BB0B2" />
                </Card>
              </Pressable>
            )
          })}
          {store.lastSync ? <T size={12} color={C.faint} style={{ textAlign: 'center' }}>{t('fv_last_sync', { when: fmtRelative(store.lastSync) })}</T> : null}
          {url ? <Btn title={t('fv_route')} icon="globe" variant="outline" size="md" onPress={() => void Linking.openURL(url)} /> : null}
        </ScrollView>
      )}
    </View>
  )
}
