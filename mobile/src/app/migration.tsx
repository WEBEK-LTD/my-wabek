import React, { useState } from 'react'
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import {
  CHECKLIST_KEYS, DATA_SIZES, MIGRATION_STEPS, RECORD_TYPES, SLOTS, SOURCE_CRMS, migrationCanCancel, migrationFormErrors, migrationPrice, migrationStep, type DataSize,
} from '@/lib/growth/core'
import type { MigrationProject } from '@/lib/growth/types'
import { Badge, Btn, Empty, Field, Loader, Screen, Segmented, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { GateView, TimelineItem, usePrompt, useRunner } from '@/components/CrmKit'
import { Guard, Notice, OptionChips, Panel, useCanEdit } from '@/components/GrowthKit'

interface Answer {
  allowed: boolean; enabled: boolean; annual: boolean; free_for_annual: boolean; prices: Partial<Record<DataSize, number>>
  quote: { currency: string }; limit: { max: number; open: number }; projects: MigrationProject[]
}

export default function Migration() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_migration')} subtitle={gt('gr_migration_sub')} />
      <Guard feature="allow_migration_service" perm="migration" area={gt('gr_migration')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const gt = useGT()
  const canEdit = useCanEdit('migration')
  const d = useApi<Answer>('/api/crm/migration')
  const [tab, setTab] = useState<'projects' | 'request'>('projects')
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_migration')} onRetry={d.reload} />
  if (!d.data) return <Loader />
  const a = d.data
  const full = a.limit.max >= 0 && a.limit.open >= a.limit.max
  const canRequest = canEdit && a.allowed && a.enabled && !full
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 40, gap: 14 }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />}>
      {!a.enabled ? <Notice text={gt('gr_mg_paused')} /> : full ? <Notice tone="info" text={gt('gr_mg_full')} /> : null}
      {canRequest ? (
        <View style={{ paddingHorizontal: 16 }}>
          <Segmented value={tab} onChange={setTab} items={[{ key: 'projects', label: gt('gr_mg_projects') }, { key: 'request', label: gt('gr_mg_request') }]} />
        </View>
      ) : null}
      {tab === 'request' && canRequest ? <RequestForm a={a} onDone={() => { setTab('projects'); void d.silentReload() }} />
        : a.projects.length === 0 ? <Empty icon="cloud" title={gt('gr_mg_none')} subtitle={gt('gr_mg_none_sub')} action={canRequest ? { label: gt('gr_mg_request'), onPress: () => setTab('request') } : undefined} />
          : a.projects.map(p => <ProjectCard key={p.id} p={p} canEdit={canEdit} onChanged={d.silentReload} />)}
    </ScrollView>
  )
}

