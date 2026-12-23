// One field visit: customer card, GPS check-in / check-out, outcome, notes, photos. Works offline.
import React, { useMemo, useState } from 'react'
import { Linking, Platform, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as Location from 'expo-location'
import * as ImagePicker from 'expo-image-picker'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useFieldT, type FieldKey } from '@/i18n/field'
import { symbolOrder } from '@/lib/money'
import { C } from '@/lib/theme'
import { addCustomerNote, queuePhoto, sync, updateVisit, type VisitStatus } from '@/lib/field/store'
import { useFieldStore } from '@/lib/field/useField'
import { Badge, Btn, Card, Chips, Empty, Field, IconBtn, SectionTitle, T, useToast } from '@/components/ui'
import { usePhone } from '@/lib/usePhone'
import { dialDigits } from '@/lib/digits'
import { useTakePhoto, type Photo } from '@/lib/camera'

const OUTCOMES = ['order', 'follow_up', 'no_answer', 'not_interested', 'other'] as const
const TONE: Record<VisitStatus, 'neutral' | 'brand' | 'success' | 'warning' | 'danger'> = { planned: 'neutral', in_progress: 'brand', done: 'success', skipped: 'warning', cancelled: 'danger' }

const haversineM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2
  return Math.round(2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h))))
}

export default function VisitScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { fmtTime, fmtNumber, fmtRelative, fmtDate } = useI18n()
  const t = useFieldT()
  const toast = useToast()
  const takePhoto = useTakePhoto()
  const store = useFieldStore()
  const { who } = usePhone()
  const v = store.pack?.visits.find(x => x.id === id) || null
  const c = useMemo(() => store.pack?.contacts.find(x => x.id === v?.contact_id) || null, [store.pack, v?.contact_id])
  const [notes, setNotes] = useState(v?.notes || '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<'in' | 'out' | null>(null)
  const waiting = store.photos.filter(p => p.visit_id === id).length
  const radius = store.pack?.settings?.checkin_radius_m || 300

  if (!v) return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={{ padding: 18 }}><IconBtn name="back" label={t('fv_title')} onPress={() => router.back()} /></View>
      <Empty icon="alert" title={t('fv_not_found')} />
    </SafeAreaView>
  )

  const position = async (): Promise<{ lat: number; lng: number; acc: number | null } | null> => {
    const perm = await Location.requestForegroundPermissionsAsync()
    if (perm.status !== 'granted') { toast(t('fv_location_denied'), 'error'); return null }
    try {
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High })
      return { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy !== null ? Math.round(p.coords.accuracy) : null }
    } catch { toast(t('fv_location_failed'), 'error'); return null }
  }
  const checkIn = async () => {
    setBusy('in')
    const p = await position()
    updateVisit(v.id, { checkin_at: new Date().toISOString(), checkin_lat: p?.lat ?? null, checkin_lng: p?.lng ?? null, checkin_accuracy_m: p?.acc ?? null })
    setBusy(null)
    void sync()
  }
  const checkOut = async () => {
    setBusy('out')
    const p = await position()
    updateVisit(v.id, { checkout_at: new Date().toISOString(), checkout_lat: p?.lat ?? null, checkout_lng: p?.lng ?? null, notes: notes.trim() || null })
    setBusy(null)
    void sync()
  }
  const photo = async (camera: boolean) => {
    const add = (p: Photo) => { queuePhoto(v.id, p.uri); void sync() }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6 }
    if (camera) return takePhoto(opts, add)
    const r = await ImagePicker.launchImageLibraryAsync(opts)
    if (!r.canceled && r.assets?.[0]) add(r.assets[0])
  }
  const loc = c?.location && c.location.status === 'ok' && c.location.lat !== null && c.location.lng !== null ? { lat: c.location.lat, lng: c.location.lng } : null
  const dist = loc && v.checkin_lat !== null && v.checkin_lng !== null ? haversineM(loc, { lat: v.checkin_lat, lng: v.checkin_lng }) : v.checkin_distance_m
  const phone = dialDigits(c?.phone)
  const terminal = v.status === 'done' || v.status === 'skipped' || v.status === 'cancelled'

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <SafeAreaView edges={['top']} style={{ paddingHorizontal: 18, paddingTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <IconBtn name="back" label={t('fv_title')} onPress={() => router.back()} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="bold" size={20} numberOfLines={1} accessibilityRole="header">{who(c?.name, c?.phone)}</T>
          {c?.location?.address ? <T size={12.5} color={C.muted} numberOfLines={1}>{c.location.address}</T> : null}
        </View>
        <Badge label={t(`fv_status_${v.status}` as FieldKey)} tone={TONE[v.status]} dot />
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {phone ? <Btn style={{ flex: 1 }} size="sm" variant="outline" icon="phone" title={t('fv_call')} onPress={() => void Linking.openURL(`tel:+${phone}`)} /> : null}
          {phone ? <Btn style={{ flex: 1 }} size="sm" variant="outline" icon="whatsapp" title={t('fv_whatsapp')} onPress={() => void Linking.openURL(`https://wa.me/${phone}`)} /> : null}
          {loc ? <Btn style={{ flex: 1 }} size="sm" variant="outline" icon="globe" title={t('fv_directions')}
            onPress={() => void Linking.openURL(Platform.OS === 'ios' ? `http://maps.apple.com/?daddr=${loc.lat},${loc.lng}` : `https://www.google.com/maps/dir/?api=1&destination=${loc.lat},${loc.lng}`)} /> : null}
        </View>

        <Card style={{ gap: 12 }}>
          {v.checkin_at ? <T size={14}>{t('fv_checked_in', { time: fmtTime(v.checkin_at) })}</T> : null}
          {dist !== null && dist !== undefined && v.checkin_at ? <T size={12.5} color={dist > radius ? C.warning : C.success}>{t('fv_far', { m: fmtNumber(dist) })}</T> : null}
          {v.checkout_at ? <T size={14}>{t('fv_checked_out', { time: fmtTime(v.checkout_at) })}</T> : null}
          {!v.checkin_at && !terminal ? <Btn title={busy === 'in' ? t('fv_locating') : t('fv_checkin')} icon="flag" loading={busy === 'in'} onPress={() => void checkIn()} /> : null}
          {v.checkin_at && !v.checkout_at && !terminal ? <Btn title={busy === 'out' ? t('fv_locating') : t('fv_checkout')} icon="check" variant="teal" loading={busy === 'out'} onPress={() => void checkOut()} /> : null}
          {!v.checkin_at && !terminal ? <Btn title={t('fv_skip')} variant="ghost" size="sm" onPress={() => updateVisit(v.id, { status: 'skipped' })} /> : null}
        </Card>

        <SectionTitle>{t('fv_outcome')}</SectionTitle>
        <Chips<string> value={v.outcome || ''} onChange={k => updateVisit(v.id, { outcome: k })} items={OUTCOMES.map(o => ({ key: o, label: t(`fv_outcome_${o}` as FieldKey) }))} />

        <Card style={{ gap: 10 }}>
          <Field label={t('fv_notes')} value={notes} onChangeText={setNotes} placeholder={t('fv_notes_ph')} multiline maxLength={8000} style={{ minHeight: 90, textAlignVertical: 'top' }} />
          <Btn title={t('fv_save_notes')} size="sm" variant="outline" disabled={notes === (v.notes || '')} onPress={() => { updateVisit(v.id, { notes: notes.trim() || null }); void sync() }} />
        </Card>

        <SectionTitle>{t('fv_photos')}</SectionTitle>
        <Card style={{ gap: 10 }}>
          <T size={13} color={C.muted}>{waiting ? t('fv_photo_waiting', { n: fmtNumber(waiting) }) : `${fmtNumber(v.photos.length)}`}</T>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn style={{ flex: 1 }} size="sm" icon="image" title={t('fv_take_photo')} onPress={() => void photo(true)} />
            <Btn style={{ flex: 1 }} size="sm" variant="outline" title={t('fv_pick_photo')} onPress={() => void photo(false)} />
          </View>
        </Card>

        {c ? (
          <>
            <SectionTitle>{t('fv_customer_note')}</SectionTitle>
            <Card style={{ gap: 10 }}>
              <Field label={t('fv_customer_note')} value={note} onChangeText={setNote} placeholder={t('fv_customer_note_ph')} multiline maxLength={5000} style={{ minHeight: 60, textAlignVertical: 'top' }} />
              <Btn title={t('fv_add_note')} size="sm" disabled={!note.trim()} onPress={() => { addCustomerNote(c.id, note.trim()); setNote(''); toast(t('fv_note_added')); void sync() }} />
              {c.notes.length ? <T w="semibold" size={13} style={{ marginTop: 6 }}>{t('fv_last_notes')}</T> : null}
              {c.notes.slice(0, 5).map(n => (
                <View key={n.id} style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.lineSoft }}>
                  <T size={13.5}>{n.body}</T>
                  <T size={11.5} color={C.faint}>{fmtRelative(n.created_at)}</T>
                </View>
              ))}
            </Card>
            {c.deals.length ? (
              <>
                <SectionTitle>{t('fv_open_deals')}</SectionTitle>
                <Card padded={false}>
                  {c.deals.map((d, i) => (
                    <View key={d.id} style={{ padding: 14, flexDirection: 'row', gap: 10, borderTopWidth: i ? 1 : 0, borderTopColor: C.lineSoft }}>
                      <View style={{ flex: 1 }}><T size={14} numberOfLines={1}>{d.title}</T>{d.stage?.name ? <T size={12} color={C.muted}>{d.stage.name}</T> : null}</View>
                      <T w="semibold" size={14}>{symbolOrder(fmtNumber(Number(d.value), { style: 'currency', currency: d.currency, maximumFractionDigits: 0 }))}</T>
                    </View>
                  ))}
                </Card>
              </>
            ) : null}
          </>
        ) : null}
        {v.planned_date ? <T size={12} color={C.faint} style={{ textAlign: 'center' }}>{fmtDate(`${v.planned_date}T12:00:00`)}</T> : null}
      </ScrollView>
    </View>
  )
}
