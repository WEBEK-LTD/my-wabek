import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { api } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { C, F } from '@/lib/theme'
import { STAGES, crmErrorKey, noteText, scoreBand, type CrmPerson, type CrmTask } from '@/lib/crm'
import { Avatar, Badge, Btn, Card, Empty, ErrorView, IconBtn, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { Icon, type IconName } from '@/components/Icon'
import { TaskItem, showOptions, useRemindMe } from '@/components/Crm'
import { ContactSalesBlock } from '@/components/ContactSalesBlock' // track M2
import { usePhone } from '@/lib/usePhone'

interface Profile {
  contact: { id: string; name: string | null; phone: string; email: string | null; lifecycle_stage: string; source: string | null; owner_id: string | null; lead_score: number; variables: Record<string, string> | null; opted_out: boolean; is_blocked: boolean; created_at: string }
  fields: { id: string; key: string; label: string; type: string; currency: string | null }[]
  people: CrmPerson[]
  me: string
  plan: { allow_lead_scoring: boolean }
  can: { edit: boolean; inbox: boolean }
  stats: { inbound: number; outbound: number; last_activity: string | null }
  open_tasks: CrmTask[]
  score: { score: number }
}
interface Ev {
  id: string; kind: string; at: string; direction?: string; text?: string | null
  campaign?: { name: string | null }; note?: { body: string; author: string | null }
  task?: { title: string }; lifecycle?: { from: string | null; to: string }; deal?: { title: string }; merged?: { name: string | null; phone: string | null }
  link?: { code: string | null; url: string | null }
}

const EV_ICON: Record<string, IconName> = {
  message: 'chat', campaign: 'send', store: 'building', link_click: 'link', note: 'note', task: 'tasks', task_done: 'check',
  lifecycle: 'flag', merge: 'users', deal: 'star', created: 'userPlus',
}

export default function ContactProfile() {
  const { t, fmtNumber, fmtDate, fmtTime } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const remindMe = useRemindMe()
  const { phoneText, who } = usePhone()
  const { id } = useLocalSearchParams<{ id: string }>()
  const p = useApi<Profile>(id ? `/api/crm/contacts/${id}` : null)
  const [events, setEvents] = useState<Ev[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [timelineError, setTimelineError] = useState<unknown>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)

  const errRef = useRef(errText)
  errRef.current = errText
  const loadTimeline = useCallback(async (before?: string | null) => {
    if (!id) return
    if (before) setLoadingMore(true)
    try {
      const r = await api<{ events: Ev[]; next_before: string | null; hidden: { messages: boolean } }>(`/api/crm/contacts/${id}/timeline`, { query: { before: before || undefined } })
      setEvents(prev => (before && prev ? [...prev, ...r.events] : r.events))
      setNext(r.next_before)
      setHidden(!!r.hidden?.messages)
      setTimelineError(null)
    } catch (e) {
      if (before) toast(errRef.current(e), 'error')
      else setTimelineError(e)
    } finally {
      setLoadingMore(false)
    }
  }, [id, toast])
  useEffect(() => { void loadTimeline() }, [loadTimeline])

  const reloadAll = () => { p.silentReload(); void loadTimeline() }
  const d = p.data
  const c = d?.contact
  const shownPhone = phoneText(c?.phone)
  const name = c?.name || shownPhone

  const changeStage = () => {
    if (!d?.can.edit || !c) return
    showOptions(t('stage_change'), STAGES.map(s => ({
      label: t(`stage_${s}` as Key),
      run: async () => {
        if (s === c.lifecycle_stage) return
        try { await api(`/api/crm/contacts/${c.id}`, { method: 'PATCH', body: { lifecycle_stage: s } }); toast(t('stage_changed')); reloadAll() } catch (e) { toast(errText(e), 'error') }
      },
    })), t('cancel'))
  }
  const mention = () => {
    if (!d) return
    showOptions(t('crm_mention'), d.people.filter(x => x.id !== d.me).map(x => ({
      label: x.name, run: () => setNote(n => `${n}${n && !/\s$/.test(n) ? ' ' : ''}@[${x.name.replace(/[[\]()]/g, '')}](${x.id}) `),
    })), t('cancel'))
  }
  const addNote = async () => {
    if (!note.trim() || !c) return
    setSaving(true)
    try { await api('/api/crm/notes', { method: 'POST', body: { contact_id: c.id, body: note.trim() } }); setNote(''); toast(t('crm_note_added')); void loadTimeline() } catch (e) { toast(errText(e), 'error') } finally { setSaving(false) }
  }

  if (p.loading && !d) return <Screen><TopBar title={t('customer_profile')} /><Loader /></Screen>
  if (!d || !c) {
    const k = p.error ? crmErrorKey(p.error) : null
    return (
      <Screen>
        <TopBar title={t('customer_profile')} />
        {p.error?.status === 404 ? <Empty icon="user" title={t('crm_not_found')} />
          : k === 'crm_plan_locked' ? <Empty icon="lock" title={t('crm_plan_locked')} action={{ label: t('crm_see_plans'), onPress: () => router.push('/setup/plans') }} />
            : <ErrorView message={k ? t(k) : errText(p.error)} onRetry={p.reload} />}
      </Screen>
    )
  }

  const owner = d.people.find(x => x.id === c.owner_id)
  const band = scoreBand(d.score.score)
  const vars = c.variables || {}
  const fieldRows = [
    ...d.fields.filter(f => vars[f.key]).map(f => ({ k: f.label, v: f.type === 'currency' && f.currency ? `${vars[f.key]} ${f.currency}` : f.type === 'date' ? fmtDate(`${vars[f.key]}T12:00:00`) : vars[f.key] })),
    ...Object.entries(vars).filter(([k, v]) => v && !d.fields.some(f => f.key === k)).map(([k, v]) => ({ k: `{${k}}`, v: String(v) })),
  ]

  const evTitle = (e: Ev): string => {
    switch (e.kind) {
      case 'message': return e.direction === 'outbound' ? t('ev_outbound') : t('ev_inbound')
      case 'campaign': return e.campaign?.name ? t('ev_campaign', { name: e.campaign.name }) : t('ev_campaign_deleted')
      case 'store': return t('ev_store')
      case 'link_click': return t('ev_link')
      case 'note': return e.note?.author ? `${t('ev_note')} · ${e.note.author}` : t('ev_note')
      case 'task': return t('ev_task')
      case 'task_done': return t('ev_task_done')
      case 'lifecycle': return t('ev_lifecycle')
      case 'merge': return t('ev_merge', { name: who(e.merged?.name, e.merged?.phone, '') })
      case 'deal': return t('ev_deal', { title: e.deal?.title || '' })
      default: return t('ev_created')
    }
  }
  const evBody = (e: Ev): string | null => {
    if (e.kind === 'note') return e.note ? noteText(e.note.body) : null
    if (e.kind === 'task' || e.kind === 'task_done') return e.task?.title || null
    if (e.kind === 'lifecycle' && e.lifecycle) return `${e.lifecycle.from ? `${t(`stage_${e.lifecycle.from}` as Key)} → ` : ''}${t(`stage_${e.lifecycle.to}` as Key)}`
    if (e.kind === 'link_click') return e.link?.url || null
    return e.text || null
  }

  return (
    <Screen>
      <TopBar title={name} subtitle={t('customer_profile')}
        right={d.can.edit ? <IconBtn name="alarm" label={t('remind_me')} size={40} onPress={() => remindMe({ contactId: c.id, contactName: name, onDone: reloadAll })} /> : undefined} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48 }} keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={p.refreshing} onRefresh={() => { p.refresh(); void loadTimeline() }} tintColor={C.teal} />}>
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <Avatar name={name} size={56} />
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <T w="bold" size={18} numberOfLines={1}>{name}</T>
              <Ltr size={13} color={C.muted}>{shownPhone}</Ltr>
              {c.email ? <Ltr size={12.5} color={C.muted} numberOfLines={1}>{c.email}</Ltr> : null}
            </View>
            {d.plan.allow_lead_scoring ? (
              <View accessibilityLabel={`${t('crm_score')} ${d.score.score}`} style={{ width: 56, height: 56, borderRadius: 28, borderWidth: 4, borderColor: band === 'hot' ? C.dangerDot : band === 'warm' ? '#E8A33D' : C.teal, alignItems: 'center', justifyContent: 'center' }}>
                <T w="bold" size={16}>{fmtNumber(d.score.score)}</T>
              </View>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('stage_change')} disabled={!d.can.edit} onPress={changeStage}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 10, backgroundColor: C.violetBg }}>
              <Icon name="flag" size={14} color={C.violet} />
              <T w="semibold" size={12.5} color={C.violet}>{t(`stage_${c.lifecycle_stage || 'lead'}` as Key)}</T>
              {d.can.edit ? <Icon name="chevron" size={12} color={C.violet} /> : null}
            </Pressable>
            {d.plan.allow_lead_scoring ? <Badge label={t(`band_${band}` as Key)} tone={band === 'hot' ? 'danger' : band === 'warm' ? 'warning' : 'neutral'} /> : null}
            {c.opted_out ? <Badge label={t('crm_unsubscribed')} tone="warning" /> : null}
          </View>
          <View style={{ marginTop: 14, gap: 8 }}>
            <Row label={t('crm_source')} value={c.source ? t(`src_${c.source}` as Key) : t('src_unknown')} />
            <Row label={t('crm_owner')} value={owner ? (owner.id === d.me ? t('you') : owner.name) : t('unassigned')} />
          </View>
        </Card>

        {/* ── Track M2 (sales): company, branch, RFM / churn, score details, sequence, journey, AI summary ── */}
        <ContactSalesBlock contact={c as unknown as Parameters<typeof ContactSalesBlock>[0]['contact']} canEdit={d.can.edit} />
        {/* ── end track M2 ── */}

        {fieldRows.length > 0 ? (
          <Card>
            <T w="bold" size={15} style={{ marginBottom: 10 }}>{t('crm_fields')}</T>
            <View style={{ gap: 8 }}>{fieldRows.map(r => <Row key={r.k} label={r.k} value={r.v} />)}</View>
          </Card>
        ) : null}

        <Card padded={false}>
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: 14, paddingBottom: 6 }}>
            <T w="bold" size={15} style={{ flex: 1 }}>{t('crm_open_tasks')}</T>
            {d.can.edit ? <Btn title={t('task_new')} icon="plus" size="sm" variant="ghost" onPress={() => router.push({ pathname: '/task-new', params: { contact_id: c.id, contact_name: name } })} /> : null}
          </View>
          {d.open_tasks.length === 0 ? <T size={13} color={C.muted} style={{ paddingHorizontal: 14, paddingBottom: 14 }}>{t('crm_no_open_tasks')}</T>
            : d.open_tasks.map((x, i) => <TaskItem key={x.id} task={{ ...x, assignee: d.people.find(pp => pp.id === x.assignee_id) || null }} me={d.me} onChanged={reloadAll} hideContact last={i === d.open_tasks.length - 1} />)}
        </Card>

        <Card>
          <T w="bold" size={15} style={{ marginBottom: 10 }}>{t('crm_activity')}</T>
          {d.can.edit ? (
            <View style={{ gap: 8, marginBottom: 14 }}>
              <TextInput value={note} onChangeText={setNote} placeholder={t('crm_note_ph')} placeholderTextColor="#8AA0A2" multiline maxLength={5000}
                accessibilityLabel={t('crm_note_ph')}
                style={{ minHeight: 76, borderRadius: 14, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg, padding: 12, fontFamily: F.regular, fontSize: 14, color: C.ink, textAlignVertical: 'top' }} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Icon name="lock" size={13} color={C.muted} />
                <T size={11.5} color={C.muted} style={{ flex: 1 }}>{t('crm_notes_private')}</T>
                <IconBtn name="users" label={t('crm_mention')} size={36} onPress={mention} />
                <Btn title={t('crm_note_add')} size="sm" variant="teal" loading={saving} disabled={!note.trim()} onPress={addNote} />
              </View>
            </View>
          ) : null}
          {hidden ? <T size={12} color={C.muted} style={{ marginBottom: 10 }}>{t('ev_hidden')}</T> : null}
          {timelineError && !events ? <ErrorView message={errText(timelineError)} onRetry={() => { setTimelineError(null); void loadTimeline() }} /> : events === null ? <Loader /> : events.length === 0 ? <T size={13} color={C.muted}>{t('crm_no_activity')}</T> : (
            <View style={{ gap: 14 }}>
              {events.map(e => {
                const body = evBody(e)
                return (
                  <View key={e.id} style={{ flexDirection: 'row', gap: 10 }}>
                    <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: e.kind === 'note' ? C.warningBg : e.kind === 'store' ? C.successBg : e.kind === 'campaign' || e.kind === 'lifecycle' ? C.violetBg : C.chip, alignItems: 'center', justifyContent: 'center' }}>
                      <Icon name={EV_ICON[e.kind] || 'sparkle'} size={15} color={e.kind === 'note' ? C.warning : e.kind === 'store' ? C.success : e.kind === 'campaign' || e.kind === 'lifecycle' ? C.violet : C.chipInk} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'baseline' }}>
                        <T w="semibold" size={13.5} style={{ flexShrink: 1 }} numberOfLines={1}>{evTitle(e)}</T>
                        <T size={11.5} color={C.muted}>{fmtDate(e.at, { day: 'numeric', month: 'short' })} · {fmtTime(e.at)}</T>
                      </View>
                      {body ? (
                        <View style={{ alignSelf: 'flex-start', maxWidth: '100%', borderRadius: 14, paddingHorizontal: 11, paddingVertical: 7, backgroundColor: e.kind === 'message' && e.direction === 'outbound' ? C.chip : C.bg }}>
                          <T size={13.5} numberOfLines={6}>{body}</T>
                        </View>
                      ) : null}
                    </View>
                  </View>
                )
              })}
              {next ? (
                <Pressable accessibilityRole="button" onPress={() => void loadTimeline(next)} disabled={loadingMore} style={{ alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 14 }}>
                  {loadingMore ? <ActivityIndicator color={C.teal} /> : <T w="semibold" size={13} color={C.brandInk}>{t('crm_load_more')}</T>}
                </Pressable>
              ) : null}
            </View>
          )}
        </Card>
      </ScrollView>
    </Screen>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <T size={13} color={C.muted}>{label}</T>
      <T w="medium" size={13.5} style={{ flexShrink: 1 }} numberOfLines={1}>{value}</T>
    </View>
  )
}
