// "Available / Away" status of the signed-in person (GET/PUT /api/crm/automation/presence).
// Lead assignment, routing and shifts skip people who are away.
import React, { useCallback, useEffect, useState } from 'react'
import { Pressable, TextInput, View } from 'react-native'
import { Modal } from '@/components/AppModal'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useInboxT } from '@/i18n/inbox'
import { api } from '@/lib/api'
import { useFeatures } from '@/lib/features'
import { useErrorText } from '@/lib/useApi'
import { C, F } from '@/lib/theme'
import { Btn, T, useToast } from '../ui'

/** Plan flags under which the server keeps availability (any of them). */
export const PRESENCE_FLAGS = ['allow_shifts', 'allow_lead_assignment', 'allow_routing_rules', 'allow_team_chat']

type Presence = { status: 'available' | 'away'; note: string | null; away_until: string | null }

export function usePresence() {
  const { can, ready } = useFeatures()
  const enabled = ready && can({ feature: PRESENCE_FLAGS })
  const [p, setP] = useState<Presence | null>(null)
  const load = useCallback(() => {
    if (!enabled) return
    api<Presence>('/api/crm/automation/presence').then(setP).catch(() => setP(null))
  }, [enabled])
  useEffect(() => { load() }, [load])
  const save = async (body: { status: 'available' | 'away'; note?: string; away_until?: string | null }) => {
    const r = await api<Presence>('/api/crm/automation/presence', { method: 'PUT', body })
    setP(r)
    return r
  }
  return { enabled, presence: p, save, reload: load }
}

/** Header pill: green dot when available, amber when away; tap opens the switch. */
export function PresencePill() {
  const ti = useInboxT()
  const { enabled, presence, save } = usePresence()
  const [open, setOpen] = useState(false)
  if (!enabled || !presence) return null
  const away = presence.status === 'away'
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`${ti('ib_status_title')}: ${ti(away ? 'ib_status_away' : 'ib_status_available')}`} onPress={() => setOpen(true)}
        style={{ height: 42, paddingHorizontal: 12, borderRadius: 21, borderWidth: 1, borderColor: away ? '#F3C99A' : '#BFE6CB', backgroundColor: away ? C.warningBg : C.successBg, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: away ? C.warning : C.successDot }} />
        <T w="semibold" size={12.5} color={away ? C.warning : C.success}>{ti(away ? 'ib_status_away' : 'ib_status_available')}</T>
      </Pressable>
      {open ? <PresenceSheet presence={presence} save={save} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function PresenceSheet({ presence, save, onClose }: { presence: Presence; save: (b: { status: 'available' | 'away'; note?: string; away_until?: string | null }) => Promise<Presence>; onClose: () => void }) {
  const { t, fmtTime, fmtDate, isRTL } = useI18n()
  const ti = useInboxT()
  const toast = useToast()
  const errText = useErrorText()
  const [note, setNote] = useState(presence.note || '')
  const [busy, setBusy] = useState<string | null>(null)
  const away = presence.status === 'away'

  const run = async (key: string, body: { status: 'available' | 'away'; note?: string; away_until?: string | null }) => {
    setBusy(key)
    try {
      await save(body)
      toast(t('saved'))
      onClose()
    } catch (e) {
      toast(errText(e), 'error')
    } finally {
      setBusy(null)
    }
  }
  const awayFor = (key: string, until: Date | null) => run(key, { status: 'away', note: note.trim() || undefined, away_until: until ? until.toISOString() : null })
  const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); return d }

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel={t('close')} onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.55)' }} />
      <SafeAreaView edges={['bottom']} style={{ backgroundColor: C.surface, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 20, gap: 12 }}>
        <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }} />
        <T w="bold" size={18} accessibilityRole="header">{ti('ib_status_title')}</T>
        <T size={13} color={C.muted}>{ti('ib_status_sub')}</T>
        {away && presence.away_until ? (
          <T w="semibold" size={13} color={C.warning}>{ti('ib_status_until', { time: `${fmtDate(presence.away_until)} ${fmtTime(presence.away_until)}` })}</T>
        ) : null}
        {away ? (
          <Btn title={ti('ib_status_set_available')} variant="teal" loading={busy === 'available'} onPress={() => void run('available', { status: 'available' })} />
        ) : (
          <>
            <TextInput value={note} onChangeText={setNote} placeholder={ti('ib_status_note')} placeholderTextColor="#8AA0A2" maxLength={120} accessibilityLabel={ti('ib_status_note')}
              style={{ height: 48, borderRadius: 14, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, fontFamily: F.regular, fontSize: 14, color: C.ink, textAlign: isRTL ? 'right' : 'left' }} />
            <T w="semibold" size={12.5} color={C.muted}>{ti('ib_status_away_for')}</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {([
                ['1h', ti('ib_status_1h'), () => new Date(Date.now() + 3600000)],
                ['4h', ti('ib_status_4h'), () => new Date(Date.now() + 4 * 3600000)],
                ['tomorrow', ti('ib_status_today'), tomorrow],
                ['manual', ti('ib_status_until_back'), () => null],
              ] as [string, string, () => Date | null][]).map(([key, label, until]) => (
                <Btn key={key} title={label} size="sm" variant="outline" loading={busy === key} onPress={() => void awayFor(key, until())} style={{ flexGrow: 1, flexBasis: '45%' }} />
              ))}
            </View>
          </>
        )}
      </SafeAreaView>
    </Modal>
  )
}
