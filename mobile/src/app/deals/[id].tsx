import React, { useState } from 'react'
import { RefreshControl, ScrollView, TextInput, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { useMoney } from '@/lib/money'
import { C, F } from '@/lib/theme'
import { STATUS_TONE, closeState, dateOnly, dealProbability, parseAmount, pickPipeline, stageProgress, weighted, type Deal, type DealActivity, type Pipeline } from '@/lib/deals'
import type { CrmPerson } from '@/lib/crm'
import { Badge, Btn, Card, DeepBg, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import type { IconName } from '@/components/Icon'
import { showOptions } from '@/components/Crm'
import { CardTitle, GateView, InfoRow, PillButton, TimelineItem, usePrompt, useRunner } from '@/components/CrmKit'
import { usePhone } from '@/lib/usePhone'

const EV_ICON: Record<string, IconName> = { created: 'sparkle', stage_changed: 'flag', value_changed: 'cash', status_changed: 'trophy', owner_changed: 'user', updated: 'doc', note: 'note' }

export default function DealScreen() {
  const { t, fmtDate, fmtTime, fmtNumber } = useI18n()
  const money = useMoney()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const { id } = useLocalSearchParams<{ id: string }>()
  const { who } = usePhone()
  const d = useApi<{ deal: Deal; activities: DealActivity[] }>(id ? `/api/crm/deals/${id}` : null)
  const pipes = useApi<{ pipelines: Pipeline[] }>('/api/crm/pipelines')
  const [note, setNote] = useState('')
  // People with view rights read the deal; every change would be refused.
  const canEdit = useFeatures().can({ feature: 'allow_crm', perm: 'crm', need: 'edit' })

  const deal = d.data?.deal
  if (d.loading && !deal) return <Screen><TopBar title={t('deal_title')} /><Loader /></Screen>
  if (!deal) return <Screen><TopBar title={t('deal_title')} /><GateView error={d.error} area={t('hub_deals')} onRetry={d.reload} notFound="deal_not_found" /></Screen>

  const pipeline = pickPipeline(pipes.data?.pipelines || [], deal.pipeline_id)
  const stages = pipeline?.id === deal.pipeline_id ? pipeline.stages || [] : []
  const stage = stages.find(s => s.id === deal.stage_id) || null
  const progress = stageProgress(stages, deal.stage_id)
  const open = deal.status === 'open'
  const close = open ? closeState(deal.expected_close_date) : null
  const contactName = deal.contact ? who(deal.contact.name, deal.contact.phone, '') : ''

  const put = (key: string, body: Record<string, unknown>, ok: Key) => run(key, () => api(`/api/crm/deals/${deal.id}`, { method: 'PUT', body }), t(ok), d.silentReload)

  const changeStage = () => showOptions(t('deal_move_to'), stages.filter(s => s.id !== deal.stage_id).map(s => ({
    label: s.name, run: () => void put('stage', { stage_id: s.id }, 'deal_stage_changed'),
  })), t('cancel'))

  const changeOwner = async () => {
    let people: CrmPerson[] = []
    let me = ''
    try { const r = await api<{ people: CrmPerson[]; me: string }>('/api/crm/people'); people = r.people; me = r.me } catch { /* the sheet still offers "unassigned" */ }
    showOptions(t('crm_owner'), [
      ...people.filter(p => p.id !== deal.owner_member_id).map(p => ({ label: p.id === me ? `${p.name} (${t('you')})` : p.name, run: () => void put('owner', { owner_member_id: p.id }, 'deal_owner_changed') })),
      ...(deal.owner_member_id ? [{ label: t('unassigned'), run: () => void put('owner', { owner_member_id: null }, 'deal_owner_changed') }] : []),
    ], t('cancel'))
  }

  const editValue = async () => {
    const r = await ask({ title: t('deal_value'), message: deal.currency, initial: String(deal.value || ''), keyboardType: 'decimal-pad', required: true, confirm: t('save'), placeholder: '0' })
    if (!r) return
    const n = parseAmount(r.text)
    if (n === null) { toast(t('deal_value_invalid'), 'error'); return }
    await put('value', { value: n }, 'deal_value_changed')
  }

  const markLost = async () => {
    const r = await ask({ title: t('deal_mark_lost'), message: t('deal_lost_reason_sub'), placeholder: t('deal_lost_reason_ph'), multiline: true, confirm: t('deal_mark_lost'), destructive: true })
    if (!r) return
    await put('lost', { status: 'lost', lost_reason: r.text || null }, 'deal_marked_lost')
  }

  const addNote = () => run('note', async () => { await api(`/api/crm/deals/${deal.id}/notes`, { method: 'POST', body: { body: note.trim() } }); setNote('') }, t('crm_note_added'), d.silentReload)

  const evTitle = (a: DealActivity): string => {
    const x = a.data || {}
    switch (a.type) {
      case 'created': return t('deal_ev_created')
      case 'stage_changed': return t('deal_ev_stage', { from: String(x.from_name || '—'), to: String(x.to_name || '—') })
      case 'value_changed': return t('deal_ev_value', { from: money(x.from as number, String(x.currency || deal.currency)), to: money(x.to as number, String(x.currency || deal.currency)) })
      case 'status_changed': return x.to === 'won' ? t('deal_ev_won') : x.to === 'lost' ? t('deal_ev_lost') : t('deal_ev_reopened')
      case 'owner_changed': return t('deal_ev_owner')
      case 'note': return t('ev_note')
      default: return t('deal_ev_updated')
    }
  }
  const evBody = (a: DealActivity) => (a.type === 'note' ? a.body : a.type === 'status_changed' && a.data?.lost_reason ? String(a.data.lost_reason) : null)
  const activities = d.data?.activities || []

  return (
    <Screen>
      <TopBar title={deal.title} subtitle={pipeline?.name} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48 }} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
        <DeepBg style={{ borderRadius: 26, padding: 18, gap: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Badge label={t(`deal_st_${deal.status}` as Key)} tone={deal.status === 'open' ? 'dark' : STATUS_TONE[deal.status]} dot />
            <View style={{ flex: 1 }} />
            {stage ? <T size={12} color={C.onDeepMuted}>{t('deal_probability_n', { n: fmtNumber(dealProbability(deal, stage)) })}</T> : null}
          </View>
          <View>
            <Ltr w="bold" size={34} color={C.onDeep} style={{ lineHeight: 44, alignSelf: 'flex-start' }} onPress={open && canEdit ? editValue : undefined}>{money(deal.value, deal.currency)}</Ltr>
            {open && stage ? <T size={12.5} color={C.onDeepMuted}>{t('deal_weighted_n', { v: money(weighted(deal, stage), deal.currency) })}</T> : null}
          </View>
          {stages.length ? (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 4 }}>
                {stages.map((s, i) => <View key={s.id} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i <= progress.index ? (stage?.color || C.green) : 'rgba(234,247,245,0.14)' }} />)}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: stage?.color || C.green }} />
                <T w="semibold" size={13} color={C.onDeep} style={{ flex: 1 }} numberOfLines={1}>{stage?.name || '—'}</T>
                <T size={12} color={C.onDeepMuted}>{t('deal_stage_of', { i: fmtNumber(progress.index + 1), n: fmtNumber(stages.length) })}</T>
              </View>
            </View>
          ) : null}
        </DeepBg>

        {open ? canEdit ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title={t('deal_mark_won')} icon="trophy" variant="teal" size="md" style={{ flex: 1 }} loading={busy === 'won'} onPress={() => void put('won', { status: 'won' }, 'deal_marked_won')} />
            <Btn title={t('deal_mark_lost')} icon="xCircle" variant="outline" size="md" style={{ flex: 1 }} loading={busy === 'lost'} onPress={() => void markLost()} />
          </View>
        ) : null : (
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <T w="semibold" size={14} style={{ flex: 1 }}>{deal.status === 'won' ? t('deal_won_on', { date: fmtDate(deal.closed_at) }) : t('deal_lost_on', { date: fmtDate(deal.closed_at) })}</T>
              {canEdit ? <Btn title={t('deal_reopen')} icon="refresh" size="sm" variant="outline" loading={busy === 'reopen'} onPress={() => void put('reopen', { status: 'open' }, 'deal_reopened')} /> : null}
            </View>
            {deal.status === 'lost' && deal.lost_reason ? <T size={13.5} color={C.muted}>{t('deal_lost_reason', { reason: deal.lost_reason })}</T> : null}
          </Card>
        )}

        <Card style={{ paddingVertical: 6 }}>
          <InfoRow icon="flag" label={t('deal_stage')} value={stage?.name || '—'} onPress={open && canEdit && stages.length > 1 ? changeStage : undefined} />
          <InfoRow icon="user" label={t('task_customer')} value={contactName || t('deal_no_customer')} onPress={deal.contact ? () => router.push(`/contact/${deal.contact!.id}`) : undefined} />
          <InfoRow icon="users" label={t('crm_owner')} value={deal.owner_member?.name || deal.owner_member?.email || t('unassigned')} onPress={canEdit ? () => void changeOwner() : undefined} />
          <InfoRow icon="cash" label={t('deal_value')} value={money(deal.value, deal.currency)} ltr onPress={open && canEdit ? () => void editValue() : undefined} />
          {deal.expected_close_date ? (
            <InfoRow icon="calendar" label={t('deal_close_date')} value={fmtDate(dateOnly(deal.expected_close_date))} valueColor={close === 'overdue' ? C.danger : close === 'soon' ? C.warning : undefined} />
          ) : null}
          <InfoRow icon="clock" label={t('deal_created')} value={fmtDate(deal.created_at)} last />
        </Card>

        {deal.notes ? (
          <Card>
            <CardTitle>{t('deal_notes')}</CardTitle>
            <T size={14} selectable>{deal.notes}</T>
          </Card>
        ) : null}

        <Card>
          <CardTitle>{t('crm_activity')}</CardTitle>
          {canEdit ? <View style={{ gap: 8, marginBottom: 16 }}>
            <TextInput value={note} onChangeText={setNote} placeholder={t('crm_note_ph')} placeholderTextColor="#8AA0A2" multiline maxLength={5000} accessibilityLabel={t('crm_note_ph')}
              style={{ minHeight: 70, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg, padding: 12, fontFamily: F.regular, fontSize: 14, color: C.ink, textAlignVertical: 'top' }} />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <T size={11.5} color={C.muted} style={{ flex: 1 }}>{t('crm_notes_private')}</T>
              <PillButton label={t('crm_note_add')} icon="note" tone="brand" disabled={!note.trim() || busy === 'note'} onPress={note.trim() ? () => void addNote() : undefined} />
            </View>
          </View> : null}
          {activities.length === 0 ? <T size={13} color={C.muted}>{t('crm_no_activity')}</T> : activities.map((a, i) => (
            <TimelineItem key={a.id} icon={EV_ICON[a.type] || 'sparkle'}
              tone={a.type === 'note' ? 'warning' : a.type === 'status_changed' ? (a.data?.to === 'won' ? 'success' : a.data?.to === 'lost' ? 'danger' : 'brand') : a.type === 'stage_changed' ? 'violet' : 'brand'}
              title={evTitle(a)} when={`${fmtDate(a.created_at, { day: 'numeric', month: 'short' })} · ${fmtTime(a.created_at)}${a.actor?.name ? ` · ${a.actor.name}` : ''}`}
              body={evBody(a)} last={i === activities.length - 1} />
          ))}
        </Card>
      </ScrollView>
      {prompt}
    </Screen>
  )
}
