// One AI phone bot call: recording, AI summary, what was agreed, transcript, callback task.
import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { fmtDuration, systemLine } from '@/lib/ops/logic'
import type { CallDetail } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { CardTitle, GateView, InfoRow, useRunner } from '@/components/CrmKit'
import { Guard } from '@/components/ops/OpsKit'
import { usePhone } from '@/lib/usePhone'

export default function CallScreen() {
  const o = useOpsT()
  return (
    <Screen>
      <Guard feature="allow_voice_bot" perm="voice_video" area={o('calls_title')}><CallBody /></Guard>
    </Screen>
  )
}

function CallBody() {
  const o = useOpsT()
  const { fmtDate, fmtTime } = useI18n()
  const { who: nameOf } = usePhone()
  const { allowed } = useFeatures()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const { id } = useLocalSearchParams<{ id: string }>()
  const d = useApi<CallDetail>(id ? `/api/voice/calls/${id}` : null, { pollMs: 10000 })
  const x = d.data?.call
  if (d.loading && !x) return <><TopBar title={o('call_title')} /><Loader /></>
  if (!d.data || !x) return <><TopBar title={o('call_title')} /><GateView error={d.error} area={o('calls_title')} onRetry={d.reload} /></>

  const who = nameOf(d.data.contact?.name, x.from_number, o('calls_hidden'))
  const canWrite = allowed('voice_video', 'edit')
  const task = d.data.task
  const play = async () => {
    // The signed recording link lasts 15 minutes: fetch a fresh one before opening it.
    try {
      const fresh = await api<CallDetail>(`/api/voice/calls/${x.id}`)
      const url = fresh.call.recording?.url
      if (url) await WebBrowser.openBrowserAsync(url)
      else toast(o('call_recording_pending'), 'error')
    } catch { toast(o('ops_error'), 'error') }
  }

  return (
    <>
      <TopBar title={who} subtitle={`${fmtDate(x.started_at)} · ${fmtTime(x.started_at)}`} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {x.outcome ? <Badge label={o(`calls_o_${x.outcome}` as OpsKey)} tone="brand" /> : null}
            {x.status === 'in_progress' ? <Badge label={o('calls_live')} tone="success" dot /> : x.status === 'failed' ? <Badge label={o('call_failed')} tone="danger" /> : null}
            {x.language ? <Badge label={x.language.toUpperCase()} /> : null}
          </View>
          <View>
            {x.from_number ? <InfoRow icon="call" label={o('call_from')} value={x.from_number} ltr /> : x.caller_phone ? <InfoRow icon="call" label={o('call_given_number')} value={x.caller_phone} ltr /> : null}
            {d.data.number ? <InfoRow icon="phone" label={o('call_line')} value={d.data.number.label || d.data.number.phone_number} /> : null}
            <InfoRow icon="clock" label={o('call_duration')} value={fmtDuration(x.duration_seconds)} ltr />
            {d.data.contact ? <InfoRow icon="user" label={o('call_customer')} value={nameOf(d.data.contact.name, d.data.contact.phone)} onPress={() => router.push(`/contact/${d.data!.contact!.id}`)} /> : null}
            {x.forwarded_to ? <InfoRow icon="forward" label={o('call_forwarded_to')} value={x.forwarded_to} ltr /> : null}
            <InfoRow icon="whatsapp" label={o('call_followup')} value={o(`call_fu_${x.followup_status}` as OpsKey)} valueColor={x.followup_status === 'failed' ? C.danger : undefined} last />
          </View>
          {x.recording ? <Btn title={o('call_play')} icon="play" variant="teal" size="md" onPress={() => void play()} accessibilityLabel={o('call_play')} />
            : x.recording_pending ? <T size={12.5} color={C.muted}>{o('call_recording_pending')}</T> : null}
          {x.followup_status === 'failed' && canWrite ? (
            <Btn title={o('call_retry_followup')} icon="refresh" variant="outline" size="md" loading={busy === 'retry'}
              onPress={() => void run('retry', () => api(`/api/voice/calls/${x.id}`, { method: 'POST', body: { action: 'retry_followup' } }), o('call_retry_done'), d.silentReload)} />
          ) : null}
        </Card>

        <Card style={{ gap: 6 }}>
          <CardTitle>{o('call_summary')}</CardTitle>
          <T size={14} color={x.summary ? C.ink : C.muted} selectable>{x.summary || (x.status === 'failed' ? o('call_failed') : x.processed_at ? o('call_summary_none') : o('call_summary_wait'))}</T>
          {x.agreed_list?.length ? (
            <View style={{ gap: 4, marginTop: 6 }}>
              <T w="semibold" size={13} color={C.muted}>{o('call_agreed')}</T>
              {x.agreed_list.map((a, i) => <T key={i} size={13.5}>{`• ${a}`}</T>)}
            </View>
          ) : null}
        </Card>

        {task || d.data.appointment || d.data.deal || d.data.order ? (
          <Card style={{ gap: 2 }}>
            <CardTitle>{o('call_linked')}</CardTitle>
            {task ? <InfoRow icon="tasks" label={o('calls_callback_task')} value={`${task.title} · ${o(task.status === 'done' ? 'call_task_done' : 'call_task_open')}`} onPress={() => router.push('/tasks')} /> : null}
            {d.data.appointment ? <InfoRow icon="calendar" label={o('call_appointment')} value={`${fmtDate(d.data.appointment.starts_at)} · ${fmtTime(d.data.appointment.starts_at)}`} onPress={() => router.push('/appointments')} /> : null}
            {d.data.deal ? <InfoRow icon="trend" label={o('call_deal')} value={d.data.deal.title} onPress={() => router.push(`/deals/${d.data!.deal!.id}`)} /> : null}
            {d.data.order ? <InfoRow icon="bag" label={o('call_order')} value={`#${d.data.order.number}`} onPress={() => router.push(`/orders/${d.data!.order!.id}`)} last /> : null}
            {task && task.status !== 'done' && allowed('crm', 'edit') ? (
              <Btn title={o('call_task_mark_done')} icon="check" variant="outline" size="md" style={{ marginTop: 10 }} loading={busy === 'task'}
                onPress={() => void run('task', () => api(`/api/crm/tasks/${task.id}`, { method: 'PATCH', body: { status: 'done' } }), o('call_task_done'), d.silentReload)} />
            ) : null}
          </Card>
        ) : null}

        <Card style={{ gap: 10 }}>
          <CardTitle>{o('call_transcript')}</CardTitle>
          {!x.transcript?.length ? <T size={13.5} color={C.muted}>{o('call_no_transcript')}</T> : x.transcript.map((l, i) => {
            if (l.role === 'system') return <T key={i} size={11.5} color={C.muted} style={{ textAlign: 'center' }}>{o(systemLine(l.text))}</T>
            const bot = l.role === 'bot'
            return (
              <View key={i} style={{ alignSelf: bot ? 'flex-start' : 'flex-end', maxWidth: '86%', gap: 2 }}>
                <T w="semibold" size={11} color={C.muted} style={{ alignSelf: bot ? 'flex-start' : 'flex-end' }}>{bot ? o('call_bot') : o('call_caller')}</T>
                <View style={[{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16 }, bot ? { backgroundColor: C.chip, borderBottomStartRadius: 5 } : { backgroundColor: C.deep2, borderBottomEndRadius: 5 }]}>
                  <T size={14} color={bot ? C.ink : '#FFFFFF'} selectable>{l.text}</T>
                </View>
                <Ltr size={10.5} color={C.faint} style={{ alignSelf: bot ? 'flex-start' : 'flex-end' }}>{fmtTime(l.at)}</Ltr>
              </View>
            )
          })}
        </Card>
      </ScrollView>
    </>
  )
}
