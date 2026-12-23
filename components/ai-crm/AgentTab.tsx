// AI page → Sales agent: per-number configuration (status, review mode,
// brief, guardrails, qualification, capabilities, hand-off, working hours).
import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AdjustmentsHorizontalIcon, BoltIcon, CheckCircleIcon, ClockIcon, DevicePhoneMobileIcon, ExclamationTriangleIcon, HandRaisedIcon,
  ShieldCheckIcon, WrenchScrewdriverIcon, XMarkIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Field, Input, Select, Skeleton, Switch, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/ai-crm/agent'
import { timeZones } from '@/components/crm-automation/shared'
import { AiNotMigrated, AiPlanLock } from './shared'

type Key = keyof typeof messages.en
type Day = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat'
const DAYS: Day[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
type WH = Partial<Record<Day, { start: string; end: string }[]>>

interface Config {
  instance_id: string; enabled: boolean; review_mode: 'auto' | 'review' | 'actions_review'; business_brief: string | null
  allowed_topics: string[]; blocked_topics: string[]; max_discount_pct: number; confidence_threshold: number
  hours_mode: 'always' | 'within' | 'outside'; working_hours: WH; timezone: string
  qualify_enabled: boolean; qualify_fields: { budget?: string | null; need?: string | null; timeline?: string | null }
  can_book: boolean; can_send_products: boolean; can_send_quotes: boolean; can_payment_links: boolean; can_manage_deals: boolean
  pipeline_id: string | null; handoff_vip: boolean; handoff_negative: boolean; handoff_low_confidence: boolean
  handoff_assign_to: string | null; max_turns_per_day: number
}
interface AgentResp {
  access: { features: Record<string, boolean> }
  configs: Config[]
  instances: { id: string; display_name: string | null; phone_number: string | null; status: string }[]
  ai_settings: { instance_id: string; is_enabled: boolean }[]
  fields: { key: string; label: string }[]
  pipelines: { id: string; name: string }[]
  people: { id: string; name: string }[]
  modules: { book: boolean; products: boolean; quotes: boolean; payments: boolean; deals: boolean }
}

const browserZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } }
/** Every zone, and the chosen one when the browser knows it by another name. */
const zoneOptions = (current: string) => {
  const all = timeZones()
  return (all.includes(current) ? all : [current, ...all]).map(z => ({ value: z, label: z.replace(/_/g, ' ') }))
}

function defaults(instanceId: string): Config {
  const nine = [{ start: '09:00', end: '18:00' }]
  return {
    instance_id: instanceId, enabled: false, review_mode: 'review', business_brief: '', allowed_topics: [], blocked_topics: [],
    max_discount_pct: 0, confidence_threshold: 0.65, hours_mode: 'always', working_hours: { mon: nine, tue: nine, wed: nine, thu: nine, sun: nine },
    timezone: browserZone(), qualify_enabled: true, qualify_fields: {},
    can_book: false, can_send_products: false, can_send_quotes: false, can_payment_links: false, can_manage_deals: false,
    pipeline_id: null, handoff_vip: true, handoff_negative: true, handoff_low_confidence: true, handoff_assign_to: null, max_turns_per_day: 30,
  }
}

function TopicInput({ label, hint, placeholder, value, onChange, disabled }: { label: string; hint?: string; placeholder: string; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const { t } = useT(messages)
  const [draft, setDraft] = useState('')
  const add = () => {
    const parts = draft.split(/[,\u060C]/).map(x => x.trim().toLowerCase()).filter(Boolean)
    if (parts.length) onChange(Array.from(new Set([...value, ...parts])).slice(0, 30))
    setDraft('')
  }
  return (
    <Field label={label} hint={hint}>
      <div className={cn('flex min-h-[40px] flex-wrap items-center gap-1.5 rounded-btn border border-line bg-surface px-2 py-1.5', disabled && 'opacity-60')}>
        {value.map(v => (
          <span key={v} className="inline-flex items-center gap-1 rounded-full bg-chip px-2 py-0.5 text-xs font-medium text-chip-ink">
            <bdi>{v}</bdi>
            {!disabled && <button type="button" onClick={() => onChange(value.filter(x => x !== v))} aria-label={t('remove_topic', { topic: v })} className="rounded-full hover:text-ink"><XMarkIcon className="h-3.5 w-3.5" aria-hidden="true" /></button>}
          </span>
        ))}
        <input value={draft} disabled={disabled} onChange={e => setDraft(e.target.value)} placeholder={value.length ? '' : placeholder} dir="auto"
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() } else if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1)) }}
          onBlur={add} className="min-w-[8rem] flex-1 bg-transparent px-1 py-0.5 text-sm text-ink outline-none placeholder:text-muted" aria-label={label} />
      </div>
    </Field>
  )
}

