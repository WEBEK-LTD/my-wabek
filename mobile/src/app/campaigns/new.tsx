// A new campaign in four steps: who gets it, what they get, when, and a last look.
// POST /api/campaigns (the draft), then POST /api/campaigns/:id { action: 'start' } for "send now".
// A/B test, sending hours and the block editor stay on the web.
import React, { useEffect, useState } from 'react'
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import { router, Stack } from 'expo-router'
import { useI18n } from '@/i18n'
import { useWT, type WorkKey } from '@/i18n/work'
import { api, ApiError } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { scheduleIso } from '@/lib/growth/core'
import { pickDocument, pickMedia, TPL_FILES, uploadFile } from '@/lib/inbox/files'
import {
  audienceOf, campaignBody, carriesText, filled, isQr, mediaHeader, minutesFor, missing, openBlanks, startValues, templateVars,
  type CampaignTemplate, type Draft,
} from '@/lib/work/core'
import { C } from '@/lib/theme'
import { type DashboardStats, type Instance, instanceName } from '@/lib/types'
import { Btn, Empty, ErrorView, Field, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { ActionBar, GateView, InfoRow, SearchBox, useDebounced, usePrompt } from '@/components/CrmKit'
import { Guard, Notice, OptionChips, Panel, Sheet, useCanEdit } from '@/components/GrowthKit'
import { Icon } from '@/components/Icon'
import { Bubble, useStartText } from '@/components/work/Campaign'

type Step = 1 | 2 | 3 | 4
interface Segment { id: string; name: string; contact_count?: number | null }
interface Templates { templates: CampaignTemplate[]; default_template?: string | null; error?: string }

const EMPTY: Draft = {
  name: '', instanceId: '', audience: 'tags', segmentId: '', tags: '', mode: 'template', template: null, values: [], headerValue: '', buttons: [], media: '', text: '', when: 'now', date: '', time: '', delay: '3',
}

export default function NewCampaign() {
  const wt = useWT()
  const inst = useApi<{ instances: Instance[] }>('/api/whatsapp/instances')
  const numbers = (inst.data?.instances || []).filter(i => i.status === 'connected')
  const canEdit = useCanEdit('campaigns')
  if (!canEdit) return <Screen><TopBar title={wt('wk_cp_new')} /><Guard perm="campaigns" need="edit" area={wt('wk_cp_title')}>{null}</Guard></Screen>
  if (inst.data && numbers.length) return <Screen><Wizard numbers={numbers} /></Screen>
  return (
    <Screen>
      <TopBar title={wt('wk_cp_new')} />
      {inst.error && !inst.data ? <GateView error={inst.error} area={wt('wk_cp_title')} onRetry={inst.reload} /> : !inst.data ? <Loader />
        : <Empty icon="phone" title={wt('wk_nw_no_number')} subtitle={wt('wk_nw_no_number_sub')} action={{ label: wt('wk_nw_connect'), onPress: () => router.push('/numbers') }} />}
    </Screen>
  )
}

function Wizard({ numbers }: { numbers: Instance[] }) {
  const { fmtNumber, fmtDate, fmtTime } = useI18n()
  const wt = useWT()
  const toast = useToast()
  const errText = useErrorText()
  const startText = useStartText()
  const [prompt, ask] = usePrompt()
  const first = numbers.find(i => i.is_default) || numbers[0]
  const [step, setStep] = useState<Step>(1)
  const [d, setD] = useState<Draft>({ ...EMPTY, instanceId: first.id })
  const [busy, setBusy] = useState<'send' | 'draft' | null>(null)
  const set = (v: Partial<Draft>) => setD(cur => ({ ...cur, ...v }))
  const number = numbers.find(i => i.id === d.instanceId)
  const qr = isQr(number)

  const segments = useApi<{ segments: Segment[] }>('/api/segments')
  const known = useApi<{ variables: string[] }>('/api/campaigns/variables')
  const tpl = useApi<Templates>(qr ? null : '/api/whatsapp/templates', { query: { instance_id: d.instanceId } })
  const plan = useApi<{ features?: { max_messages_month?: number } }>('/api/billing/plan-features')
  const stats = useApi<DashboardStats>('/api/dashboard/stats')
  const count = useAudienceCount(d)

  const iso = d.when === 'later' ? scheduleIso(d.date, d.time) : null
  const when = (v: string) => `${fmtDate(v)} ${fmtTime(v)}`
  const text = !qr && d.mode === 'template' ? (d.template ? filled(d.template, d.values) : '') : d.text
  const blanks = known.data ? openBlanks(!qr && d.mode === 'template' ? [...d.values, d.headerValue, ...d.buttons] : [d.text], known.data.variables) : []
  const need = step === 4 ? null : missing(step, d, qr, iso) || (step === 2 && blanks.length ? 'blanks' : null)
  const [told, setTold] = useState(false)
  const touched = !!(d.name || d.tags || d.segmentId || d.template || d.text)
  const max = Number(plan.data?.features?.max_messages_month)
  const used = stats.data?.stats ? Number(stats.data.stats.messages_used_this_month ?? stats.data.stats.sent_this_month ?? 0) : null
  const left = max > 0 && used !== null && !stats.data?.restricted ? Math.max(0, max - used) : null

  const overLimit = left !== null && count.value !== null && count.value > left

  const go = (n: Step) => { setTold(false); setStep(n) }
  const back = async () => {
    if (busy) return
    if (step > 1) return go((step - 1) as Step)
    if (touched && !(await ask({ title: wt('wk_nw_leave'), message: wt('wk_nw_leave_sub'), noInput: true, confirm: wt('wk_nw_leave_yes'), destructive: true }))) return
    if (router.canGoBack()) router.back(); else router.replace('/campaigns')
  }
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const s = BackHandler.addEventListener('hardwareBackPress', () => { void back(); return true })
    return () => s.remove()
  })
  const next = () => {
    if (need) { setTold(true); return }
    go((step + 1) as Step)
  }

  const create = async (kind: 'send' | 'draft') => {
    if (d.when === 'later' && !iso) { toast(wt('wk_n_time'), 'error'); go(3); return }
    setBusy(kind)
    let id = ''
    try {
      const body = campaignBody(d, qr, kind === 'draft' ? null : iso)
      id = (await api<{ campaign: { id: string } }>('/api/campaigns', { method: 'POST', body })).campaign.id
    } catch (e) {
      toast(e instanceof ApiError && e.status === 403 && e.data.upgrade_required ? wt('wk_nw_plan') : errText(e), 'error')
      setBusy(null)
      return
    }
    try {
      if (kind === 'draft') toast(wt('wk_nw_drafted'))
      else if (iso) toast(wt('wk_nw_scheduled'))
      else {
        // The answer comes with the end of the first batch: a slow one is watched on the campaign's own screen.
        const asked = api<Record<string, unknown>>(`/api/campaigns/${id}`, { method: 'POST', body: { action: 'start' } })
        const answer = await Promise.race([asked, new Promise<null>(r => { setTimeout(() => r(null), 3500) })])
        if (answer) { const m = startText(answer); toast(m.text, m.ok ? 'ok' : 'error') } else { asked.catch(() => {}); toast(wt('wk_nw_started')) }
      }
    } catch {
      toast(wt('wk_nw_created_not_started'), 'error')
    }
    router.replace(`/campaigns/${id}`)
  }

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: false }} />
      <TopBar title={wt('wk_cp_new')} subtitle={`${wt('wk_nw_step', { n: fmtNumber(step) })} · ${wt(`wk_nw_${step}` as WorkKey)}`} onBack={() => void back()} />
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingBottom: 12 }}>
        {[1, 2, 3, 4].map(n => <View key={n} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: n <= step ? C.teal : C.line }} />)}
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView key={step} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14, paddingBottom: 28 }}>
          {step === 1 ? (
            <>
              <Panel>
                <Field label={wt('wk_nw_name')} value={d.name} onChangeText={name => set({ name })} placeholder={wt('wk_nw_name_ph')} hint={wt('wk_nw_name_hint')} maxLength={200} />
              </Panel>
              <Panel title={wt('wk_nw_number')}>
                <View style={{ gap: 8 }} accessibilityRole="radiogroup">
                  {numbers.map(i => (
                    <Choice key={i.id} on={i.id === d.instanceId} title={instanceName(i, '—')} sub={wt(isQr(i) ? 'wk_nw_qr' : 'wk_nw_cloud')}
                      onPress={() => { if (i.id !== d.instanceId) set({ instanceId: i.id, template: null, values: [], headerValue: '', buttons: [], media: '' }) }} />
                  ))}
                </View>
              </Panel>
              <Panel title={wt('wk_nw_who')}>
                <OptionChips value={d.audience} onChange={audience => set({ audience })} items={[{ key: 'tags', label: wt('wk_nw_a_tags') }, { key: 'segment', label: wt('wk_nw_a_segment') }, { key: 'all', label: wt('wk_nw_a_all') }]} />
                {d.audience === 'tags' ? <Field label={wt('wk_nw_tags')} value={d.tags} onChangeText={tags => set({ tags })} placeholder={wt('wk_nw_tags_ph')} hint={wt('wk_nw_tags_hint')} autoCapitalize="none" />
                  : d.audience === 'all' ? <T size={13} color={C.muted}>{wt('wk_nw_all_sub')}</T>
                    : segments.error && !segments.data ? <ErrorView message={errText(segments.error)} onRetry={segments.reload} /> : !segments.data ? <Loader />
                      : segments.data.segments.length ? (
                        <View style={{ gap: 8 }} accessibilityRole="radiogroup">
                          {segments.data.segments.map(s => <Choice key={s.id} on={s.id === d.segmentId} title={s.name} onPress={() => set({ segmentId: s.id })} />)}
                        </View>
                      ) : <T size={13} color={C.muted}>{wt('wk_nw_no_segments')}</T>}
                <CountLine count={count} />
                <T size={12} color={C.muted}>{wt('wk_nw_who_sub')}</T>
              </Panel>
            </>
          ) : step === 2 ? (
            <Message d={d} set={set} qr={qr} tpl={tpl} variables={known.data?.variables || []} />
          ) : step === 3 ? (
            <>
              <Panel title={wt('wk_nw_3')}>
                <View style={{ gap: 8 }} accessibilityRole="radiogroup">
                  <Choice on={d.when === 'now'} title={wt('wk_nw_now')} sub={wt('wk_nw_now_sub')} onPress={() => set({ when: 'now' })} />
                  <Choice on={d.when === 'later'} title={wt('wk_nw_later')} sub={wt('wk_nw_later_sub')} onPress={() => set({ when: 'later' })} />
                </View>
                {d.when === 'later' ? (
                  <>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      <View style={{ flex: 1.3 }}><Field label={wt('wk_nw_date')} value={d.date} onChangeText={date => set({ date })} ltr placeholder="YYYY-MM-DD" maxLength={10} /></View>
                      <View style={{ flex: 1 }}><Field label={wt('wk_nw_time')} value={d.time} onChangeText={time => set({ time })} ltr placeholder="HH:MM" maxLength={5} /></View>
                    </View>
                    {iso ? <T size={12.5} color={C.muted}>{wt('wk_nw_starts', { when: when(iso) })}</T> : null}
                  </>
                ) : null}
              </Panel>
              <Panel>
                <Field label={wt('wk_nw_delay')} value={d.delay} onChangeText={delay => set({ delay })} ltr keyboardType="number-pad" maxLength={2} hint={wt('wk_nw_delay_hint')} />
              </Panel>
            </>
          ) : (
            <>
              {count.value === 0 ? <Notice text={wt('wk_nw_nobody')} /> : null}
              {overLimit ? <Notice text={wt('wk_nw_limit', { left: fmtNumber(left || 0), max: fmtNumber(max) })} action={{ label: wt('wk_tm_plans'), onPress: () => router.push('/setup/plans') }} /> : null}
              <Panel title={d.name.trim()}>
                <View>
                  <InfoRow label={wt('wk_nw_count')} value={count.value === null ? '—' : fmtNumber(count.value)} />
                  <InfoRow label={wt('wk_cp_audience')} value={d.audience === 'all' ? wt('wk_cp_aud_all') : d.audience === 'tags' ? d.tags.trim() : segments.data?.segments.find(s => s.id === d.segmentId)?.name || '—'} />
                  <InfoRow label={wt('wk_cp_number')} value={instanceName(number, '—')} />
                  <InfoRow label={wt('wk_cp_kind')} value={!qr && d.mode === 'template' ? d.template?.name || '—' : wt('wk_cp_kind_text')} />
                  <InfoRow label={wt('wk_cp_when')} value={iso ? when(iso) : wt('wk_nw_now')} last={!count.value} />
                  {count.value ? <InfoRow label={wt('wk_cp_delay')} value={`${wt('wk_cp_delay_n', { n: fmtNumber(Number(d.delay)) })} · ${wt('wk_nw_takes', { n: fmtNumber(minutesFor(count.value, Number(d.delay))) })}`} last /> : null}
                </View>
              </Panel>
              <Panel title={wt('wk_nw_preview')}><Preview d={d} text={text} /></Panel>
              {iso ? null : <T size={12.5} color={C.muted} style={{ paddingHorizontal: 20 }}>{wt('wk_nw_after')}</T>}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
      {told && need ? <View style={{ paddingVertical: 8 }} accessibilityLiveRegion="polite"><Notice text={need === 'blanks' ? wt('wk_nw_blanks', { list: blanks.map(b => `{{${b}}}`).join(', ') }) : wt(`wk_n_${need}` as WorkKey)} /></View> : null}
      <ActionBar>
        {step < 4 ? <Btn title={wt('wk_nw_next')} variant="teal" size="md" style={{ flex: 1 }} onPress={next} /> : (
          <>
            <Btn title={wt('wk_nw_draft')} variant="outline" size="md" style={{ flex: 1 }} loading={busy === 'draft'} disabled={!!busy} onPress={() => void create('draft')} />
            <Btn title={wt(iso ? 'wk_nw_schedule' : 'wk_nw_send')} variant="teal" size="md" style={{ flex: 1 }} loading={busy === 'send'} disabled={!!busy || (!iso && count.value === 0)} onPress={() => void create('send')} />
          </>
        )}
      </ActionBar>
      {prompt}
    </>
  )
}

