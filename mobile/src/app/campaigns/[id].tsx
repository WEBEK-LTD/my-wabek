// One campaign: start, pause, stop, duplicate, delete, and its report.
// /api/campaigns/:id (GET, POST { action }, DELETE) and /api/campaigns/:id/messages.
import React, { useState } from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useLogsT, type LogsKey } from '@/i18n/logs'
import { useWT, type WorkKey } from '@/i18n/work'
import { api } from '@/lib/api'
import { usePaged } from '@/lib/paged'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { usePhone } from '@/lib/usePhone'
import { CAMPAIGN_TONE, campaignActions, campaignFigures, campaignState, campaignTrouble, isActive, type Campaign } from '@/lib/work/core'
import { C } from '@/lib/theme'
import { type Instance, instanceName } from '@/lib/types'
import { Avatar, Btn, Chips, Empty, IconBtn, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { ActionBar, GateView, InfoRow, SearchBox, useDebounced, usePrompt, useRunner } from '@/components/CrmKit'
import { Guard, Notice, openWeb, Panel, Tiles, ToneBadge, useCanEdit } from '@/components/GrowthKit'
import { showOptions, type SheetItem } from '@/components/OptionsSheet'
import { Bubble, DeliveryBar, useStartText, useTroubleText } from '@/components/work/Campaign'

export default function CampaignScreen() {
  const wt = useWT()
  const { allowed } = useFeatures()
  if (allowed('campaigns')) return <Screen><Body /></Screen>
  return <Screen><TopBar title={wt('wk_cp_title')} /><Guard perm="campaigns" area={wt('wk_cp_title')}>{null}</Guard></Screen>
}

interface Summary { counts: Record<'total' | 'pending' | 'sent' | 'delivered' | 'read' | 'failed', number>; reasons: { reason: string | null; code: string | null; count: number; key?: string }[] }
interface Recipient { id: string; status: string | null; created_at: string; meta?: Record<string, unknown> | null; contact_id: string | null; contacts?: { name: string | null; phone: string | null } | null }
const PEOPLE = ['all', 'delivered', 'read', 'failed', 'pending'] as const
type People = (typeof PEOPLE)[number]
const PEOPLE_LABEL: Record<People, WorkKey> = { all: 'wk_cp_f_all', delivered: 'wk_cp_delivered', read: 'wk_cp_read', failed: 'wk_cp_failed', pending: 'wk_cp_waiting' }

function Body() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t, fmtNumber, fmtDate, fmtTime } = useI18n()
  const wt = useWT()
  const lt = useLogsT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const troubleText = useTroubleText()
  const startText = useStartText()
  const canEdit = useCanEdit('campaigns')
  const [live, setLive] = useState(false)
  const pollMs = live ? 5000 : 60000
  const d = useApi<{ campaign: Campaign; open_placeholders?: string[] }>(id ? `/api/campaigns/${id}` : null, { pollMs })
  const sum = useApi<Summary>(id ? `/api/campaigns/${id}/messages` : null, { query: { summary: 1 }, pollMs })
  const inst = useApi<{ instances: Instance[] }>('/api/whatsapp/instances')
  const [people, setPeople] = useState<People>('all')
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const list = usePaged<{ messages: Recipient[]; total: number }, Recipient>(id ? `/api/campaigns/${id}/messages` : null, { status: people, q }, { pick: r => r.messages, style: 'offset', size: 30, pollMs: live ? 8000 : undefined })
  const c = d.data?.campaign
  const active = !!c && isActive(c)
  if (active !== live) setLive(active)

  if (d.error && !d.data) return <><TopBar title={wt('wk_cp_title')} /><GateView error={d.error} area={wt('wk_cp_title')} onRetry={d.reload} /></>
  if (!c) return <><TopBar title={wt('wk_cp_title')} /><Loader /></>

  const f = campaignFigures(c)
  const can = campaignActions(c)
  const state = campaignState(c)
  const trouble = campaignTrouble(c)
  const blanks = d.data?.open_placeholders || []
  const when = (iso: string) => `${fmtDate(iso)} ${fmtTime(iso)}`
  const again = () => { void d.silentReload(); void sum.silentReload(); void list.silentReload() }
  const number = inst.data?.instances.find(i => i.id === c.instance_id)
  const filter = c.contact_filter || {}
  const audience = filter.tags?.length ? wt('wk_cp_aud_tags', { tags: filter.tags.join(', ') }) : filter.segment_id || filter.conditions?.length ? wt('wk_cp_aud_segment') : wt('wk_cp_aud_all')

  const start = async () => {
    const resume = c.status === 'paused'
    if (!resume && !(await ask({ title: wt('wk_cp_start_q'), message: wt('wk_cp_start_sub', { n: fmtNumber(f.total) }), noInput: true, confirm: wt('wk_cp_start') }))) return
    let answer: Record<string, unknown> | null = null
    // The answer comes with the end of the first batch: show that it is sending before that.
    const soon = setTimeout(again, 2000)
    const ok = await run('start', async () => { answer = await api<Record<string, unknown>>(`/api/campaigns/${c.id}`, { method: 'POST', body: { action: 'start' } }) }, undefined, again)
    clearTimeout(soon)
    if (ok) { const m = startText(answer); toast(m.text, m.ok ? 'ok' : 'error') }
  }
  const pause = () => void run('pause', () => api(`/api/campaigns/${c.id}`, { method: 'POST', body: { action: 'pause' } }), wt('wk_cp_paused'), again)
  const stop = async () => {
    if (await ask({ title: wt('wk_cp_stop_q'), message: wt('wk_cp_stop_sub'), noInput: true, confirm: wt('wk_cp_stop'), destructive: true })) await run('stop', () => api(`/api/campaigns/${c.id}`, { method: 'POST', body: { action: 'cancel' } }), wt('wk_cp_stopped'), again)
  }
  const copy = async () => {
    let copied = ''
    if (await run('copy', async () => { copied = (await api<{ campaign: { id: string } }>('/api/campaigns', { method: 'POST', body: { duplicate_of: c.id, name_suffix: wt('wk_cp_copy_suffix') } })).campaign.id }, wt('wk_cp_copied'))) router.replace(`/campaigns/${copied}`)
  }
  const remove = async () => {
    if (!(await ask({ title: wt('wk_cp_delete_q'), message: wt('wk_cp_delete_sub'), noInput: true, confirm: wt('wk_cp_delete'), destructive: true }))) return
    if (await run('delete', () => api(`/api/campaigns/${c.id}`, { method: 'DELETE' }), wt('wk_cp_deleted'))) { if (router.canGoBack()) router.back(); else router.replace('/campaigns') }
  }
  const menu = () => {
    const items: SheetItem[] = [
      { label: wt('wk_cp_copy'), run: () => void copy() },
      ...(can.stop ? [{ label: wt('wk_cp_stop'), run: () => void stop(), destructive: true }] : []),
      ...(can.remove ? [{ label: wt('wk_cp_delete'), run: () => void remove(), destructive: true }] : []),
    ]
    showOptions(c.name, items, t('cancel'))
  }
  /** What the notice can lead to: the numbers, the plans, or the page of the web. */
  const way = trouble === 'number_removed' || trouble === 'hold_open_placeholders' || trouble === 'hold_audience_required' ? { label: wt('wk_tm_open'), onPress: () => void openWeb(`/dashboard/campaigns/${c.id}`) }
    : trouble === 'wait_number' || trouble === 'hold_instance_disconnected' ? { label: wt('wk_nw_connect'), onPress: () => router.push('/numbers') }
      : trouble === 'hold_budget_cap' ? { label: wt('wk_tm_open'), onPress: () => void openWeb('/dashboard/messaging-costs') }
        : trouble === 'hold_plan_limit' ? { label: wt('wk_tm_plans'), onPress: () => router.push('/setup/plans') } : undefined
  const reasons = sum.data?.reasons || []

  const header = (
    <View style={{ gap: 14, paddingBottom: 12 }}>
      <View style={{ paddingHorizontal: 16, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <ToneBadge label={wt(`wk_cp_s_${state}` as WorkKey)} tone={CAMPAIGN_TONE[state] || 'neutral'} />
        {c.scheduled_at && c.status === 'scheduled' ? <T size={12.5} color={C.muted}>{when(c.scheduled_at)}</T> : active ? <T size={12.5} color={C.muted}>{wt('wk_cp_live')}</T> : null}
      </View>
      {troubleText(c) ? <Notice text={troubleText(c) || ''} action={way} /> : null}
      {blanks.length && trouble !== 'hold_open_placeholders' ? <Notice text={wt('wk_cp_blanks', { list: blanks.map(b => `{{${b}}}`).join(', ') })} action={{ label: wt('wk_tm_open'), onPress: () => void openWeb(`/dashboard/campaigns/${c.id}`) }} /> : null}
      {canEdit ? null : <Notice tone="info" icon="eye" text={wt('wk_cp_view_only')} />}
      {f.processed || active ? (
        <Panel title={wt('wk_cp_progress')} right={<Ltr w="semibold" size={14}>{`${fmtNumber(f.progress)}%`}</Ltr>}>
          <DeliveryBar c={c} height={10} />
          <T size={12.5} color={C.muted}>{wt('wk_cp_done_of', { done: fmtNumber(f.processed), total: fmtNumber(f.total) })}</T>
        </Panel>
      ) : null}
      <Tiles items={[
        { label: wt('wk_cp_target'), value: fmtNumber(f.total) },
        ...(f.processed ? [
          { label: wt('wk_cp_sent'), value: fmtNumber(f.sent), tone: 'brand' as const },
          { label: `${wt('wk_cp_delivered')} · ${fmtNumber(f.deliveredPct)}%`, value: fmtNumber(f.delivered), tone: 'success' as const },
          { label: `${wt('wk_cp_read')} · ${fmtNumber(f.readPct)}%`, value: fmtNumber(f.read), tone: 'success' as const },
          { label: wt('wk_cp_failed'), value: fmtNumber(f.failed), tone: f.failed ? 'danger' as const : 'ink' as const },
        ] : []),
      ]} />
      {reasons.length ? (
        <Panel title={wt('wk_cp_reasons')}>
          {reasons.slice(0, 5).map(r => (
            <View key={`${r.key}|${r.code}|${r.reason}`} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
              <T size={13} style={{ flex: 1 }}>{lt(`logs_r_${r.key || 'unknown'}` as LogsKey)}</T>
              <Ltr w="semibold" size={13} color={C.danger}>{fmtNumber(r.count)}</Ltr>
            </View>
          ))}
        </Panel>
      ) : null}
      <Panel title={wt('wk_cp_message')}>
        <Bubble text={c.message || ''} file={c.media_url ? wt('wk_cp_file') : null} />
      </Panel>
      <Panel title={wt('wk_cp_details')}>
        <View>
          <InfoRow label={wt('wk_cp_audience')} value={audience} />
          <InfoRow label={wt('wk_cp_number')} value={number ? instanceName(number, '—') : c.former_number?.display_name || '—'} />
          <InfoRow label={wt('wk_cp_kind')} value={c.template_name ? `${wt('wk_cp_kind_tpl')} · ${c.template_name}` : wt('wk_cp_kind_text')} />
          <InfoRow label={wt('wk_cp_when')} value={c.scheduled_at ? when(c.scheduled_at) : wt('wk_cp_when_now')} />
          <InfoRow label={wt('wk_cp_delay')} value={wt('wk_cp_delay_n', { n: fmtNumber(c.delay_seconds || 3) })} />
          {c.started_at ? <InfoRow label={wt('wk_cp_started_at')} value={when(c.started_at)} /> : null}
          {c.completed_at ? <InfoRow label={wt('wk_cp_ended_at')} value={when(c.completed_at)} /> : null}
          <InfoRow label={wt('wk_cp_created_at')} value={when(c.created_at)} last />
        </View>
        {canEdit && ['draft', 'scheduled'].includes(c.status) ? <T size={12} color={C.muted}>{wt('wk_cp_more_web')}</T> : null}
      </Panel>
      {f.processed || active || list.items.length || q || people !== 'all' ? (
        <View style={{ gap: 10 }}>
          <T w="bold" size={16} style={{ paddingHorizontal: 18 }} accessibilityRole="header">{wt('wk_cp_people')}</T>
          <Chips items={PEOPLE.map(k => ({ key: k, label: wt(PEOPLE_LABEL[k]) }))} value={people} onChange={setPeople} />
          <View style={{ paddingHorizontal: 16 }}><SearchBox value={search} onChange={setSearch} placeholder={wt('wk_cp_people_search')} /></View>
        </View>
      ) : null}
    </View>
  )

  return (
    <View style={{ flex: 1 }}>
      <TopBar title={c.name} subtitle={wt('wk_cp_recipients', { n: fmtNumber(f.total) })} right={canEdit ? <IconBtn name="more" label={wt('wk_cp_options')} size={40} onPress={menu} /> : undefined} />
      <FlatList
        data={list.items}
        keyExtractor={m => m.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 30 }}
        refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={() => { void d.refresh(); void sum.silentReload(); void list.refresh() }} tintColor={C.teal} />}
        ListHeaderComponent={header}
        onEndReachedThreshold={0.4}
        onEndReached={() => void list.loadMore()}
        renderItem={({ item }) => <Person m={item} />}
        ListEmptyComponent={!f.processed && !active && people === 'all' && !q ? undefined : list.loading ? <Loader /> : <Empty icon="users" title={wt(people === 'all' && !q ? 'wk_cp_people_empty' : 'wk_cp_people_none')} subtitle={people === 'all' && !q ? wt('wk_cp_people_sub') : undefined} />}
        ListFooterComponent={list.loadingMore ? <Loader /> : undefined}
      />
      {canEdit && (can.start || can.pause) ? (
        <ActionBar>
          {can.pause ? <Btn title={wt('wk_cp_pause')} variant="outline" size="md" style={{ flex: 1 }} loading={busy === 'pause'} onPress={pause} />
            : <Btn title={wt(c.status === 'paused' ? 'wk_cp_resume' : c.status === 'scheduled' ? 'wk_cp_start_now' : 'wk_cp_start')} variant="teal" size="md" style={{ flex: 1 }} disabled={blanks.length > 0} loading={busy === 'start'} onPress={() => void start()} />}
        </ActionBar>
      ) : null}
      {prompt}
    </View>
  )
}