export function AgentTab({ canEdit }: { canEdit: boolean }) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const q = useQuery<AgentResp>('ai-agent-config', () => axios.get('/api/ai-crm/agent').then(r => r.data), { retry: false })
  const [instanceId, setInstanceId] = useState('')
  const [cfg, setCfg] = useState<Config | null>(null)
  const d = q.data

  useEffect(() => { if (d && !instanceId && d.instances[0]) setInstanceId(d.instances[0].id) }, [d, instanceId])
  const saved = useMemo(() => d?.configs.find(c => c.instance_id === instanceId) || null, [d, instanceId])
  const initial = useMemo(() => {
    if (!instanceId) return null
    const base = defaults(instanceId)
    return saved ? { ...base, ...saved, business_brief: saved.business_brief || '', max_discount_pct: Number(saved.max_discount_pct), confidence_threshold: Number(saved.confidence_threshold) } : base
  }, [instanceId, saved])
  useEffect(() => { setCfg(initial) }, [initial])
  const dirty = !!cfg && cfg.instance_id === instanceId && JSON.stringify(cfg) !== JSON.stringify(initial)
  const [switchTo, setSwitchTo] = useState<string | null>(null)
  const zones = useMemo(() => zoneOptions(cfg?.timezone || 'UTC'), [cfg?.timezone])

  const save = useMutation(() => axios.put('/api/ai-crm/agent', cfg), {
    onSuccess: () => { toast.success(t('agent_saved')); qc.invalidateQueries('ai-agent-config') },
    onError: () => { toast.error(t('save_failed')) },
  })

  if (q.isLoading) return <div className="grid gap-4 xl:grid-cols-2"><Card><Skeleton lines={6} /></Card><Card><Skeleton lines={6} /></Card></div>
  if (q.isError) {
    const code = (q.error as { response?: { data?: { code?: string } } })?.response?.data?.code
    return code === 'not_migrated' ? <AiNotMigrated /> : <Card><LoadError title={t('load_failed')} onRetry={() => q.refetch()} /></Card>
  }
  if (!d) return null
  if (!d.access.features.agent) return <AiPlanLock title={t('agent_plan')} />
  if (!d.instances.length) return <EmptyState variant="card" icon={DevicePhoneMobileIcon} title={t('no_numbers')} description={t('no_numbers_desc')} action={<Button href="/dashboard/instances">{t('connect_number')}</Button>} />
  if (!cfg) return null

  const set = (p: Partial<Config>) => setCfg(c => (c ? { ...c, ...p } : c))
  const ro = !canEdit
  const aiOn = d.ai_settings.find(a => a.instance_id === instanceId)?.is_enabled
  const fieldOpts = [{ value: '', label: t('q_none') }, ...d.fields.map(f => ({ value: f.key, label: f.label }))]
  const caps: { k: keyof Config; mod: keyof AgentResp['modules']; label: Key; desc: Key }[] = [
    { k: 'can_book', mod: 'book', label: 'c_book', desc: 'c_book_desc' },
    { k: 'can_send_products', mod: 'products', label: 'c_products', desc: 'c_products_desc' },
    { k: 'can_send_quotes', mod: 'quotes', label: 'c_quotes', desc: 'c_quotes_desc' },
    { k: 'can_payment_links', mod: 'payments', label: 'c_payments', desc: 'c_payments_desc' },
    { k: 'can_manage_deals', mod: 'deals', label: 'c_deals', desc: 'c_deals_desc' },
  ]
  const day = (dd: Day) => cfg.working_hours[dd]?.[0] || null
  const setDay = (dd: Day, v: { start: string; end: string } | null) => set({ working_hours: { ...cfg.working_hours, [dd]: v ? [v] : [] } })

  return (
    <div className="space-y-4">
      <ConfirmDialog destructive open={!!switchTo} onClose={() => setSwitchTo(null)} onConfirm={() => { if (switchTo) setInstanceId(switchTo); setSwitchTo(null) }}
        title={t('discard_title')} description={t('discard_desc')} confirmLabel={t('discard')} />
      <Card>
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
          <Field label={t('number')}>
            <Select value={instanceId} onChange={e => (dirty ? setSwitchTo(e.target.value) : setInstanceId(e.target.value))}
              options={d.instances.map(i => ({ value: i.id, label: `${i.display_name || i.phone_number || i.id.slice(0, 8)}${d.configs.find(c => c.instance_id === i.id)?.enabled ? ' · ✓' : ''}` }))} />
          </Field>
          {canEdit && <Button icon={CheckCircleIcon} loading={save.isLoading} onClick={() => save.mutate()}>{t('save')}</Button>}
        </div>
        {!aiOn && (
          <div className="mt-4 flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning-bg px-4 py-3 sm:flex-row sm:items-center">
            <ExclamationTriangleIcon className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
            <div className="min-w-0 flex-1 text-sm"><p className="font-semibold text-ink">{t('ai_off_title')}</p><p className="text-body">{t('ai_off_desc')}</p></div>
            <Button size="sm" variant="secondary" href="/dashboard/ai">{t('ai_off_cta')}</Button>
          </div>
        )}
      </Card>

      {!canEdit && <p className="rounded-xl bg-surface-2 px-4 py-2.5 text-sm text-muted">{t('view_only')}</p>}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <Card>
            <CardHeader className="!p-0" title={t('agent_on')} icon={BoltIcon} action={<Switch checked={cfg.enabled} disabled={ro} onChange={v => set({ enabled: v })} aria-label={t('agent_on')} />} />
            <p className="mt-1 text-sm text-muted">{t('agent_on_desc')}</p>
            <Field label={t('review_mode')} className="mt-4">
              <Select disabled={ro} value={cfg.review_mode} onChange={e => set({ review_mode: e.target.value as Config['review_mode'] })}
                options={[{ value: 'review', label: t('rm_review') }, { value: 'actions_review', label: t('rm_actions_review') }, { value: 'auto', label: t('rm_auto') }]} />
            </Field>
            <Field label={t('brief')} hint={t('brief_hint')} className="mt-4">
              <Textarea rows={5} maxLength={4000} showCount disabled={ro} value={cfg.business_brief || ''} placeholder={t('brief_ph')} onChange={e => set({ business_brief: e.target.value })} dir="auto" />
            </Field>
          </Card>

          <Card>
            <CardHeader className="!p-0" title={t('guardrails')} icon={ShieldCheckIcon} />
            <div className="mt-4 space-y-4">
              <TopicInput label={t('allowed_topics')} hint={t('allowed_hint')} placeholder={t('allowed_ph')} value={cfg.allowed_topics} onChange={v => set({ allowed_topics: v })} disabled={ro} />
              <TopicInput label={t('blocked_topics')} placeholder={t('blocked_ph')} value={cfg.blocked_topics} onChange={v => set({ blocked_topics: v })} disabled={ro} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('max_discount')}>
                  <Input type="number" dir="ltr" min={0} max={90} step={1} disabled={ro} value={cfg.max_discount_pct} onChange={e => set({ max_discount_pct: Math.max(0, Math.min(90, Number(e.target.value) || 0)) })} />
                </Field>
                <Field label={`${t('confidence')} · ${Math.round(cfg.confidence_threshold * 100)}%`}>
                  <input type="range" min={30} max={95} step={5} disabled={ro} value={Math.round(cfg.confidence_threshold * 100)} onChange={e => set({ confidence_threshold: Number(e.target.value) / 100 })}
                    className="mt-2 w-full accent-[rgb(var(--brand-teal))]" aria-label={t('confidence')} />
                </Field>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader className="!p-0" title={t('qualify')} icon={AdjustmentsHorizontalIcon} action={<Switch checked={cfg.qualify_enabled} disabled={ro} onChange={v => set({ qualify_enabled: v })} aria-label={t('qualify')} />} />
            <p className="mt-1 text-sm text-muted">{t('qualify_desc')}</p>
            <div className={cn('mt-4 grid gap-3 sm:grid-cols-3', !cfg.qualify_enabled && 'opacity-50')}>
              {(['budget', 'need', 'timeline'] as const).map(r => (
                <Field key={r} label={t(`q_${r}` as Key)}>
                  <Select size="sm" disabled={ro || !cfg.qualify_enabled} value={cfg.qualify_fields[r] || ''} onChange={e => set({ qualify_fields: { ...cfg.qualify_fields, [r]: e.target.value || null } })} options={fieldOpts} />
                </Field>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">{t('q_fields_hint')} <a href="/dashboard/crm/settings" className="font-medium text-link hover:underline">{t('crm_settings')}</a></p>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader className="!p-0" title={t('capabilities')} icon={WrenchScrewdriverIcon} />
            <ul className="mt-3 divide-y divide-line-soft">
              {caps.map(c => {
                const available = d.modules[c.mod]
                return (
                  <li key={c.k} className="flex items-start justify-between gap-3 py-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">{t(c.label)}{!available && <Badge size="sm" tone="neutral">{t('module_off')}</Badge>}</p>
                      <p className="text-xs text-muted">{t(c.desc)}</p>
                    </div>
                    <Switch checked={!!cfg[c.k] && available} disabled={ro || !available} onChange={v => set({ [c.k]: v } as Partial<Config>)} aria-label={t(c.label)} />
                  </li>
                )
              })}
            </ul>
            {cfg.can_manage_deals && d.modules.deals && d.pipelines.length > 0 && (
              <Field label={t('pipeline')} className="mt-2">
                <Select size="sm" disabled={ro} value={cfg.pipeline_id || ''} onChange={e => set({ pipeline_id: e.target.value || null })}
                  options={[{ value: '', label: t('pipeline_default') }, ...d.pipelines.map(p => ({ value: p.id, label: p.name }))]} />
              </Field>
            )}
          </Card>

          <Card>
            <CardHeader className="!p-0" title={t('handoff')} icon={HandRaisedIcon} />
            <div className="mt-4 space-y-3">
              <Switch size="sm" checked={cfg.handoff_vip} disabled={ro} onChange={v => set({ handoff_vip: v })} label={t('h_vip')} />
              <Switch size="sm" checked={cfg.handoff_negative} disabled={ro} onChange={v => set({ handoff_negative: v })} label={t('h_negative')} />
              <Switch size="sm" checked={cfg.handoff_low_confidence} disabled={ro} onChange={v => set({ handoff_low_confidence: v })} label={t('h_low')} />
              <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">{t('h_always')}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('assign_to')}>
                  <Select size="sm" disabled={ro} value={cfg.handoff_assign_to || ''} onChange={e => set({ handoff_assign_to: e.target.value || null })}
                    options={[{ value: '', label: t('nobody') }, ...d.people.map(p => ({ value: p.id, label: p.name }))]} />
                </Field>
                <Field label={t('max_turns')}>
                  <Input size="sm" type="number" dir="ltr" min={1} max={500} disabled={ro} value={cfg.max_turns_per_day} onChange={e => set({ max_turns_per_day: Math.max(1, Math.min(500, parseInt(e.target.value) || 1)) })} />
                </Field>
              </div>
            </div>
          </Card>

          <Card>
            <CardHeader className="!p-0" title={t('hours')} icon={ClockIcon} />
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label={t('hours_mode')}>
                <Select size="sm" disabled={ro} value={cfg.hours_mode} onChange={e => set({ hours_mode: e.target.value as Config['hours_mode'] })}
                  options={[{ value: 'always', label: t('hm_always') }, { value: 'within', label: t('hm_within') }, { value: 'outside', label: t('hm_outside') }]} />
              </Field>
              <Field label={t('timezone')}>
                <Select size="sm" disabled={ro || cfg.hours_mode === 'always'} value={cfg.timezone} onChange={e => set({ timezone: e.target.value })}
                  options={zones} />
              </Field>
            </div>
            {cfg.hours_mode !== 'always' && (
              <ul className="mt-4 divide-y divide-line-soft rounded-xl border border-line-soft">
                {DAYS.map(dd => {
                  const v = day(dd)
                  return (
                    <li key={dd} className="flex flex-wrap items-center gap-3 px-3 py-2">
                      <Switch size="sm" className="w-36" checked={!!v} disabled={ro} onChange={on => setDay(dd, on ? { start: '09:00', end: '18:00' } : null)} label={t(`d_${dd}` as Key)} />
                      {v ? (
                        <div className="flex items-center gap-2">
                          <Input size="sm" type="time" dir="ltr" aria-label={`${t(`d_${dd}` as Key)} · ${t('from')}`} disabled={ro} value={v.start} onChange={e => setDay(dd, { ...v, start: e.target.value })} className="w-28" />
                          <span className="text-muted" aria-hidden="true">–</span>
                          <Input size="sm" type="time" dir="ltr" aria-label={`${t(`d_${dd}` as Key)} · ${t('to')}`} disabled={ro} value={v.end} onChange={e => setDay(dd, { ...v, end: e.target.value })} className="w-28" />
                        </div>
                      ) : <span className="text-sm text-muted">{t('closed')}</span>}
                    </li>
                  )
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