/** The exact number of recipients, from the filter the sender uses. */
function useAudienceCount(d: Draft) {
  const errText = useErrorText()
  const key = useDebounced(JSON.stringify(audienceOf(d) && { audience: d.audience, ...audienceOf(d) }), 500)
  const [s, setS] = useState<{ key: string; value: number | null; hidden: number; error: unknown }>({ key: 'null', value: null, hidden: 0, error: null })
  useEffect(() => {
    if (key === 'null') return
    let on = true
    api<{ count: number; hidden_numbers?: number }>('/api/campaigns/audience-count', { method: 'POST', body: JSON.parse(key) as Record<string, unknown> })
      .then(r => { if (on) setS({ key, value: r.count, hidden: r.hidden_numbers || 0, error: null }) }, e => { if (on) setS({ key, value: null, hidden: 0, error: e }) })
    return () => { on = false }
  }, [key])
  const ready = s.key === key && key !== 'null'
  return { value: ready ? s.value : null, hidden: ready ? s.hidden : 0, error: ready && s.error ? errText(s.error) : null, loading: !ready && key !== 'null', off: key === 'null' }
}

function CountLine({ count }: { count: ReturnType<typeof useAudienceCount> }) {
  const wt = useWT()
  const { fmtNumber } = useI18n()
  if (count.off) return null
  if (count.error) return <T size={13} color={C.danger}>{count.error}</T>
  return (
    <View style={{ gap: 3, padding: 12, borderRadius: 14, backgroundColor: C.bg }} accessibilityLiveRegion="polite">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T size={13} color={C.muted}>{wt('wk_nw_count')}</T>
        <Ltr w="bold" size={18}>{count.value === null ? '…' : fmtNumber(count.value)}</Ltr>
      </View>
      {count.hidden ? <T size={12} color={C.muted}>{wt('wk_nw_hidden', { n: fmtNumber(count.hidden) })}</T> : null}
    </View>
  )
}

