// Team chat: channels and direct messages of the account's people (GET /api/team-chat/channels, polled like the web).
import React, { useState } from 'react'
import { Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { Modal } from '@/components/AppModal'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n } from '@/i18n'
import { useInboxT } from '@/i18n/inbox'
import { api, ApiError } from '@/lib/api'
import { useFeatures } from '@/lib/features'
import { useApi, useErrorText } from '@/lib/useApi'
import { channelTitle, rememberOverview, type TcChannel, type TcOverview, type TcPerson } from '@/lib/inbox/teamChat'
import { C } from '@/lib/theme'
import { Avatar, IconBtn, Loader, Screen, SectionTitle, T, TopBar, useToast } from '@/components/ui'
import { GateView, usePrompt } from '@/components/CrmKit'
import { PresencePill } from '@/components/inbox/Presence'

export default function TeamChat() {
  const { t, fmtRelative } = useI18n()
  const ti = useInboxT()
  const toast = useToast()
  const errText = useErrorText()
  const { can, ready } = useFeatures()
  const allowed = !ready || can({ feature: 'allow_team_chat', perm: 'inbox' })
  const r = useApi<TcOverview>(allowed ? '/api/team-chat/channels' : null, { pollMs: 15000 })
  const [picking, setPicking] = useState(false)
  const [prompt, ask] = usePrompt()
  if (r.data) rememberOverview(r.data)
  const people = r.data?.people || []
  const channels = (r.data?.channels || []).filter(c => c.kind === 'channel')
  const dms = (r.data?.channels || []).filter(c => c.kind === 'dm')

  const open = (c: TcChannel) => router.push({ pathname: '/team-chat/[id]', params: { id: c.id } })

  const openDm = async (p: TcPerson) => {
    setPicking(false)
    try {
      const res = await api<{ channel: TcChannel }>('/api/team-chat/channels', { method: 'POST', body: { kind: 'dm', member_id: p.id } })
      await r.silentReload()
      router.push({ pathname: '/team-chat/[id]', params: { id: res.channel.id } })
    } catch (e) {
      toast(errText(e), 'error')
    }
  }

  const newChannel = async () => {
    const v = await ask({ title: ti('ib_tc_new_channel'), placeholder: ti('ib_tc_channel_name'), required: true, confirm: t('save') })
    if (!v) return
    try {
      const res = await api<{ channel: TcChannel }>('/api/team-chat/channels', { method: 'POST', body: { kind: 'channel', name: v.text } })
      await r.silentReload()
      router.push({ pathname: '/team-chat/[id]', params: { id: res.channel.id } })
    } catch (e) {
      toast(e instanceof ApiError && e.code === 'duplicate_name' ? ti('ib_tc_duplicate') : errText(e), 'error')
    }
  }

  const row = (c: TcChannel, last: boolean) => {
    const dm = c.kind === 'dm'
    const person = dm ? people.find(p => p.id === c.other_id) : null
    const title = channelTitle(c, [...people, ...(r.data?.former || [])])
    return (
      <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={title} onPress={() => open(c)}
        style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.lineSoft }, pressed && { backgroundColor: C.surface2 }]}>
        {dm ? (
          <View>
            <Avatar name={title} size={40} />
            {person ? <View style={{ position: 'absolute', bottom: 0, end: 0, width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: C.surface, backgroundColor: person.status === 'away' ? C.warning : C.successDot }} /> : null}
          </View>
        ) : (
          <View style={{ width: 40, height: 40, borderRadius: 13, backgroundColor: C.chip, alignItems: 'center', justifyContent: 'center' }}>
            <T w="bold" size={18} color={C.chipInk}>#</T>
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w={c.unread ? 'bold' : 'semibold'} size={14.5} numberOfLines={1}>{title}</T>
          {c.topic ? <T size={12} color={C.muted} numberOfLines={1}>{c.topic}</T> : person?.status === 'away' ? <T size={12} color={C.warning}>{ti('ib_tc_away')}</T> : null}
        </View>
        {c.last_message_at ? <T size={11.5} color={C.muted}>{fmtRelative(c.last_message_at)}</T> : null}
        {c.unread ? (
          <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, backgroundColor: C.teal, alignItems: 'center', justifyContent: 'center' }}>
            <T w="bold" size={11} color="#FFFFFF" style={{ lineHeight: 15 }}>{String(c.unread)}</T>
          </View>
        ) : null}
      </Pressable>
    )
  }

  const others = people.filter(p => p.id !== r.data?.me)
  return (
    <Screen>
      <TopBar title={ti('ib_team_chat')} right={allowed ? <PresencePill /> : null} />
      {!allowed ? <GateView error={new ApiError(403, 'plan', { code: can({ feature: 'allow_team_chat' }) ? 'member_forbidden' : 'plan_feature' })} area={ti('ib_team_chat')} />
        : r.loading && !r.data ? <Loader />
          : r.error && !r.data ? <GateView error={r.error} area={ti('ib_team_chat')} onRetry={r.reload} />
            : (
              <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={r.refreshing} onRefresh={r.refresh} tintColor={C.teal} />}>
                <SectionTitle action={{ label: ti('ib_tc_new_channel'), onPress: () => void newChannel() }}>{ti('ib_tc_channels')}</SectionTitle>
                <View style={{ borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>
                  {channels.map((c, i) => row(c, i === channels.length - 1))}
                </View>
                <SectionTitle action={others.length ? { label: ti('ib_tc_new_dm'), onPress: () => setPicking(true) } : undefined}>{ti('ib_tc_direct')}</SectionTitle>
                {dms.length ? (
                  <View style={{ borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>
                    {dms.map((c, i) => row(c, i === dms.length - 1))}
                  </View>
                ) : null}
              </ScrollView>
            )}
      {picking ? (
        <Modal transparent animationType="slide" onRequestClose={() => setPicking(false)}>
          <Pressable accessibilityLabel={t('close')} onPress={() => setPicking(false)} style={{ flex: 1, backgroundColor: 'rgba(2,26,29,0.55)' }} />
          <SafeAreaView edges={['bottom']} style={{ maxHeight: '75%', backgroundColor: C.surface, borderTopLeftRadius: 30, borderTopRightRadius: 30, padding: 20, gap: 10 }}>
            <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: C.line }} />
            <T w="bold" size={18} accessibilityRole="header">{ti('ib_tc_pick_person')}</T>
            <ScrollView>
              {others.map(p => (
                <Pressable key={p.id} accessibilityRole="button" accessibilityLabel={p.name || ''} onPress={() => void openDm(p)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56 }}>
                  <Avatar name={p.name || '—'} size={38} />
                  <T w="semibold" size={14.5} style={{ flex: 1 }} numberOfLines={1}>{p.name || '—'}</T>
                  {p.status === 'away' ? <T size={12} color={C.warning}>{ti('ib_tc_away')}</T> : null}
                </Pressable>
              ))}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      ) : null}
      {prompt}
    </Screen>
  )
}