function RequestForm({ a, onDone }: { a: Answer; onDone: () => void }) {
  const { lang } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const { me } = useAuth()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [f, setF] = useState({
    source_crm: '', source_other: '', data_size: '' as DataSize | '', record_types: ['contacts'] as string[],
    contact_name: me?.name || '', contact_email: (me as { email?: string } | null)?.email || '', contact_phone: '', company: '', preferred_date: '', preferred_slot: 'any', notes: '',
  })
  const [shown, setShown] = useState<string[]>([])
  const set = (patch: Partial<typeof f>) => setF(x => ({ ...x, ...patch }))
  const price = migrationPrice(a.prices, f.data_size || null, a.annual, a.free_for_annual, a.quote.currency)
  const err = (k: string) => (shown.includes(k) ? gt(`gr_mg_err_${k}` as GrowthKey) : null)
  const priceText = (s: DataSize) => {
    const p = migrationPrice(a.prices, s, a.annual, a.free_for_annual, a.quote.currency)
    return p.billing === 'paid' ? money(p.price, p.currency) : p.billing === 'quote' ? gt('gr_mg_quote') : gt('gr_mg_free')
  }

  const submit = async () => {
    const errors = migrationFormErrors(f)
    setShown(errors)
    if (errors.length) { toast(gt('gr_mg_check'), 'error'); return }
    await run('send', () => api('/api/crm/migration', { method: 'POST', body: { ...f, language: lang, company: f.company.trim() || null, notes: f.notes.trim() || null, preferred_date: f.preferred_date || null, contact_phone: f.contact_phone.trim() || null } }), gt('gr_mg_sent'), onDone)
  }
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ gap: 14 }}>
      <Panel title={gt('gr_mg_from')}>
        <OptionChips<string> value={f.source_crm} onChange={k => set({ source_crm: k })} items={SOURCE_CRMS.map(k => ({ key: k, label: gt(`gr_mgs_${k}` as GrowthKey) }))} />
        {err('source_crm') ? <T size={12.5} color={C.danger}>{err('source_crm')}</T> : null}
        {f.source_crm === 'other' ? <Field label={gt('gr_mg_other')} value={f.source_other} onChangeText={v => set({ source_other: v })} maxLength={80} error={err('source_other')} /> : null}
      </Panel>
      <Panel title={gt('gr_mg_size')}>
        {DATA_SIZES.map(s => (
          <Btn key={s} title={`${gt(`gr_mgz_${s}` as GrowthKey)} · ${priceText(s)}`} variant={f.data_size === s ? 'dark' : 'outline'} size="sm" onPress={() => set({ data_size: s })} />
        ))}
        {err('data_size') ? <T size={12.5} color={C.danger}>{err('data_size')}</T> : null}
        {f.data_size ? (
          <View style={{ padding: 12, borderRadius: 14, backgroundColor: C.chip, gap: 2 }}>
            <T w="bold" size={16} color={C.chipInk}>{price.billing === 'paid' ? money(price.price, price.currency) : price.billing === 'quote' ? gt('gr_mg_quote') : gt('gr_mg_free')}</T>
            <T size={12.5} color={C.chipInk}>{gt(`gr_mgb_${price.billing}` as GrowthKey)}</T>
          </View>
        ) : null}
      </Panel>
      <Panel title={gt('gr_mg_what')}>
        <OptionChips<string> multi value={f.record_types} onChange={k => set({ record_types: f.record_types.includes(k) ? f.record_types.filter(x => x !== k) : [...f.record_types, k] })}
          items={RECORD_TYPES.map(k => ({ key: k, label: gt(`gr_mgr_${k}` as GrowthKey) }))} />
        {err('record_types') ? <T size={12.5} color={C.danger}>{err('record_types')}</T> : null}
      </Panel>
      <Panel title={gt('gr_mg_contact')}>
        <Field label={gt('gr_mg_name')} value={f.contact_name} onChangeText={v => set({ contact_name: v })} maxLength={120} error={err('contact_name')} />
        <Field label={gt('gr_email_address')} value={f.contact_email} onChangeText={v => set({ contact_email: v })} keyboardType="email-address" autoCapitalize="none" ltr maxLength={200} error={err('contact_email')} />
        <Field label={gt('gr_mg_phone')} value={f.contact_phone} onChangeText={v => set({ contact_phone: v })} keyboardType="phone-pad" ltr maxLength={30} error={err('contact_phone')} />
        <Field label={gt('gr_mg_company')} value={f.company} onChangeText={v => set({ company: v })} maxLength={120} />
      </Panel>
      <Panel title={gt('gr_mg_when')}>
        <Field label={gt('gr_mg_date')} value={f.preferred_date} onChangeText={v => set({ preferred_date: v })} ltr placeholder="YYYY-MM-DD" maxLength={10} error={err('preferred_date')} />
        <OptionChips<string> value={f.preferred_slot} onChange={k => set({ preferred_slot: k })} items={SLOTS.map(k => ({ key: k, label: gt(`gr_mgt_${k}` as GrowthKey) }))} />
        <Field label={gt('gr_mg_notes')} value={f.notes} onChangeText={v => set({ notes: v })} multiline maxLength={2000} />
      </Panel>
      <View style={{ paddingHorizontal: 16 }}>
        <Btn title={gt('gr_mg_send')} variant="teal" size="md" loading={busy === 'send'} onPress={() => void submit()} />
      </View>
    </KeyboardAvoidingView>
  )
}

