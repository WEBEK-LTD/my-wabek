// Create / edit an automation rule (#29): trigger, conditions, actions.
import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery, useQueryClient } from 'react-query'
import { BoltIcon, PlusIcon, TrashIcon, ArrowUpIcon, ArrowDownIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Checkbox, Field, Input, Modal, Select, Switch, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import {
  ACTION_TYPES, actionFits, CONDITION_FIELDS, conditionFits, CONDITION_OPS, DEAL_TRIGGERS, LIFECYCLE_VALUES, RULE_TRIGGERS,
  type ActionType, type RuleAction, type RuleCondition, type RuleTrigger, type TriggerConfig,
} from '@/lib/crm-automation/logic'
import dict from '@/locales/dashboard/crm-automation/rules'
import { autoErrorText, errFields, personTargetOptions, useAutoT, type AutomationMeta } from './shared'
import { useDebounced } from '@/components/growth/shared'

type K = keyof typeof dict.en
export interface RuleDraft {
  id?: string; name: string; is_active: boolean; trigger: RuleTrigger; trigger_config: TriggerConfig
  conditions: RuleCondition[]; actions: Array<RuleAction & { secret?: string }>
}

export const emptyRule = (): RuleDraft => ({ name: '', is_active: true, trigger: 'deal_stage_entered', trigger_config: {}, conditions: [], actions: [{ type: 'create_task', title: '', priority: 'normal', due_in_hours: 24, assignee: 'deal_owner' }] })

const TRIGGER_GROUPS: Array<{ key: K; triggers: RuleTrigger[] }> = [
  { key: 'group_deals', triggers: ['deal_created', 'deal_stage_entered', 'deal_stage_exited', 'deal_won', 'deal_lost', 'deal_idle'] },
  { key: 'group_contacts', triggers: ['lifecycle_changed', 'tag_added'] },
  { key: 'group_follow_up', triggers: ['task_overdue', 'customer_no_reply'] },
]

const VALUE_OPS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'not_contains'])

function newAction(type: ActionType): RuleAction {
  switch (type) {
    case 'send_whatsapp': return { type, text: '' }
    case 'create_task': return { type, title: '', priority: 'normal', due_in_hours: 24, assignee: 'deal_owner' }
    case 'notify': return { type, message: '', channels: ['in_app', 'push'], assignee: 'deal_owner' }
    case 'change_owner': return { type, mode: 'round_robin' }
    case 'set_lifecycle': return { type, lifecycle: 'customer' }
    default: return { type } as RuleAction
  }
}