const PERSON: Record<string, [WorkKey, string]> = {
  sent: ['wk_cp_sent', C.muted], delivered: ['wk_cp_delivered', C.success], read: ['wk_cp_read', C.teal], failed: ['wk_cp_failed', C.danger], pending: ['wk_cp_waiting', C.warning], waiting: ['wk_cp_waiting', C.warning],
}
function Person({ m }: { m: Recipient }) {
  const wt = useWT()
  const { fmtTime } = useI18n()
  const { who, phoneText } = usePhone()
  const name = who(m.contacts?.name, m.contacts?.phone)
  const [label, color] = PERSON[m.status || 'sent'] || PERSON.sent
  return (
    <Pressable disabled={!m.contact_id} accessibilityRole="button" accessibilityLabel={`${name}, ${wt(label)}`} onPress={() => router.push(`/contact/${m.contact_id}`)}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.lineSoft }, pressed && { opacity: 0.6 }]}>
      <Avatar name={name} size={36} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T w="medium" size={14} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{name}</T>
        <Ltr size={12} color={C.muted} style={{ alignSelf: 'flex-start' }}>{phoneText(m.contacts?.phone)}</Ltr>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <T w="semibold" size={12.5} color={color}>{wt(label)}</T>
        <T size={11.5} color={C.muted}>{fmtTime(m.created_at)}</T>
      </View>
    </Pressable>
  )
}