function Choice({ on, title, sub, onPress }: { on: boolean; title: string; sub?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={sub ? `${title}, ${sub}` : title} onPress={onPress}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, borderWidth: on ? 1.5 : 1, borderColor: on ? C.teal : C.line, backgroundColor: on ? C.chip : C.surface }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T w="semibold" size={14} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{title}</T>
        {sub ? <T size={12} color={C.muted} numberOfLines={2}>{sub}</T> : null}
      </View>
      {on ? <Icon name="check" size={18} color={C.teal} /> : null}
    </Pressable>
  )
}

/** The message with an example customer. */
function Preview({ d, text }: { d: Draft; text: string }) {
  const wt = useWT()
  const show = (s: string) => s.replace(/\{\{\s*name\s*\}\}|\{name\}/gi, wt('wk_nw_sample')).replace(/\{\{\s*phone\s*\}\}|\{phone\}/gi, '+1 555 010 0200')
  const head = d.template?.headerText && d.mode === 'template' ? `${d.template.headerText.replace(/\{\{[^{}]*\}\}/g, d.headerValue || '…')}\n` : ''
  return <Bubble text={show(head + text)} file={d.media ? wt('wk_cp_file') : null} />
}

function Message({ d, set, qr, tpl, variables }: { d: Draft; set: (v: Partial<Draft>) => void; qr: boolean; tpl: ReturnType<typeof useApi<Templates>>; variables: string[] }) {
  const wt = useWT()
  const errText = useErrorText()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [uploading, setUploading] = useState(false)
  const [fileError, setFileError] = useState('')
  const useTpl = !qr && d.mode === 'template'
  const t = d.template
  const approved = (tpl.data?.templates || []).filter(x => x.status === 'APPROVED' && !x.unsupported)
  const carrier = approved.find(x => x.name === tpl.data?.default_template && carriesText(x.body))
  const kind = useTpl ? mediaHeader(t) : qr ? 'image' : null
  const text = q.trim().toLowerCase()

  const choose = async () => {
    if (!kind) return
    setUploading(true)
    setFileError('')
    try {
      const f = kind === 'document' ? await pickDocument('application/pdf') : await pickMedia([kind === 'image' ? 'images' : 'videos'])
      if (!f) return
      const { types, mb } = TPL_FILES[kind]
      if (!types.includes(f.mime)) return setFileError(wt('wk_nw_file_type'))
      if ((f.size || 0) > mb * 1024 * 1024) return setFileError(wt('wk_nw_file_size', { n: mb }))
      set({ media: (await uploadFile(f)).url })
    } catch (e) {
      setFileError(errText(e))
    } finally {
      setUploading(false)
    }
  }
  const setAt = (list: string[], i: number, v: string) => list.map((x, k) => (k === i ? v : x))
  const file = kind ? (
    <View style={{ gap: 6 }}>
      {qr ? <T w="semibold" size={13}>{wt('wk_nw_image')}</T> : null}
      {d.media ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Icon name="checkCircle" size={18} color={C.success} />
          <T size={13.5} style={{ flex: 1 }}>{wt('wk_nw_picked')}</T>
          <Btn title={wt('wk_nw_remove_file')} variant="outline" size="sm" onPress={() => set({ media: '' })} />
        </View>
      ) : <Btn title={wt(`wk_nw_pick_${kind}` as WorkKey)} variant="outline" size="sm" loading={uploading} onPress={() => void choose()} />}
      {fileError ? <T size={12.5} color={C.danger}>{fileError}</T> : null}
    </View>
  ) : null

  return (
    <>
      {qr ? null : (
        <Panel>
          <View style={{ gap: 8 }} accessibilityRole="radiogroup">
            <Choice on={d.mode === 'template'} title={wt('wk_nw_mode_tpl')} sub={wt('wk_nw_mode_tpl_sub')} onPress={() => set({ mode: 'template' })} />
            <Choice on={d.mode === 'text'} title={wt('wk_nw_mode_text')} sub={wt('wk_nw_mode_text_sub')} onPress={() => set({ mode: 'text' })} />
          </View>
        </Panel>
      )}
      {useTpl ? (
        <Panel title={t?.name}>
          {tpl.error || tpl.data?.error ? <ErrorView message={wt('wk_nw_tpl_err')} onRetry={tpl.reload} /> : !tpl.data ? <Loader />
            : !approved.length ? <Empty icon="template" title={wt('wk_nw_tpl_none')} subtitle={wt('wk_nw_tpl_none_sub')} />
              : <Btn title={wt(t ? 'wk_nw_tpl_change' : 'wk_nw_tpl')} variant={t ? 'outline' : 'teal'} size="sm" onPress={() => setOpen(true)} />}
          {t ? (
            <>
              {file}
              {t.headerVariableCount ? <Field label={wt('wk_nw_header')} value={d.headerValue} onChangeText={headerValue => set({ headerValue })} maxLength={60} /> : null}
              {templateVars(t).map((k, i) => <Field key={k} label={wt('wk_nw_value', { k })} value={d.values[i] || ''} onChangeText={v => set({ values: setAt(d.values, i, v) })} hint={i === 0 ? wt('wk_nw_value_hint') : undefined} maxLength={1024} />)}
              {(t.urlButtons || []).map((b, i) => <Field key={b.index} label={wt('wk_nw_button', { label: b.text })} value={d.buttons[i] || ''} onChangeText={v => set({ buttons: setAt(d.buttons, i, v) })} hint={b.url} ltr autoCapitalize="none" maxLength={2000} />)}
            </>
          ) : null}
        </Panel>
      ) : (
        <Panel>
          <Field label={wt('wk_nw_text')} value={d.text} onChangeText={v => set({ text: v })} multiline placeholder={wt('wk_nw_text_ph')} maxLength={4096} style={{ minHeight: 120, textAlignVertical: 'top' }} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <T size={12.5} color={C.muted}>{wt('wk_nw_insert')}</T>
            {[['name', wt('wk_nw_v_name')], ['phone', wt('wk_nw_v_phone')], ...variables.slice(0, 6).map(v => [v, v])].map(([k, label]) => (
              <Pressable key={k} accessibilityRole="button" accessibilityLabel={`${wt('wk_nw_insert')} ${label}`} hitSlop={4} onPress={() => set({ text: `${d.text}${d.text && !/\s$/.test(d.text) ? ' ' : ''}{{${k}}}` })}
                style={{ minHeight: 36, paddingHorizontal: 12, borderRadius: 11, justifyContent: 'center', backgroundColor: C.chip }}><T w="semibold" size={12.5} color={C.chipInk}>{label}</T></Pressable>
            ))}
          </View>
          {file}
          {!qr && tpl.data && !tpl.data.error ? <T size={12.5} color={carrier ? C.muted : C.warning}>{carrier ? wt('wk_nw_cloud_text', { name: carrier.name }) : wt('wk_nw_cloud_text_none')}</T> : null}
        </Panel>
      )}
      {(useTpl ? t : d.text.trim()) ? <Panel title={wt('wk_nw_preview')}><Preview d={d} text={useTpl && t ? filled(t, d.values) : d.text} /></Panel> : null}
      <Sheet visible={open} title={wt('wk_nw_tpl')} onClose={() => setOpen(false)}>
        {approved.length > 6 ? <SearchBox value={q} onChange={setQ} placeholder={wt('wk_nw_tpl_search')} /> : null}
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingBottom: 14 }}>
          {approved.filter(x => !text || `${x.name} ${x.body}`.toLowerCase().includes(text)).map(x => (
            <Choice key={`${x.name}|${x.language}`} on={x.name === t?.name && x.language === t?.language} title={`${x.name} · ${x.language}`} sub={x.body} onPress={() => { set(startValues(x)); setOpen(false) }} />
          ))}
        </ScrollView>
      </Sheet>
    </>
  )
}