export function RuleEditor({ open, onClose, draft, meta }: { open: boolean; onClose: () => void; draft: RuleDraft | null; meta: AutomationMeta }) {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const [r, setR] = useState<RuleDraft>(emptyRule())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [bad, setBad] = useState<Set<string>>(new Set())
  const [removed, setRemoved] = useState('')
  const [includeStuck, setIncludeStuck] = useState(false)
  useEffect(() => {
    if (!open) return
    setR(draft ? JSON.parse(JSON.stringify(draft)) : emptyRule()); setErr(null); setBad(new Set()); setRemoved('')
    setIncludeStuck(!!draft?.trigger_config.from && Date.parse(draft.trigger_config.from) === 0)
  }, [open, draft])

  // "A deal stays too long in a stage": how many are already there, and should the rule run for them?
  const idle = useDebounced(r.trigger === 'deal_idle' ? r.trigger_config : null)
  const stuck = useQuery(['crm-automation-stuck', idle?.days, idle?.pipeline_id, idle?.stage_id],
    () => axios.get('/api/crm/automation/rules/stuck', { params: { days: idle!.days, pipeline_id: idle!.pipeline_id || undefined, stage_id: idle!.stage_id || undefined } }).then(x => x.data.count as number),
    { enabled: open && !!idle, keepPreviousData: true })

  const isDeal = DEAL_TRIGGERS.includes(r.trigger)
  const allStages = useMemo(() => meta.pipelines.flatMap(p => p.stages.map(s => ({ ...s, pipelineName: p.name }))), [meta.pipelines])
  const pipeline = meta.pipelines.find(p => p.id === r.trigger_config.pipeline_id)
  const stageOptions = (pipelineId?: string | null) => (pipelineId ? allStages.filter(s => s.pipeline_id === pipelineId) : allStages)
    .map(s => ({ value: s.id, label: meta.pipelines.length > 1 && !pipelineId ? `${s.pipelineName} · ${s.name}` : s.name }))
  const people = personTargetOptions(meta.people, tc)
  const setCfg = (patch: Partial<TriggerConfig>) => setR(x => ({ ...x, trigger_config: { ...x.trigger_config, ...patch } }))
  const setAction = (i: number, patch: Partial<RuleAction>) => setR(x => ({ ...x, actions: x.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) }))
  const setCond = (i: number, patch: Partial<RuleCondition>) => setR(x => ({ ...x, conditions: x.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)) }))
  const moveAction = (i: number, d: -1 | 1) => setR(x => {
    const a = [...x.actions]; const j = i + d
    if (j < 0 || j >= a.length) return x
    ;[a[i], a[j]] = [a[j], a[i]]
    return { ...x, actions: a }
  })

  // Deal conditions and actions make no sense for a trigger without a deal: they go, and the editor says which.
  const setTrigger = (trigger: RuleTrigger) => {
    const conds = r.conditions.filter(c => !conditionFits(trigger, c)), acts = r.actions.filter(a => !actionFits(trigger, a))
    setRemoved([...conds.map(c => t(`cond_${c.field.replace('.', '_')}` as K)), ...acts.map(a => t(`action_${a.type}` as K))].join(' · '))
    setBad(new Set()); setErr(null); setIncludeStuck(false)
    setR(x => ({
      ...x, trigger, trigger_config: trigger === 'deal_idle' ? { days: 7 } : trigger === 'customer_no_reply' ? { days: 3, scope: 'quote' } : {},
      conditions: x.conditions.filter(c => conditionFits(trigger, c)), actions: x.actions.filter(a => actionFits(trigger, a)),
    }))
  }

  const save = async () => {
    setBusy(true); setErr(null); setBad(new Set())
    const body = { name: r.name, is_active: r.is_active, trigger: r.trigger, trigger_config: r.trigger_config, conditions: r.conditions, actions: r.actions, ...(r.trigger === 'deal_idle' ? { include_stuck: includeStuck } : {}) }
    try {
      if (r.id) await axios.patch(`/api/crm/automation/rules/${r.id}`, body)
      else await axios.post('/api/crm/automation/rules', body)
      toast.success(r.id ? t('updated') : t('created'))
      qc.invalidateQueries(['crm-automation'])
      onClose()
    } catch (e) {
      const f = errFields(e)
      setBad(new Set(f.map(x => x.field)))
      setErr(f.some(x => x.field === 'name') ? t('err_field_name') : f.some(x => x.field.startsWith('conditions')) ? t('err_field_conditions') : f.some(x => x.field.startsWith('actions')) ? t('err_field_actions') : autoErrorText(e, tc))
    } finally { setBusy(false) }
  }

  const condValueInput = (c: RuleCondition, i: number) => {
    if (!VALUE_OPS.has(c.op)) return null
    const common = { size: 'sm' as const, 'aria-label': t('value'), invalid: bad.has(`conditions.${i}`) && !c.value }
    if (c.field === 'deal.pipeline_id') return <Select {...common} value={c.value || ''} onChange={e => setCond(i, { value: e.target.value })} options={[{ value: '', label: '—' }, ...meta.pipelines.map(p => ({ value: p.id, label: p.name }))]} />
    if (c.field === 'deal.stage_id') return <Select {...common} value={c.value || ''} onChange={e => setCond(i, { value: e.target.value })} options={[{ value: '', label: '—' }, ...stageOptions(null)]} />
    if (c.field === 'deal.owner_member_id') return <Select {...common} value={c.value || ''} onChange={e => setCond(i, { value: e.target.value })} options={[{ value: '', label: '—' }, ...meta.people.map(p => ({ value: p.id, label: p.name }))]} />
    if (c.field === 'contact.lifecycle_stage') return <Select {...common} value={c.value || ''} onChange={e => setCond(i, { value: e.target.value })} options={[{ value: '', label: '—' }, ...LIFECYCLE_VALUES.map(l => ({ value: l, label: t(`lc_${l}` as K) }))]} />
    const numeric = c.field === 'deal.value' || c.field === 'contact.lead_score'
    return <Input {...common} dir={numeric ? 'ltr' : 'auto'} type={numeric ? 'number' : 'text'} value={c.value || ''} onChange={e => setCond(i, { value: e.target.value })} />
  }

  const actionBody = (a: RuleAction & { secret?: string }, i: number) => {
    const id = `act-${i}`
    switch (a.type) {
      case 'send_whatsapp': return (
        <div className="grid gap-3">
          <Field label={t('message_text')} hint={t('message_hint')}>
            <Textarea rows={3} dir="auto" value={a.text || ''} onChange={e => setAction(i, { text: e.target.value })} maxLength={4096} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
            <Field label={t('template_name')} hint={t('template_hint')}>
              <Input size="sm" dir="ltr" className="font-mono" placeholder={t('template_name_ph')} value={a.template_name || ''} onChange={e => setAction(i, { template_name: e.target.value.replace(/[^a-z0-9_]/gi, '').toLowerCase() })} />
            </Field>
            <Field label={t('template_lang')}>
              <Input size="sm" dir="ltr" placeholder="en" value={a.template_lang || ''} onChange={e => setAction(i, { template_lang: e.target.value.slice(0, 15) })} />
            </Field>
          </div>
          {meta.instances.length > 1 && (
            <Field label={t('from_number')}>
              <Select size="sm" value={a.instance_id || ''} onChange={e => setAction(i, { instance_id: e.target.value || null })}
                options={[{ value: '', label: t('default_number') }, ...meta.instances.map(n => ({ value: n.id, label: n.name }))]} />
            </Field>
          )}
        </div>
      )
      case 'create_task': return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('task_title')} className="sm:col-span-2">
            <Input size="sm" dir="auto" value={a.title || ''} maxLength={200} onChange={e => setAction(i, { title: e.target.value })} invalid={bad.has(`actions.${i}`) && !a.title} />
          </Field>
          <Field label={t('assignee')}><Select size="sm" value={a.assignee || 'deal_owner'} onChange={e => setAction(i, { assignee: e.target.value })} options={people} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t('due_in')}><Input size="sm" type="number" dir="ltr" min={0} max={8760} value={a.due_in_hours ?? 24} onChange={e => setAction(i, { due_in_hours: Math.max(0, Math.min(8760, Number(e.target.value) || 0)) })} /></Field>
            <Field label={t('priority')}><Select size="sm" value={a.priority || 'normal'} onChange={e => setAction(i, { priority: e.target.value })} options={['low', 'normal', 'high', 'urgent'].map(p => ({ value: p, label: tc(`prio_${p}` as 'prio_low') }))} /></Field>
          </div>
          <Field label={t('task_desc')} className="sm:col-span-2"><Textarea rows={2} dir="auto" value={a.description || ''} onChange={e => setAction(i, { description: e.target.value })} /></Field>
        </div>
      )
      case 'add_tag': case 'remove_tag': return (
        <Field label={t('tag')}><Input size="sm" dir="auto" maxLength={50} value={a.tag || ''} onChange={e => setAction(i, { tag: e.target.value })} invalid={bad.has(`actions.${i}`) && !a.tag} /></Field>
      )
      case 'change_owner': return (
        <Field label={t('owner_mode')}>
          <Select size="sm" value={a.mode || 'round_robin'} onChange={e => setAction(i, { mode: e.target.value })}
            options={[{ value: 'round_robin', label: t('mode_round_robin') }, { value: 'load', label: t('mode_load') }, ...meta.people.map(p => ({ value: p.id, label: p.name }))]} />
        </Field>
      )
      case 'move_stage': return (
        <Field label={t('move_to')}>
          <Select size="sm" value={a.stage_id || ''} onChange={e => setAction(i, { stage_id: e.target.value })} invalid={bad.has(`actions.${i}`) && !a.stage_id}
            options={[{ value: '', label: '—' }, ...stageOptions(r.trigger_config.pipeline_id)]} />
        </Field>
      )
      case 'set_lifecycle': return (
        <Field label={t('lifecycle')}><Select size="sm" value={a.lifecycle || 'customer'} onChange={e => setAction(i, { lifecycle: e.target.value })} options={LIFECYCLE_VALUES.map(l => ({ value: l, label: t(`lc_${l}` as K) }))} /></Field>
      )
      case 'notify': return (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('notify_who')}><Select size="sm" value={a.assignee || 'deal_owner'} onChange={e => setAction(i, { assignee: e.target.value })} options={people} /></Field>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-[13px] font-medium text-ink">{t('channels')}</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {(['in_app', 'push', 'email'] as const).map(ch => (
                <Checkbox key={ch} label={t(`ch_${ch}` as K)} checked={(a.channels || []).includes(ch)}
                  onChange={e => setAction(i, { channels: e.target.checked ? Array.from(new Set([...(a.channels || []), ch])) : (a.channels || []).filter(x => x !== ch) })} />
              ))}
            </div>
          </fieldset>
          <Field label={t('notify_message')} hint={t('message_hint')} className="sm:col-span-2">
            <Textarea rows={2} dir="auto" maxLength={500} value={a.message || ''} onChange={e => setAction(i, { message: e.target.value })} />
          </Field>
        </div>
      )
      case 'webhook': return (
        <div className="grid gap-3">
          <Field label={t('webhook_url')} hint={t('webhook_hint')}>
            <Input size="sm" dir="ltr" type="url" placeholder="https://" value={a.url || ''} onChange={e => setAction(i, { url: e.target.value })} invalid={bad.has(`actions.${i}`)} />
          </Field>
          <Field label={t('webhook_secret')}>
            {a.secret ? <Input size="sm" dir="ltr" readOnly className="font-mono" value={a.secret} onFocus={e => e.currentTarget.select()} /> : <p className="text-xs text-muted">{t('webhook_secret_new')}</p>}
          </Field>
        </div>
      )
      case 'enroll_sequence': return !meta.plan.allow_sequences ? <p className="text-sm text-muted">{t('sequences_locked')}</p> : !meta.sequences.length ? <p className="text-sm text-muted">{t('no_sequences')}</p> : (
        <Field label={t('sequence')}>
          <Select size="sm" value={a.sequence_id || ''} onChange={e => setAction(i, { sequence_id: e.target.value })} invalid={bad.has(`actions.${i}`) && !a.sequence_id}
            options={[{ value: '', label: '—' }, ...meta.sequences.map(s => ({ value: s.id, label: s.is_active ? s.name : `${s.name} (${tc('paused')})` }))]} />
        </Field>
      )
    }
    return null
  }

  return (
    <Modal open={open} onClose={onClose} size="xl" icon={BoltIcon} title={r.id ? t('edit_rule') : t('new_rule')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={busy} onClick={save}>{tc('save')}</Button></>}>
      <form className="flex flex-col gap-6" onSubmit={e => { e.preventDefault(); save() }}>
        <Field label={t('rule_name')} required>
          <Input dir="auto" autoFocus maxLength={120} placeholder={t('rule_name_ph')} value={r.name} invalid={bad.has('name')} onChange={e => setR(x => ({ ...x, name: e.target.value }))} />
        </Field>

        {/* When */}
        <section aria-labelledby="sec-when" className="rounded-card border border-line-soft bg-surface-2 p-4">
          <h3 id="sec-when" className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink"><Badge tone="brand" size="sm">1</Badge>{t('when')}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('when')} srOnlyLabel className="sm:col-span-2">
              <Select value={r.trigger} onChange={e => setTrigger(e.target.value as RuleTrigger)}
                options={TRIGGER_GROUPS.flatMap(g => g.triggers.filter(x => (RULE_TRIGGERS as readonly string[]).includes(x)).map(x => ({ value: x, label: `${t(g.key)} · ${t(`trigger_${x}` as K)}` })))} />
            </Field>
            {isDeal && (
              <Field label={t('pipeline')}>
                <Select size="sm" value={r.trigger_config.pipeline_id || ''} onChange={e => setCfg({ pipeline_id: e.target.value || null, stage_id: null })}
                  options={[{ value: '', label: t('any_pipeline') }, ...meta.pipelines.map(p => ({ value: p.id, label: p.name }))]} />
              </Field>
            )}
            {isDeal && r.trigger !== 'deal_won' && r.trigger !== 'deal_lost' && (
              <Field label={t('stage')}>
                <Select size="sm" value={r.trigger_config.stage_id || ''} onChange={e => setCfg({ stage_id: e.target.value || null })}
                  options={[{ value: '', label: t('any_stage') }, ...stageOptions(pipeline?.id)]} />
              </Field>
            )}
            {(r.trigger === 'deal_idle' || r.trigger === 'customer_no_reply') && (
              <Field label={t('days')}><Input size="sm" type="number" dir="ltr" min={1} max={r.trigger === 'deal_idle' ? 365 : 90} value={r.trigger_config.days ?? 7} onChange={e => setCfg({ days: Math.max(1, Number(e.target.value) || 1) })} /></Field>
            )}
            {r.trigger === 'deal_idle' && (includeStuck || !!stuck.data) && (
              <Checkbox className="sm:col-span-2" checked={includeStuck} onChange={e => setIncludeStuck(e.target.checked)} label={t('stuck_include', { n: fmtNumber(stuck.data || 0) })} description={t('stuck_hint')} />
            )}
            {r.trigger === 'customer_no_reply' && (
              <Field label={t('scope')} hint={r.trigger_config.scope === 'message' ? t('scope_message_hint') : undefined}><Select size="sm" value={r.trigger_config.scope || 'quote'} onChange={e => setCfg({ scope: e.target.value as 'quote' | 'message' })} options={[{ value: 'quote', label: t('scope_quote') }, { value: 'message', label: t('scope_message') }]} /></Field>
            )}
            {r.trigger === 'lifecycle_changed' && (
              <Field label={t('lifecycle_to')}><Select size="sm" value={r.trigger_config.lifecycle || ''} onChange={e => setCfg({ lifecycle: e.target.value || null })} options={[{ value: '', label: t('any_lifecycle') }, ...LIFECYCLE_VALUES.map(l => ({ value: l, label: t(`lc_${l}` as K) }))]} /></Field>
            )}
            {r.trigger === 'tag_added' && (
              <Field label={t('tag')} hint={t('any_tag')}><Input size="sm" dir="auto" maxLength={50} value={r.trigger_config.tag || ''} onChange={e => setCfg({ tag: e.target.value || null })} /></Field>
            )}
          </div>
          {removed && <p role="status" className="mt-3 rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{t('removed_for_trigger', { what: removed })}</p>}
        </section>

        {/* Only if */}
        <section aria-labelledby="sec-if" className="rounded-card border border-line-soft bg-surface-2 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 id="sec-if" className="flex items-center gap-2 text-sm font-semibold text-ink"><Badge tone="brand" size="sm">2</Badge>{t('only_if')}</h3>
            <Button size="xs" variant="secondary" icon={PlusIcon} disabled={r.conditions.length >= 10}
              onClick={() => setR(x => ({ ...x, conditions: [...x.conditions, { field: isDeal ? 'deal.value' : 'contact.tags', op: isDeal ? 'gte' : 'contains', value: '' }] }))}>{t('add_condition')}</Button>
          </div>
          {!r.conditions.length ? <p className="text-sm text-muted">{t('no_conditions')}</p> : (
            <ul className="flex flex-col gap-2">
              {r.conditions.map((c, i) => (
                <li key={i} className={cn('grid items-center gap-2 rounded-xl bg-surface p-2 sm:grid-cols-[1.2fr_1fr_1.2fr_auto]', bad.has(`conditions.${i}`) && 'ring-1 ring-danger')}>
                  <Select size="sm" aria-label={t('value')} value={c.field} onChange={e => setCond(i, { field: e.target.value as RuleCondition['field'], value: '' })}
                    options={CONDITION_FIELDS.filter(f => conditionFits(r.trigger, { field: f })).map(f => ({ value: f, label: t(`cond_${f.replace('.', '_')}` as K) }))} />
                  <Select size="sm" aria-label={t('value')} value={c.op} onChange={e => setCond(i, { op: e.target.value as RuleCondition['op'] })} options={CONDITION_OPS.map(o => ({ value: o, label: t(`op_${o}` as K) }))} />
                  <div className="flex gap-2">
                    {c.field === 'contact.field' && <Input size="sm" dir="ltr" className="font-mono" placeholder={t('field_key')} aria-label={t('field_key')} value={c.key || ''} onChange={e => setCond(i, { key: e.target.value.replace(/[^\w.-]/g, '') })} />}
                    {condValueInput(c, i)}
                  </div>
                  <Button size="icon" variant="ghost" aria-label={tc('remove')} icon={TrashIcon} onClick={() => setR(x => ({ ...x, conditions: x.conditions.filter((_, j) => j !== i) }))} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Then */}
        <section aria-labelledby="sec-then" className="rounded-card border border-line-soft bg-surface-2 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 id="sec-then" className="flex items-center gap-2 text-sm font-semibold text-ink"><Badge tone="brand" size="sm">3</Badge>{t('then')}</h3>
          </div>
          {!r.actions.length && <p className={cn('mb-3 text-sm', bad.has('actions') ? 'text-danger' : 'text-muted')}>{t('actions_required')}</p>}
          <ol className="flex flex-col gap-3">
            {r.actions.map((a, i) => (
              <li key={i} className={cn('rounded-xl border bg-surface p-3', bad.has(`actions.${i}`) ? 'border-danger' : 'border-line-soft')}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chip text-xs font-semibold text-chip-ink tabular">{i + 1}</span>
                  <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
                    <Select size="sm" aria-label={t('add_action')} value={a.type} onChange={e => setR(x => ({ ...x, actions: x.actions.map((y, j) => (j === i ? newAction(e.target.value as ActionType) : y)) }))}
                      options={ACTION_TYPES.filter(x => actionFits(r.trigger, { type: x })).map(x => ({ value: x, label: t(`action_${x}` as K) }))} />
                  </div>
                  <span className="ms-auto flex">
                    <Button size="icon" variant="ghost" aria-label="↑" icon={ArrowUpIcon} disabled={i === 0} onClick={() => moveAction(i, -1)} />
                    <Button size="icon" variant="ghost" aria-label="↓" icon={ArrowDownIcon} disabled={i === r.actions.length - 1} onClick={() => moveAction(i, 1)} />
                    <Button size="icon" variant="ghost" aria-label={tc('remove')} icon={TrashIcon} onClick={() => setR(x => ({ ...x, actions: x.actions.filter((_, j) => j !== i) }))} />
                  </span>
                </div>
                {actionBody(a, i)}
              </li>
            ))}
          </ol>
          <Button className="mt-3" size="sm" variant="secondary" icon={PlusIcon} disabled={r.actions.length >= 10} onClick={() => setR(x => ({ ...x, actions: [...x.actions, newAction('create_task')] }))}>{t('add_action')}</Button>
        </section>

        <Switch checked={r.is_active} onChange={v => setR(x => ({ ...x, is_active: v }))} label={t('active_rule')} description={t('active_rule_desc')} />
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      </form>
    </Modal>
  )
}