function ProjectCard({ p, canEdit, onChanged }: { p: MigrationProject; canEdit: boolean; onChanged: () => void }) {
  const { fmtDate, fmtRelative } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const step = migrationStep(p.status)
  const closed = p.status === 'done' || p.status === 'cancelled'
  const cancel = async () => {
    const r = await ask({ title: gt('gr_mg_cancel_title'), noInput: true, confirm: gt('gr_mg_cancel'), destructive: true })
    if (r) await run('cancel', () => api(`/api/crm/migration/${p.id}`, { method: 'POST', body: { action: 'cancel' } }), gt('gr_mg_cancelled'), onChanged)
  }
  const note = async () => {
    const r = await ask({ title: gt('gr_mg_note_title'), placeholder: gt('gr_mg_note_ph'), multiline: true, required: true, confirm: gt('gr_send') })
    if (r) await run('note', () => api(`/api/crm/migration/${p.id}`, { method: 'POST', body: { action: 'note', note: r.text } }), gt('gr_mg_note_sent'), onChanged)
  }
  const done = (p.checklist || []).filter(c => c.done).length
  return (
    <Panel title={`${gt(`gr_mgs_${p.source_crm}` as GrowthKey)}${p.source_other ? ` (${p.source_other})` : ''}`} right={<Badge label={gt(`gr_mgst_${p.status}` as GrowthKey)} tone={p.status === 'done' ? 'success' : p.status === 'cancelled' ? 'neutral' : 'brand'} dot />}>
      <T size={12.5} color={C.muted}>{[gt(`gr_mgz_${p.data_size}` as GrowthKey), p.billing === 'paid' ? money(p.price, p.currency) : gt(`gr_mgb_${p.billing}` as GrowthKey), fmtDate(p.created_at)].join(' · ')}</T>
      {step >= 0 ? (
        <View style={{ flexDirection: 'row', gap: 4 }} accessibilityLabel={gt(`gr_mgst_${p.status}` as GrowthKey)}>
          {MIGRATION_STEPS.map((s, i) => <View key={s} style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: i <= step ? C.teal : C.lineSoft }} />)}
        </View>
      ) : null}
      {p.checklist?.length ? (
        <View style={{ gap: 4 }}>
          <T w="semibold" size={13}>{gt('gr_mg_checklist', { n: done, total: p.checklist.length })}</T>
          {p.checklist.filter(c => (CHECKLIST_KEYS as readonly string[]).includes(c.key)).map(c => (
            <View key={c.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name={c.done ? 'checkCircle' : 'clock'} size={15} color={c.done ? C.success : C.faint} />
              <T size={13} color={c.done ? C.ink : C.muted}>{gt(`gr_mgc_${c.key}` as GrowthKey)}</T>
            </View>
          ))}
        </View>
      ) : null}
      {p.events?.length ? (
        <View style={{ marginTop: 4 }}>
          {p.events.slice(0, 6).map((e, i, arr) => (
            <TimelineItem key={e.id} icon={e.kind === 'note' ? 'note' : 'flag'} tone={e.actor === 'customer' ? 'neutral' : 'brand'}
              title={e.kind === 'status' && e.status ? gt(`gr_mgst_${e.status}` as GrowthKey) : e.actor === 'customer' ? gt('gr_mg_you_wrote') : gt('gr_mg_team_wrote')}
              when={fmtRelative(e.created_at)} body={e.note} last={i === arr.length - 1} />
          ))}
        </View>
      ) : null}
      {canEdit && !closed ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Btn title={gt('gr_mg_note')} icon="chat" variant="outline" size="sm" style={{ flex: 1 }} loading={busy === 'note'} onPress={() => void note()} />
          {migrationCanCancel(p.status) ? <Btn title={gt('gr_mg_cancel')} variant="dangerText" size="sm" style={{ flex: 1 }} loading={busy === 'cancel'} onPress={() => void cancel()} /> : null}
        </View>
      ) : null}
      {prompt}
    </Panel>
  )
}
