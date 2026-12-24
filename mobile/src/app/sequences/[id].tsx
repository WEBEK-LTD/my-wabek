// One sequence: per-step stats, enrolments by status, stop an enrolment (PATCH /api/crm/automation/enrollments/:id {action:'stop'}).
import React, { useState } from 'react'
import { Pressable, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useMorePages } from '@/lib/paged'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { hasSalesKey, useSalesT, type SalesKey } from '@/i18n/sales'
import { Avatar, Badge, Btn, Card, Chips, T, useToast } from '@/components/ui'
import { CardTitle, TimelineItem, usePrompt, useRunner } from '@/components/CrmKit'
import { AreaScreen, durationText } from '@/components/SalesKit'
import { MoreButton } from '@/components/ops/OpsKit'
import type { IconName } from '@/components/Icon'
import { usePhone } from '@/lib/usePhone'

interface Step { id: string; position: number; delay_minutes: number; kind: 'text' | 'template' | 'media' | 'task'; config: Record<string, unknown>; stats: { sent?: number; failed?: number; skipped?: number; task?: number; replied?: number } }
interface Enr { id: string; contact_id: string; status: string; next_step: number | null; next_run_at: string | null; stop_reason: string | null; enrolled_by: string; enrolled_at: string; contact: { id: string; name: string | null; phone: string } | null }
type Status = 'active' | 'completed' | 'stopped' | 'failed'
const KIND_ICON: Record<string, IconName> = { text: 'chat', template: 'template', media: 'image', task: 'tasks' }

type Answer = { sequence: { name: string; description: string | null; is_active: boolean }; steps: Step[]; enrollments: Enr[]; next_before?: string | null }

export default function SequenceDetail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { fmtNumber, fmtRelative, fmtDate } = useI18n()
  const st = useSalesT()
  const { who } = usePhone()
  const toast = useToast()
  const { can } = useFeatures()
  const { run, busy } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const [status, setStatus] = useState<Status>('active')
  const r = useApi<Answer>(id ? `/api/crm/automation/sequences/${id}` : null, { query: { status } })
  const d = r.data
  const list = useMorePages<Answer>(`${id}:${status}`, d, last => (!r.loading && last.next_before ? api<Answer>(`/api/crm/automation/sequences/${id}`, { query: { status, before: last.next_before } }) : null))
  const people = list.all.flatMap(p => p.enrollments)
  const canEdit = can({ feature: 'allow_sequences', perm: 'crm_automation', need: 'edit' })

  const stop = async (e: Enr) => {
    const ok = await ask({ title: st('sq_stop_q'), message: who(e.contact?.name, e.contact?.phone, ''), confirm: st('sq_stop'), destructive: true, noInput: true })
    if (ok) void run(e.id, () => api(`/api/crm/automation/enrollments/${e.id}`, { method: 'PATCH', body: { action: 'stop' } }), st('sq_stopped'), r.silentReload)
  }
  const stepText = (s: Step) => {
    const c = s.config || {}
    return String(c.text || c.body || c.title || c.name || c.template_name || c.caption || '')
  }

  return (
    <AreaScreen title={d?.sequence.name || st('sq_title')} subtitle={d?.sequence.description || undefined} area={st('sq_title')}
      loading={r.loading && !d} error={!d ? r.error : null} onRetry={r.reload} refreshing={r.refreshing} onRefresh={() => { list.reset(); void r.refresh() }} footer={prompt}>
      {d ? (
        <>
          <Card>
            <CardTitle right={<Badge tone={d.sequence.is_active ? 'success' : 'neutral'} dot label={d.sequence.is_active ? st('au_active') : st('au_paused')} />}>{st('sq_steps_title')}</CardTitle>
            {d.steps.map((s, i) => (
              <TimelineItem key={s.id} icon={KIND_ICON[s.kind] || 'send'} tone={s.kind === 'task' ? 'warning' : 'brand'} last={i === d.steps.length - 1}
                title={`${st(`sq_kind_${s.kind}` as SalesKey)} · ${s.delay_minutes ? st('sq_after', { d: durationText(s.delay_minutes, st, fmtNumber) }) : st('sq_right_away')}`}
                when={[
                  s.stats.sent ? st('sq_s_sent', { n: fmtNumber(s.stats.sent) }) : '',
                  s.stats.replied ? st('sq_s_replied', { n: fmtNumber(s.stats.replied) }) : '',
                  s.stats.task ? st('sq_s_task', { n: fmtNumber(s.stats.task) }) : '',
                  s.stats.failed ? st('sq_s_failed', { n: fmtNumber(s.stats.failed) }) : '',
                  s.stats.skipped ? st('sq_s_skipped', { n: fmtNumber(s.stats.skipped) }) : '',
                ].filter(Boolean).join(' · ') || st('sq_s_none')}
                body={stepText(s) || null} />
            ))}
          </Card>
          <View style={{ marginHorizontal: -16 }}>
            <Chips<Status> value={status} onChange={setStatus} items={(['active', 'completed', 'stopped', 'failed'] as Status[]).map(k => ({ key: k, label: st(`sq_st_${k}` as SalesKey) }))} />
          </View>
          <Card padded={false}>
            {people.length === 0 ? <T size={13} color={C.muted} style={{ padding: 14 }}>{st('sq_enr_empty')}</T> : people.map((e, i) => {
              const name = who(e.contact?.name, e.contact?.phone)
              return (
                <View key={e.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderTopWidth: i ? 1 : 0, borderTopColor: C.lineSoft }}>
                  <Pressable accessibilityRole="button" accessibilityLabel={name} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }}
                    onPress={() => router.push({ pathname: '/contact/[id]', params: { id: e.contact_id } })}>
                    <Avatar name={name} size={36} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <T w="semibold" size={14} numberOfLines={1}>{name}</T>
                      <T size={11.5} color={C.muted} numberOfLines={1}>
                        {e.status === 'active' && e.next_run_at ? st('sq_next', { step: fmtNumber((e.next_step ?? 0) + 1), when: fmtDate(e.next_run_at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) })
                          : e.stop_reason ? st('sq_reason', { r: hasSalesKey(`sq_r_${e.stop_reason}`) ? st(`sq_r_${e.stop_reason}` as SalesKey) : e.stop_reason }) : st('sq_enrolled', { when: fmtRelative(e.enrolled_at) })}
                      </T>
                    </View>
                  </Pressable>
                  {e.status === 'active' && canEdit ? <Btn title={st('sq_stop')} size="sm" variant="outline" loading={busy === e.id} onPress={() => void stop(e)} /> : null}
                </View>
              )
            })}
          </Card>
          {list.all[list.all.length - 1]?.next_before ? <MoreButton onPress={() => void list.loadMore()} loading={list.loading} /> : null}
        </>
      ) : null}
    </AreaScreen>
  )
}
