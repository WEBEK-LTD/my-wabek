import React, { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useAuth } from '@/lib/auth'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { EMAIL_TONE, emailActions, emailRates, emailTrouble, scheduleIso } from '@/lib/growth/core'
import type { EmailCampaign } from '@/lib/growth/types'
import { Btn, Field, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { ActionBar, GateView, InfoRow, usePrompt, useRunner } from '@/components/CrmKit'
import { Guard, Notice, Panel, Sheet, Tiles, ToneBadge, openWeb, useCanEdit } from '@/components/GrowthKit'

export default function EmailCampaignScreen() {
  const gt = useGT()
  return (
    <Screen>
      <Guard feature="allow_email_marketing" perm="email_marketing" area={gt('gr_email')}><Body /></Guard>
    </Screen>
  )
}

const pad = (n: number) => String(n).padStart(2, '0')

function Body() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { fmtNumber, fmtDate, fmtTime } = useI18n()
  const gt = useGT()
  const { me } = useAuth()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const canEdit = useCanEdit('email_marketing')
  const [scheduling, setScheduling] = useState(false)
  const tomorrow = new Date(Date.now() + 86400000)
  const [date, setDate] = useState(`${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`)
  const [time, setTime] = useState('10:00')
  const d = useApi<{ campaign: EmailCampaign; stats: EmailCampaign['stats'] }>(id ? `/api/email-marketing/campaigns/${id}` : null)
  const c = d.data?.campaign

  if (d.error && !d.data) return <><TopBar title={gt('gr_email')} /><GateView error={d.error} area={gt('gr_email')} onRetry={d.reload} /></>
  if (!c || !d.data) return <><TopBar title={gt('gr_email')} /><Loader /></>
  const s = d.data.stats
  const r = emailRates(s)
  const can = emailActions(c.status)
  const action = (body: Record<string, unknown>, ok: string, key: string) => run(key, () => api(`/api/email-marketing/campaigns/${c.id}`, { method: 'POST', body }), ok, d.silentReload)

  const test = async () => {
    const res = await ask({ title: gt('gr_e_test_title'), message: gt('gr_e_test_sub'), placeholder: gt('gr_email_address'), initial: (me as { email?: string } | null)?.email || '', keyboardType: 'email-address', required: true, confirm: gt('gr_send') })
    if (res) await action({ action: 'test', email: res.text }, gt('gr_e_test_sent'), 'test')
  }
  const sendNow = async () => {
    const res = await ask({ title: gt('gr_e_send_title'), message: gt('gr_e_send_sub'), noInput: true, confirm: gt('gr_e_send_now') })
    if (res) await action({ action: 'send_now' }, gt('gr_e_queued'), 'send')
  }
  const schedule = async () => {
    const iso = scheduleIso(date, time)
    if (!iso) { toast(gt('gr_e_bad_time'), 'error'); return }
    const ok = await action({ action: 'schedule', scheduled_at: iso }, gt('gr_e_scheduled_toast', { when: `${fmtDate(iso)} ${fmtTime(iso)}` }), 'schedule')
    if (ok) setScheduling(false)
  }
  const cancel = async () => {
    const res = await ask({ title: gt('gr_e_cancel_title'), message: c.status === 'scheduled' ? gt('gr_e_cancel_sched_sub') : gt('gr_e_cancel_sub'), noInput: true, confirm: gt('gr_e_cancel'), destructive: true })
    if (res) await action({ action: 'cancel' }, gt('gr_e_cancelled'), 'cancel')
  }

  return (
    <View style={{ flex: 1 }}>
      <TopBar title={c.name} subtitle={c.subject || gt('gr_e_no_subject')} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24, gap: 14 }} refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
        <View style={{ paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <ToneBadge label={gt(`gr_es_${c.status}` as GrowthKey)} tone={EMAIL_TONE[c.status] || 'neutral'} />
          {c.scheduled_at && c.status === 'scheduled' ? <T size={12.5} color={C.muted}>{`${fmtDate(c.scheduled_at)} ${fmtTime(c.scheduled_at)}`}</T> : null}
        </View>
        {c.last_error ? <Notice tone={c.status === 'failed' ? 'danger' : 'warning'} text={gt(c.status === 'failed' ? 'gr_e_stopped' : 'gr_e_waiting', { reason: gt(`gr_ee_${emailTrouble(c.last_error)}`) })} /> : null}
        {s.total > 0 ? <Tiles items={[
          { label: gt('gr_e_recipients'), value: fmtNumber(s.total) },
          { label: gt('gr_e_delivered'), value: fmtNumber(r.delivered), tone: 'brand' },
          { label: gt('gr_e_open_rate'), value: r.openPct === null ? '—' : `${fmtNumber(r.openPct)}%`, tone: 'success' },
          { label: gt('gr_e_click_rate'), value: r.clickPct === null ? '—' : `${fmtNumber(r.clickPct)}%`, tone: 'success' },
          { label: gt('gr_e_bounced'), value: fmtNumber(s.bounced), tone: s.bounced ? 'warning' : 'ink' },
          { label: gt('gr_e_unsubscribed'), value: fmtNumber(s.unsubscribed), tone: s.unsubscribed ? 'warning' : 'ink' },
        ]} /> : null}
        <Panel title={gt('gr_e_details')}>
          <View>
            <InfoRow label={gt('gr_e_subject')} value={c.subject || '—'} />
            {c.preheader ? <InfoRow label={gt('gr_e_preheader')} value={c.preheader} /> : null}
            {c.from_name ? <InfoRow label={gt('gr_e_from')} value={c.from_name} /> : null}
            {s.queued ? <InfoRow label={gt('gr_e_queued_n')} value={fmtNumber(s.queued)} ltr /> : null}
            {s.failed ? <InfoRow label={gt('gr_e_failed_n')} value={fmtNumber(s.failed)} ltr valueColor={C.danger} /> : null}
            {c.completed_at ? <InfoRow label={gt('gr_e_completed')} value={fmtDate(c.completed_at)} /> : null}
            <InfoRow label={gt('gr_e_created')} value={fmtDate(c.created_at)} last />
          </View>
          <Btn title={gt('gr_e_edit_web')} icon="template" variant="outline" size="sm" onPress={() => void openWeb(`/dashboard/email-marketing/${c.id}`)} />
        </Panel>
      </ScrollView>
      {canEdit ? (
        <ActionBar>
          <Btn title={gt('gr_e_test')} variant="outline" size="md" style={{ flex: 1 }} loading={busy === 'test'} onPress={() => void test()} />
          {can.send ? <Btn title={gt('gr_e_schedule')} variant="outline" size="md" style={{ flex: 1.1 }} onPress={() => setScheduling(true)} /> : null}
          {can.send ? <Btn title={gt('gr_e_send_now')} variant="teal" size="md" style={{ flex: 1.2 }} loading={busy === 'send'} onPress={() => void sendNow()} />
            : can.cancel ? <Btn title={gt('gr_e_cancel')} variant="danger" size="md" style={{ flex: 1 }} loading={busy === 'cancel'} onPress={() => void cancel()} /> : null}
        </ActionBar>
      ) : null}
      <Sheet visible={scheduling} title={gt('gr_e_schedule')} onClose={() => setScheduling(false)}>
        <T size={13} color={C.muted}>{gt('gr_e_schedule_sub')}</T>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1.3 }}><Field label={gt('gr_date')} value={date} onChangeText={setDate} ltr placeholder="YYYY-MM-DD" maxLength={10} /></View>
          <View style={{ flex: 1 }}><Field label={gt('gr_time')} value={time} onChangeText={setTime} ltr placeholder="HH:MM" maxLength={5} /></View>
        </View>
        {c.status === 'scheduled' && c.scheduled_at ? <Ltr size={12} color={C.muted}>{`${fmtDate(c.scheduled_at)} ${fmtTime(c.scheduled_at)}`}</Ltr> : null}
        <Btn title={gt('gr_e_schedule')} variant="teal" size="md" style={{ marginBottom: 12 }} loading={busy === 'schedule'} onPress={() => void schedule()} />
      </Sheet>
      {prompt}
    </View>
  )
}
