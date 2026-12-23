import React, { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'
import { useInfiniteQuery, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowsRightLeftIcon, SignalIcon, BellAlertIcon, ClockIcon, PlusIcon, PencilIcon, TrashIcon, ArrowUpIcon, ArrowDownIcon,
  LockClosedIcon, InformationCircleIcon, StarIcon, BanknotesIcon, ChatBubbleBottomCenterTextIcon, MegaphoneIcon, GlobeAltIcon,
  LanguageIcon, TagIcon, ArrowDownTrayIcon, ListBulletIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { AvatarGroup, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm-automation/assignment'
import { BASIC_MATCH_TYPES, ROUTING_MATCH_TYPES, type BusinessHours, type RoutingMatchType } from '@/lib/crm-automation/logic'
import { CONTACT_SOURCES } from '@/lib/crm/core'
import {
  autoErrorText, autoRetry, DelayInput, defaultHours, errFields, HoursEditor, PeoplePicker, PersonName, PlanLocked,
  useAutoCanEdit, useAutomationMeta, useAutoT, SectionHead, type AutomationMeta,
} from '@/components/crm-automation/shared'

type K = keyof typeof dict.en
interface Settings {
  assign_enabled: boolean; assign_strategy: 'round_robin' | 'load'; assign_pool: string[]; assign_conversations: boolean; assign_deals: boolean
  respect_availability: boolean; respect_shifts: boolean; reassign_on_leave: boolean
  noreply_enabled: boolean; noreply_minutes: number; escalate_enabled: boolean; escalate_minutes: number; escalate_to: string | null
  noreply_business_hours: boolean; business_hours: BusinessHours | null
}
interface Route {
  id?: string; name: string; is_active: boolean; match_type: RoutingMatchType; match_config: Record<string, unknown>
  target_members: string[]; strategy: 'round_robin' | 'load'; set_priority: 'normal' | 'high' | 'urgent' | null; hit_count?: number; last_hit_at?: string | null
}
const MATCH_ICON: Record<RoutingMatchType, React.ElementType> = {
  vip: StarIcon, high_value: BanknotesIcon, keyword: ChatBubbleBottomCenterTextIcon, ad_source: MegaphoneIcon, country: GlobeAltIcon, language: LanguageIcon, source: ArrowDownTrayIcon, tag: TagIcon,
}
const LANGS = ['ar', 'en', 'fr', 'tr'] as const
const listText = (v: unknown) => (Array.isArray(v) ? (v as string[]).join(', ') : '')
const splitList = (s: string) => s.split(/[,\u060C\n]/).map(x => x.trim()).filter(Boolean)

function useSettings() {
  return useQuery<{ settings: Settings }>(['crm-automation', 'settings'], () => axios.get('/api/crm/automation/settings').then(r => r.data), { retry: autoRetry })
}

function SaveBar({ dirty, busy, onSave, onReset }: { dirty: boolean; busy: boolean; onSave: () => void; onReset: () => void }) {
  const { t: tc } = useAutoT()
  return (
    <div className="flex items-center justify-end gap-2 border-t border-line-soft px-5 py-3 sm:px-6">
      <Button variant="ghost" disabled={!dirty || busy} onClick={onReset}>{tc('cancel')}</Button>
      <Button loading={busy} disabled={!dirty} onClick={onSave}>{tc('save')}</Button>
    </div>
  )
}

function AssignTab({ meta, canEdit, settings }: { meta: AutomationMeta; canEdit: boolean; settings: Settings }) {
  const { t } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const [f, setF] = useState(settings)
  const [busy, setBusy] = useState(false)
  useEffect(() => setF(settings), [settings])
  const dirty = JSON.stringify(pick(f)) !== JSON.stringify(pick(settings))
  function pick(s: Settings) { return { a: s.assign_enabled, b: s.assign_strategy, c: s.assign_pool, d: s.assign_conversations, e: s.assign_deals, f: s.respect_availability, g: s.respect_shifts, h: s.reassign_on_leave } }
  const save = async () => {
    setBusy(true)
    try {
      await axios.put('/api/crm/automation/settings', { assign_enabled: f.assign_enabled, assign_strategy: f.assign_strategy, assign_pool: f.assign_pool, assign_conversations: f.assign_conversations, assign_deals: f.assign_deals, respect_availability: f.respect_availability, respect_shifts: f.respect_shifts, reassign_on_leave: f.reassign_on_leave })
      toast.success(t('saved')); qc.invalidateQueries(['crm-automation', 'settings'])
    } catch (e) { toast.error(autoErrorText(e, tc)) } finally { setBusy(false) }
  }
  if (!meta.plan.allow_lead_assignment) return <PlanLocked plan="starter" />
  const off = !canEdit || !f.assign_enabled
  return (
    <Card padding="none">
      <SectionHead icon={ArrowsRightLeftIcon} title={t('assign_title')} desc={t('assign_desc')} />
      <div className="flex flex-col gap-6 px-5 py-5 sm:px-6">
        <Switch checked={f.assign_enabled} disabled={!canEdit} onChange={v => setF({ ...f, assign_enabled: v })} label={t('assign_on')} />
        <fieldset disabled={off} className={cn('flex flex-col gap-6 transition-opacity', off && 'opacity-60')}>
          <div>
            <p className="mb-2 text-[13px] font-medium text-ink">{t('strategy')}</p>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t('strategy')}>
              {(['round_robin', 'load'] as const).map(s => (
                <button key={s} type="button" role="radio" aria-checked={f.assign_strategy === s} onClick={() => setF({ ...f, assign_strategy: s })}
                  className={cn('flex flex-col items-start rounded-card border px-4 py-3 text-start transition', f.assign_strategy === s ? 'border-brand-teal bg-chip/50 ring-1 ring-brand-teal' : 'border-line bg-surface hover:border-line-strong')}>
                  <span className="text-sm font-semibold text-ink">{t(`strat_${s}` as K)}</span>
                  <span className="text-xs text-muted">{t(`strat_${s}_desc` as K)}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 text-[13px] font-medium text-ink">{t('pool')}</p>
            <PeoplePicker people={meta.people} me={meta.me} value={f.assign_pool} onChange={ids => setF({ ...f, assign_pool: ids })} emptyLabel={t('pool_all')} />
            <p className="mt-2 text-xs text-muted">{t('skip_convs')} {t('skip_deals')}</p>
          </div>
          <div className="flex flex-col gap-3">
            <p className="text-[13px] font-medium text-ink">{t('applies')}</p>
            <Switch size="sm" checked={f.assign_conversations} onChange={v => setF({ ...f, assign_conversations: v })} label={t('apply_convs')} />
            <Switch size="sm" checked={f.assign_deals} onChange={v => setF({ ...f, assign_deals: v })} label={t('apply_deals')} />
          </div>
          <div className="flex flex-col gap-3 border-t border-line-soft pt-5">
            <Switch size="sm" checked={f.respect_availability} onChange={v => setF({ ...f, respect_availability: v })} label={t('respect_availability')} />
            <div className="flex items-start gap-2">
              <Switch size="sm" className="flex-1" checked={f.respect_shifts && meta.plan.allow_shifts} disabled={!meta.plan.allow_shifts} onChange={v => setF({ ...f, respect_shifts: v })} label={t('respect_shifts')} description={t('respect_shifts_desc')} />
              {!meta.plan.allow_shifts && <Badge size="sm" tone="violet" icon={LockClosedIcon}>{tc('plan_business')}</Badge>}
            </div>
            <Switch size="sm" checked={f.reassign_on_leave} onChange={v => setF({ ...f, reassign_on_leave: v })} label={t('reassign_leave')} description={t('reassign_leave_desc')} />
          </div>
          <p className="flex items-start gap-2 text-xs text-muted"><InformationCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('manual_note')}</p>
        </fieldset>
      </div>
      {canEdit && <SaveBar dirty={dirty} busy={busy} onSave={save} onReset={() => setF(settings)} />}
    </Card>
  )
}

function matchSummary(r: Route, t: (k: K, v?: Record<string, string | number>) => string, fmtNumber: (n: number) => string): string {
  const c = r.match_config || {}
  switch (r.match_type) {
    case 'high_value': return `${t('match_high_value_desc')} ${fmtNumber(Number(c.min_value) || 0)}`
    case 'keyword': return listText(c.keywords)
    case 'country': return listText(c.countries)
    case 'language': return (Array.isArray(c.languages) ? (c.languages as string[]) : []).map(l => t(`lang_${l}` as K)).join(', ')
    case 'source': return (Array.isArray(c.sources) ? (c.sources as string[]) : []).map(s => ((dict.en as Record<string, string>)[`src_${s}`] ? t(`src_${s}` as K) : s)).join(', ')
    case 'tag': return listText(c.tags)
    default: return t(`match_${r.match_type}_desc` as K)
  }
}

function RouteModal({ open, onClose, route, meta }: { open: boolean; onClose: () => void; route: Route | null; meta: AutomationMeta }) {
  const { t } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const blank: Route = { name: '', is_active: true, match_type: meta.plan.allow_routing_rules ? 'vip' : 'country', match_config: {}, target_members: [], strategy: 'round_robin', set_priority: null }
  const [r, setR] = useState<Route>(blank)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    const x = route || blank
    setR(x); setErr(null)
    const c = x.match_config || {}
    setText(listText(c.keywords || c.countries || c.tags || []))
  }, [open, route]) // eslint-disable-line react-hooks/exhaustive-deps
  const advanced = meta.plan.allow_routing_rules
  const config = (): Record<string, unknown> => {
    switch (r.match_type) {
      case 'high_value': return { min_value: Number(r.match_config.min_value) || 0 }
      case 'keyword': return { keywords: splitList(text) }
      case 'country': return { countries: splitList(text).map(x => x.toUpperCase()) }
      case 'tag': return { tags: splitList(text) }
      default: return r.match_config
    }
  }
  const save = async () => {
    setBusy(true); setErr(null)
    const body = { ...r, match_config: config(), set_priority: advanced ? r.set_priority : null }
    try {
      if (r.id) await axios.patch(`/api/crm/automation/routing/${r.id}`, body)
      else await axios.post('/api/crm/automation/routing', body)
      toast.success(r.id ? t('route_saved') : t('route_created')); qc.invalidateQueries(['crm-automation', 'routing']); onClose()
    } catch (e) {
      const fs = errFields(e)
      setErr(fs.some(x => x.field === 'target_members') ? t('err_targets') : fs.some(x => x.field === 'match_config') ? t('err_config') : autoErrorText(e, tc))
    } finally { setBusy(false) }
  }
  const toggleIn = (key: string, v: string) => {
    const cur = Array.isArray(r.match_config[key]) ? (r.match_config[key] as string[]) : []
    setR({ ...r, match_config: { ...r.match_config, [key]: cur.includes(v) ? cur.filter(x => x !== v) : [...cur, v] } })
  }
  return (
    <Modal open={open} onClose={onClose} size="lg" icon={SignalIcon} title={r.id ? t('edit_route') : t('new_route')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={busy} onClick={save}>{tc('save')}</Button></>}>
      <form className="flex flex-col gap-5" onSubmit={e => { e.preventDefault(); save() }}>
        <Field label={t('route_name')} required><Input dir="auto" autoFocus maxLength={120} placeholder={t('route_name_ph')} value={r.name} onChange={e => setR({ ...r, name: e.target.value })} /></Field>
        <div>
          <p className="mb-2 text-[13px] font-medium text-ink">{t('match')}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label={t('match')}>
            {ROUTING_MATCH_TYPES.map(m => {
              const lockedType = !advanced && !BASIC_MATCH_TYPES.includes(m)
              const I = MATCH_ICON[m]
              return (
                <button key={m} type="button" role="radio" aria-checked={r.match_type === m} disabled={lockedType}
                  onClick={() => { setR({ ...r, match_type: m, match_config: {} }); setText('') }}
                  className={cn('relative flex flex-col items-center gap-1 rounded-card border px-2 py-3 text-center text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
                    r.match_type === m ? 'border-brand-teal bg-chip/50 text-chip-ink ring-1 ring-brand-teal' : 'border-line bg-surface text-body hover:border-line-strong')}>
                  <I className="h-5 w-5" aria-hidden="true" />{t(`match_${m}` as K)}
                  {lockedType && <LockClosedIcon className="absolute end-1.5 top-1.5 h-3 w-3" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
          <p className="mt-2 text-xs text-muted">{t(`match_${r.match_type}_desc` as K)}</p>
        </div>
        {r.match_type === 'high_value' && <Field label={t('min_value')}><Input type="number" dir="ltr" min={0} value={String(r.match_config.min_value ?? '')} onChange={e => setR({ ...r, match_config: { min_value: e.target.value } })} /></Field>}
        {(r.match_type === 'keyword' || r.match_type === 'country' || r.match_type === 'tag') && (
          <Field label={t(r.match_type === 'keyword' ? 'keywords' : r.match_type === 'country' ? 'countries' : 'tags')} hint={t(r.match_type === 'country' ? 'countries_hint' : 'keywords_hint')}>
            <Textarea rows={2} dir={r.match_type === 'country' ? 'ltr' : 'auto'} value={text} onChange={e => setText(e.target.value)} />
          </Field>
        )}
        {r.match_type === 'language' && (
          <fieldset><legend className="mb-2 text-[13px] font-medium text-ink">{t('languages')}</legend>
            <div className="flex flex-wrap gap-2">{LANGS.map(l => {
              const on = ((r.match_config.languages as string[]) || []).includes(l)
              return <button key={l} type="button" aria-pressed={on} onClick={() => toggleIn('languages', l)} className={cn('rounded-full border px-3 py-1 text-[13px]', on ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line text-body')}>{t(`lang_${l}` as K)}</button>
            })}</div>
          </fieldset>
        )}
        {r.match_type === 'source' && (
          <fieldset><legend className="mb-2 text-[13px] font-medium text-ink">{t('sources')}</legend>
            <div className="flex flex-wrap gap-2">{CONTACT_SOURCES.map(s => {
              const on = ((r.match_config.sources as string[]) || []).includes(s)
              return <button key={s} type="button" aria-pressed={on} onClick={() => toggleIn('sources', s)} className={cn('rounded-full border px-3 py-1 text-[13px]', on ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line text-body')}>{t(`src_${s}` as K)}</button>
            })}</div>
          </fieldset>
        )}
        <div>
          <p className="mb-1 text-[13px] font-medium text-ink">{t('send_to')}</p>
          <p className="mb-2 text-xs text-muted">{t('send_to_hint')}</p>
          <PeoplePicker people={meta.people} me={meta.me} value={r.target_members} onChange={ids => setR({ ...r, target_members: ids })} />
          <p className="mt-2 text-xs text-muted">{t('skip_convs')}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('strategy')}>
            <Select size="sm" disabled={r.target_members.length < 2} value={r.strategy} onChange={e => setR({ ...r, strategy: e.target.value as Route['strategy'] })}
              options={[{ value: 'round_robin', label: t('strat_round_robin') }, { value: 'load', label: t('strat_load') }]} />
          </Field>
          <Field label={<span className="inline-flex items-center gap-2">{t('priority')}{!advanced && <Badge size="sm" tone="violet" icon={LockClosedIcon}>{t('pro_only')}</Badge>}</span>}>
            <Select size="sm" disabled={!advanced} value={r.set_priority || ''} onChange={e => setR({ ...r, set_priority: (e.target.value || null) as Route['set_priority'] })}
              options={[{ value: '', label: t('priority_keep') }, { value: 'high', label: tc('prio_high') }, { value: 'urgent', label: tc('prio_urgent') }]} />
          </Field>
        </div>
        <Switch checked={r.is_active} onChange={v => setR({ ...r, is_active: v })} label={tc('active')} />
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      </form>
    </Modal>
  )
}

function RoutingTab({ meta, canEdit }: { meta: AutomationMeta; canEdit: boolean }) {
  const { t, fmtNumber, fmtRelative } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const q = useQuery<{ rules: Route[] }>(['crm-automation', 'routing'], () => axios.get('/api/crm/automation/routing').then(r => r.data), { retry: autoRetry })
  const [editing, setEditing] = useState<Route | null>(null)
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState<Route | null>(null)
  const rules = q.data?.rules || []
  const allowed = meta.plan.allow_lead_assignment || meta.plan.allow_routing_rules
  const move = async (i: number, d: -1 | 1) => {
    const ids = rules.map(r => r.id!); const j = i + d
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    try { await axios.put('/api/crm/automation/routing', { order: ids }); qc.invalidateQueries(['crm-automation', 'routing']) } catch (e) { toast.error(autoErrorText(e, tc)) }
  }
  const toggle = async (r: Route, v: boolean) => {
    try { await axios.patch(`/api/crm/automation/routing/${r.id}`, { is_active: v }); qc.invalidateQueries(['crm-automation', 'routing']) } catch (e) { toast.error(autoErrorText(e, tc)) }
  }
  const remove = async () => {
    if (!deleting) return
    try { await axios.delete(`/api/crm/automation/routing/${deleting.id}`); toast.success(t('route_deleted')); qc.invalidateQueries(['crm-automation', 'routing']); setDeleting(null) } catch (e) { toast.error(autoErrorText(e, tc)) }
  }
  if (!allowed) return <PlanLocked plan="starter" />
  return (
    <Card padding="none">
      <SectionHead icon={SignalIcon} title={t('routing_title')} desc={t('routing_desc')}
        action={canEdit ? <Button size="sm" icon={PlusIcon} onClick={() => { setEditing(null); setOpen(true) }}>{t('new_route')}</Button> : undefined} />
      {!meta.plan.allow_routing_rules && <div className="mx-5 mt-4 sm:mx-6"><Notice tone="info" icon={LockClosedIcon} action={<Button size="sm" variant="secondary" href="/dashboard/billing">{tc('upgrade')}</Button>}>{t('advanced_locked')}</Notice></div>}
      {q.isLoading ? <div className="space-y-3 p-5 sm:p-6">{[0, 1].map(i => <Skeleton key={i} className="h-16" />)}</div>
        : q.isError ? <LoadError size="sm" title={t('load_failed')} description={autoErrorText(q.error, tc)} onRetry={() => q.refetch()} />
        : !rules.length ? <EmptyState size="sm" icon={SignalIcon} title={t('routing_empty')} description={t('routing_empty_desc')} />
        : (
          <ol className="mt-4 divide-y divide-line-soft border-t border-line-soft">
            {rules.map((r, i) => {
              const I = MATCH_ICON[r.match_type]
              const lockedType = !meta.plan.allow_routing_rules && !BASIC_MATCH_TYPES.includes(r.match_type)
              const people = meta.people.filter(p => r.target_members.includes(p.id))
              return (
                <li key={r.id} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4 sm:px-6', (!r.is_active || lockedType) && 'opacity-70')}>
                  <span className="w-5 text-center text-xs font-semibold text-muted tabular">{i + 1}</span>
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-chip text-chip-ink"><I className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="truncate text-sm font-semibold text-ink" dir="auto">{r.name}</p>
                    <p className="truncate text-xs text-muted" dir="auto">{t(`match_${r.match_type}` as K)} · {matchSummary(r, t, fmtNumber)}</p>
                  </div>
                  {people.length ? <AvatarGroup size="xs" max={4} people={people.map(p => ({ name: p.name, src: p.avatar_url }))} /> : <Badge size="sm" tone="warning">{t('route_nobody')}</Badge>}
                  {r.set_priority && r.set_priority !== 'normal' && <Badge size="sm" tone={r.set_priority === 'urgent' ? 'danger' : 'warning'}>{tc(`prio_${r.set_priority}` as 'prio_high')}</Badge>}
                  {lockedType && <Badge size="sm" tone="violet" icon={LockClosedIcon}>{t('pro_only')}</Badge>}
                  <span className="hidden text-xs text-muted tabular sm:inline">{t('hits', { n: fmtNumber(r.hit_count || 0) })}{r.last_hit_at ? ` · ${t('last_hit', { when: fmtRelative(r.last_hit_at) })}` : ''}</span>
                  {canEdit && (
                    <span className="flex items-center gap-1">
                      <Switch size="sm" checked={r.is_active} onChange={v => toggle(r, v)} label={<span className="sr-only">{r.name}</span>} />
                      <Button size="icon" variant="ghost" icon={ArrowUpIcon} aria-label={t('move_up')} disabled={i === 0} onClick={() => move(i, -1)} />
                      <Button size="icon" variant="ghost" icon={ArrowDownIcon} aria-label={t('move_down')} disabled={i === rules.length - 1} onClick={() => move(i, 1)} />
                      <Button size="icon" variant="ghost" icon={PencilIcon} aria-label={tc('edit')} onClick={() => { setEditing(r); setOpen(true) }} />
                      <Button size="icon" variant="ghost" icon={TrashIcon} aria-label={tc('delete')} onClick={() => setDeleting(r)} />
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      <RouteModal open={open} onClose={() => setOpen(false)} route={editing} meta={meta} />
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} destructive title={t('delete_route_title')}
        description={deleting ? t('delete_route_desc', { name: deleting.name }) : ''} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
    </Card>
  )
}

function NoReplyTab({ meta, canEdit, settings }: { meta: AutomationMeta; canEdit: boolean; settings: Settings }) {
  const { t } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const norm = (s: Settings) => ({ ...s, business_hours: s.business_hours || defaultHours() })
  const [f, setF] = useState(norm(settings))
  const [busy, setBusy] = useState(false)
  useEffect(() => setF(norm(settings)), [settings])
  const body = (s: Settings) => ({ noreply_enabled: s.noreply_enabled, noreply_minutes: s.noreply_minutes, escalate_enabled: s.escalate_enabled, escalate_minutes: s.escalate_minutes, escalate_to: s.escalate_to, noreply_business_hours: s.noreply_business_hours, business_hours: s.business_hours })
  const dirty = JSON.stringify(body(f)) !== JSON.stringify(body(norm(settings)))
  const save = async () => {
    setBusy(true)
    try { await axios.put('/api/crm/automation/settings', body(f)); toast.success(t('saved')); qc.invalidateQueries(['crm-automation', 'settings']) }
    catch (e) { toast.error(autoErrorText(e, tc)) } finally { setBusy(false) }
  }
  if (!meta.plan.allow_noreply_alerts) return <PlanLocked plan="starter" />
  const off = !canEdit || !f.noreply_enabled
  return (
    <Card padding="none">
      <SectionHead icon={BellAlertIcon} title={t('noreply_title')} desc={t('noreply_desc')} />
      <div className="flex flex-col gap-6 px-5 py-5 sm:px-6">
        <Switch checked={f.noreply_enabled} disabled={!canEdit} onChange={v => setF({ ...f, noreply_enabled: v })} label={t('noreply_on')} />
        <fieldset disabled={off} className={cn('flex flex-col gap-6', off && 'opacity-60')}>
          <div className="grid gap-5 lg:grid-cols-2">
            <div>
              <p className="mb-2 text-[13px] font-medium text-ink">{t('alert_after')}</p>
              <DelayInput minutes={f.noreply_minutes} allowZero={false} label={t('alert_after')} onChange={m => setF({ ...f, noreply_minutes: Math.min(10080, m) })} />
            </div>
            <div className="flex flex-col gap-3">
              <Switch size="sm" checked={f.escalate_enabled} onChange={v => setF({ ...f, escalate_enabled: v })} label={t('escalate_on')} />
              {f.escalate_enabled && <>
                <div>
                  <p className="mb-2 text-[13px] font-medium text-ink">{t('escalate_after')}</p>
                  <DelayInput minutes={f.escalate_minutes} allowZero={false} label={t('escalate_after')} onChange={m => setF({ ...f, escalate_minutes: Math.min(10080, m) })} />
                </div>
                <Field label={t('escalate_to')}>
                  <Select size="sm" value={f.escalate_to || ''} onChange={e => setF({ ...f, escalate_to: e.target.value || null })}
                    options={[{ value: '', label: t('escalate_owner') }, ...meta.people.filter(p => p.id !== meta.owner_id).map(p => ({ value: p.id, label: p.name }))]} />
                </Field>
              </>}
            </div>
          </div>
          <div className="flex flex-col gap-4 border-t border-line-soft pt-5">
            <Switch size="sm" checked={f.noreply_business_hours} onChange={v => setF({ ...f, noreply_business_hours: v })} label={t('business_hours')} description={t('business_hours_desc')} />
            {f.noreply_business_hours && f.business_hours && <HoursEditor idPrefix="noreply-hours" value={f.business_hours} disabled={off} onChange={h => setF({ ...f, business_hours: h })} />}
          </div>
          <p className="flex items-start gap-2 text-xs text-muted"><InformationCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('noreply_note')}</p>
        </fieldset>
      </div>
      {canEdit && <SaveBar dirty={dirty} busy={busy} onSave={save} onReset={() => setF(norm(settings))} />}
    </Card>
  )
}

interface LogItem { id: string; conversation_id: string | null; deal_id: string | null; contact_id: string | null; member_id: string | null; from_member_id: string | null; reason: string; rule_name: string | null; contact_label: string | null; deal_title: string | null; created_at: string }

function LogTab({ meta }: { meta: AutomationMeta }) {
  const { t, fmtRelative, fmtDateTime } = useT(dict)
  const { t: tc } = useAutoT()
  const q = useInfiniteQuery<{ items: LogItem[] }>(['crm-automation', 'assign-log'],
    ({ pageParam }) => axios.get('/api/crm/automation/assignments', { params: pageParam ? { before: pageParam } : {} }).then(r => r.data),
    { retry: autoRetry, getNextPageParam: last => (last.items.length === 50 ? last.items[last.items.length - 1].created_at : undefined) })
  const items = (q.data?.pages || []).flatMap(p => p.items)
  return (
    <Card padding="none">
      <SectionHead icon={ListBulletIcon} title={t('tab_log')} />
      {q.isLoading ? <div className="space-y-3 p-5 sm:p-6">{[0, 1, 2].map(i => <Skeleton key={i} className="h-10" />)}</div>
        : q.isError ? <LoadError size="sm" title={t('load_failed')} description={autoErrorText(q.error, tc)} onRetry={() => q.refetch()} />
        : !items.length ? <EmptyState size="sm" icon={ArrowsRightLeftIcon} title={t('log_empty')} description={t('log_empty_desc')} />
        : (
          <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
            {items.map(x => (
              <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 text-sm sm:px-6">
                <Badge size="sm" tone={x.deal_id && !x.conversation_id ? 'violet' : 'info'}>{x.deal_id && !x.conversation_id ? t('deal') : t('conversation')}</Badge>
                {x.deal_id && !x.conversation_id
                  ? <Link href={`/dashboard/crm/deals?deal=${x.deal_id}`} className="max-w-[220px] truncate font-medium text-ink hover:text-link" dir="auto">{x.deal_title || '—'}</Link>
                  : <Link href={x.contact_id ? `/dashboard/chat?contact=${x.contact_id}` : '/dashboard/chat'} className="max-w-[220px] truncate font-medium text-ink hover:text-link" dir="auto">{x.contact_label || '—'}</Link>}
                <span className="text-muted">{t('to_person')}</span>
                <PersonName id={x.member_id} people={meta.people} me={meta.me} />
                <span className="flex-1" />
                <span className="text-xs text-muted" dir="auto">{x.reason === 'rule' ? t('reason_rule', { rule: x.rule_name || '—' }) : t(`reason_${x.reason}` as K)}</span>
                <time className="text-xs text-muted" dateTime={x.created_at} title={fmtDateTime(x.created_at)}>{fmtRelative(x.created_at)}</time>
              </li>
            ))}
          </ul>
        )}
      {q.hasNextPage && <div className="p-4"><Button variant="secondary" size="sm" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>{tc('load_more')}</Button></div>}
    </Card>
  )
}

const TABS = ['assign', 'routing', 'noreply', 'log'] as const

export default function AssignmentPage() {
  const { t } = useT(dict)
  const { t: tc } = useAutoT()
  const router = useRouter()
  const meta = useAutomationMeta()
  const canEdit = useAutoCanEdit(meta.data)
  const settings = useSettings()
  const tab = (TABS as readonly string[]).includes(String(router.query.tab)) ? String(router.query.tab) : 'assign'
  const setTab = (id: string) => router.replace({ pathname: router.pathname, query: id === 'assign' ? {} : { tab: id } }, undefined, { shallow: true })
  const loading = meta.isLoading || settings.isLoading
  const error = meta.error || settings.error
  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('desc')}>
          <Tabs value={tab} onChange={setTab} tabs={[
            { id: 'assign', label: t('tab_assign'), icon: ArrowsRightLeftIcon },
            { id: 'routing', label: t('tab_routing'), icon: SignalIcon },
            { id: 'noreply', label: t('tab_noreply'), icon: ClockIcon },
            { id: 'log', label: t('tab_log'), icon: ListBulletIcon },
          ]} />
        </PageHeader>
        {!canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}
        {loading ? <Card className="space-y-4"><Skeleton className="h-6 w-1/3" /><Skeleton className="h-24" /><Skeleton className="h-24" /></Card>
          : error ? <Card><LoadError title={t('load_failed')} description={autoErrorText(error, tc)} onRetry={() => { meta.refetch(); settings.refetch() }} /></Card>
          : tab === 'routing' ? <RoutingTab meta={meta.data!} canEdit={canEdit} />
          : tab === 'noreply' ? <NoReplyTab meta={meta.data!} canEdit={canEdit} settings={settings.data!.settings} />
          : tab === 'log' ? <LogTab meta={meta.data!} />
          : <AssignTab meta={meta.data!} canEdit={canEdit} settings={settings.data!.settings} />}
      </div>
    </DashboardLayout>
  )
}
