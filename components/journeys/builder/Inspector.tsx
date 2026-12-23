// Step settings (the panel next to the canvas): one form per node type.
import React from 'react'
import { DocumentDuplicateIcon, PaperAirplaneIcon, PlusIcon, TrashIcon, XMarkIcon, InformationCircleIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Select, Switch, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { abVariants, addVariant, CONTACT_FIELDS, getNodeType } from '@/lib/journeys/registry'
import type { JNode, NodeConfig } from '@/lib/journeys/types'
import messages from '@/locales/dashboard/journeys/nodes'
import builderMsgs from '@/locales/dashboard/journeys/builder'
import { FALLBACK_ICON, GROUP_ACCENT, NODE_ICON, groupOf, typeLabel, type NodeKey } from '../nodeMeta'

export interface Options {
  segments: Array<{ id: string; name: string; contact_count?: number }>
  pipelines: Array<{ id: string; name: string; stages: Array<{ id: string; name: string }> }>
  products: Array<{ id: string; name: string; price?: number; currency?: string }>
  flows: Array<{ id: string; name: string; is_active?: boolean }>
  members: Array<{ id: string; name: string }>
  landing_pages: Array<{ id: string; title: string }>
  lead_forms: Array<{ id: string; name: string }>
  sequences: Array<{ id: string; name: string; is_active?: boolean }>
  fields: Array<{ key: string; label: string; type: string }>
  adapters: string[]
}
export const EMPTY_OPTIONS: Options = { segments: [], pipelines: [], products: [], flows: [], members: [], landing_pages: [], lead_forms: [], sequences: [], fields: [], adapters: [] }

interface Props {
  node: JNode
  errors: string[]
  warnings: string[]
  options: Options
  readOnly: boolean
  onChange: (patch: { config?: NodeConfig; label?: string }) => void
  onDelete: () => void
  onDuplicate: () => void
  onClose: () => void
  onTestSend?: () => void
}

const days = [1, 2, 3, 4, 5, 6, 0]

export function Inspector({ node, errors, warnings, options, readOnly, onChange, onDelete, onDuplicate, onClose, onTestSend }: Props) {
  const { t, lang } = useT(messages)
  const { t: tb } = useT(builderMsgs)
  const c = node.config
  const def = getNodeType(node.type)
  const set = (patch: NodeConfig) => onChange({ config: { ...c, ...patch } })
  const str = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : c[k] === undefined || c[k] === null ? '' : String(c[k]))
  const num = (k: string) => (Number.isFinite(Number(c[k])) ? Number(c[k]) : 0)
  const Icon = NODE_ICON[node.type] || FALLBACK_ICON
  const group = groupOf(node.type)
  const dis = readOnly

  const select = (k: string, label: string, opts: Array<{ value: string; label: React.ReactNode }>, placeholder?: string) => (
    <Field label={label}><Select value={str(k)} disabled={dis} onChange={e => set({ [k]: e.target.value })} options={opts} placeholder={placeholder} /></Field>
  )
  const text = (k: string, label: string, opts: { hint?: string; type?: string; dir?: 'ltr' | 'auto'; placeholder?: string } = {}) => (
    <Field label={label} hint={opts.hint}><Input value={str(k)} disabled={dis} type={opts.type || 'text'} dir={opts.dir || 'auto'} placeholder={opts.placeholder} onChange={e => set({ [k]: opts.type === 'number' ? Number(e.target.value) : e.target.value })} /></Field>
  )
  const area = (k: string, label: string, hint?: string) => (
    <Field label={label} hint={hint}><Textarea value={str(k)} disabled={dis} rows={5} dir="auto" onChange={e => set({ [k]: e.target.value })} showCount maxLength={4096} /></Field>
  )
  const duration = (a: string, u: string, label: string) => (
    <Field label={label}>
      <div className="grid grid-cols-2 gap-2">
        <Input type="number" min={1} dir="ltr" value={num(a) || ''} disabled={dis} onChange={e => set({ [a]: Math.max(0, parseInt(e.target.value) || 0) })} aria-label={t('f_amount')} />
        <Select value={str(u) || 'days'} disabled={dis} onChange={e => set({ [u]: e.target.value })} aria-label={t('f_unit')}
          options={[{ value: 'minutes', label: t('unit_minutes') }, { value: 'hours', label: t('unit_hours') }, { value: 'days', label: t('unit_days') }]} />
      </div>
    </Field>
  )
  const toggle = (k: string, label: string, hint?: string, invert = false) => (
    <Switch size="sm" checked={invert ? c[k] !== false : c[k] === true} disabled={dis} onChange={v => set({ [k]: invert ? v : v })} label={label} description={hint} />
  )
  const segmentOpts = options.segments.map(s => ({ value: s.id, label: s.name }))
  const fieldOptions = [
    ...CONTACT_FIELDS.map(f => ({ value: f, label: t(`cf_${f}` as NodeKey) })),
    ...options.fields.map(f => ({ value: `var.${f.key}`, label: `${t('cf_custom')}: ${f.label}` })),
  ]
  const opOptions = (ops: string[]) => ops.map(o => ({ value: o, label: t(`op_${o}` as NodeKey) }))
  // The pipeline shown is the one of the stage; another pipeline takes the stage away.
  const homeOf = (stage: string) => options.pipelines.find(p => p.stages.some(s => s.id === stage))?.id || ''
  const pipelineSelect = (pid: string, opts: Array<{ value: string; label: string }>, placeholder?: string) => (
    <Field label={t('f_pipeline')}><Select value={pid} disabled={dis} onChange={e => set({ pipeline_id: e.target.value, stage_id: '' })} options={opts} placeholder={placeholder} /></Field>
  )
  /** Switched-off targets carry "Paused". */
  const targets = (list: Array<{ id: string; name: string; is_active?: boolean }>) => list.map(x => ({ value: x.id, label: x.is_active === false ? `${x.name} · ${t('paused_mark')}` : x.name }))
  const stagesOf = (pid: string) => (options.pipelines.find(p => p.id === pid) || options.pipelines[0])?.stages || []
  const hint = (k: NodeKey) => <p className="flex gap-2 rounded-xl bg-surface-2 p-3 text-xs leading-5 text-body"><InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />{t(k)}</p>

  let body: React.ReactNode = null
  switch (node.type) {
    case 'trigger.segment_entered':
      body = <>{select('segment_id', t('f_segment'), segmentOpts, t('f_pick'))}{toggle('include_existing', t('f_include_existing'), t('f_include_existing_hint'))}</>; break
    case 'trigger.form_submitted':
      body = (
        <Field label={t('f_page')}>
          <Select value={str('form_id') ? `form:${str('form_id')}` : str('page_id') ? `page:${str('page_id')}` : ''} disabled={dis}
            onChange={e => { const [kind, id] = e.target.value.split(':'); set({ page_id: kind === 'page' ? id : '', form_id: kind === 'form' ? id : '' }) }}>
            <option value="">{t('f_any_page')}</option>
            {options.lead_forms.length > 0 && <optgroup label={t('f_lead_forms')}>{options.lead_forms.map(f => <option key={f.id} value={`form:${f.id}`}>{f.name}</option>)}</optgroup>}
            {options.landing_pages.length > 0 && <optgroup label={t('f_landing_pages')}>{options.landing_pages.map(p => <option key={p.id} value={`page:${p.id}`}>{p.title}</option>)}</optgroup>}
          </Select>
        </Field>
      ); break
    case 'trigger.deal_stage': {
      const pid = str('pipeline_id') || homeOf(str('stage_id')) || options.pipelines[0]?.id || ''
      body = <>
        {pipelineSelect(pid, options.pipelines.map(p => ({ value: p.id, label: p.name })), t('f_pick'))}
        <Field label={t('f_stage')}><Select value={str('stage_id')} disabled={dis} onChange={e => set({ stage_id: e.target.value, pipeline_id: pid })} options={stagesOf(pid).map(s => ({ value: s.id, label: s.name }))} placeholder={t('f_pick')} /></Field>
      </>; break
    }
    case 'trigger.order_paid': body = text('min_total', t('f_min_total'), { type: 'number', dir: 'ltr' }); break
    case 'trigger.tag_added': body = <>{text('tag', t('f_tag'))}{toggle('include_existing', t('f_include_existing'), t('f_include_existing_hint'))}</>; break
    case 'trigger.date_field':
      body = <>
        <Field label={t('f_date_field')}><Input list="journey-date-fields" dir="ltr" value={str('field')} disabled={dis} onChange={e => set({ field: e.target.value })} />
          <datalist id="journey-date-fields">{options.fields.filter(f => f.type === 'date').map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</datalist></Field>
        <div className="grid grid-cols-2 gap-2">{text('offset_days', t('f_offset_days'), { type: 'number', dir: 'ltr' })}{text('time', t('f_time'), { type: 'time', dir: 'ltr' })}</div>
        {toggle('yearly', t('f_yearly'), undefined, true)}
      </>; break
    case 'trigger.api_event': body = text('event', t('f_event_name'), { dir: 'ltr', hint: t('f_event_name_hint'), placeholder: 'invoice.paid' }); break
    case 'trigger.manual': body = null; break
    case 'wait.duration': body = duration('amount', 'unit', t('f_amount')); break
    case 'wait.window': {
      const sel = Array.isArray(c.days) ? (c.days as number[]) : []
      body = <>
        <Field label={t('f_days')}>
          <div className="flex flex-wrap gap-1.5">
            {days.map(d => {
              const on = sel.includes(d)
              return <button key={d} type="button" disabled={dis} aria-pressed={on} onClick={() => set({ days: on ? sel.filter(x => x !== d) : [...sel, d].sort() })}
                className={cn('h-8 min-w-[44px] rounded-lg border px-2 text-xs font-medium transition', on ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line bg-surface text-body hover:bg-surface-2')}>{t(`dow_${d}` as NodeKey)}</button>
            })}
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-2">{text('start', t('f_start'), { type: 'time', dir: 'ltr' })}{text('end', t('f_end'), { type: 'time', dir: 'ltr' })}</div>
        {hint('hint_wait_window')}
      </>; break
    }
    case 'wait.event':
      body = <>
        {select('event', t('f_event'), ['reply', 'order_paid', 'deal_won', 'tag_added', 'api_event', 'form_submitted'].map(e => ({ value: e, label: t(`ev_${e}` as NodeKey) })))}
        {str('event') === 'tag_added' && text('tag', t('f_tag'))}
        {str('event') === 'api_event' && text('name', t('f_event_name'), { dir: 'ltr', hint: t('f_event_name_hint') })}
        {duration('timeout_amount', 'timeout_unit', t('f_timeout'))}
        {hint('hint_wait_event')}
      </>; break
    case 'cond.field':
      body = <>
        {select('field', t('f_field'), fieldOptions, t('f_pick'))}
        {select('op', t('f_op'), opOptions(['equals', 'not_equals', 'contains', 'not_contains', 'gt', 'lt', 'is_set', 'is_not_set']))}
        {!['is_set', 'is_not_set'].includes(str('op')) && text('value', t('f_value'))}
      </>; break
    case 'cond.segment': body = select('segment_id', t('f_segment'), segmentOpts, t('f_pick')); break
    case 'cond.reply':
      body = <>
        {select('op', t('f_op'), opOptions(['contains', 'equals', 'any_keyword', 'is_number', 'any_reply']))}
        {['contains', 'equals', 'any_keyword'].includes(str('op')) && text('value', t('f_value'), { hint: str('op') === 'any_keyword' ? t('f_keywords_hint') : undefined })}
        {hint('hint_cond_reply')}
      </>; break
    case 'cond.ab_split': {
      const vs = abVariants(c)
      const total = vs.reduce((a, v) => a + v.weight, 0)
      body = <>
        <Field label={t('f_variants')} error={total !== 100 ? t('err_ab_weights') : undefined}>
          <ul className="space-y-2">
            {vs.map((v, i) => (
              <li key={v.key} className="flex items-center gap-2">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-sm font-semibold text-ink">{v.key.toUpperCase()}</span>
                <Input type="number" min={0} max={100} dir="ltr" value={v.weight} disabled={dis} aria-label={`${t('f_weight')} ${v.key.toUpperCase()}`}
                  onChange={e => set({ variants: vs.map((x, j) => (j === i ? { ...x, weight: Math.max(0, Math.min(100, parseInt(e.target.value) || 0)) } : x)) })} endAdornment={<span className="text-xs text-muted">%</span>} />
                {vs.length > 2 && <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('f_remove')} disabled={dis} onClick={() => set({ variants: vs.filter((_, j) => j !== i) })} />}
              </li>
            ))}
          </ul>
        </Field>
        {vs.length < 4 && <Button size="sm" variant="secondary" icon={PlusIcon} disabled={dis} onClick={() => set({ variants: addVariant(vs) || vs })}>{t('f_add_variant')}</Button>}
        {hint('hint_ab_split')}
      </>; break
    }
    case 'act.wa_text': case 'act.sms': case 'act.instagram': body = <>{area('text', t('f_text'), t('hint_text'))}</>; break
    case 'act.email': body = <>{text('subject', t('f_subject'))}{area('body', t('f_body'), t('hint_text'))}</>; break
    case 'act.wa_template': {
      const params = Array.isArray(c.params) ? (c.params as string[]) : []
      body = <>
        {text('name', t('f_template_name'), { dir: 'ltr', placeholder: 'order_update' })}
        {text('language', t('f_language'), { dir: 'ltr', placeholder: 'en' })}
        <Field label={t('f_params')} hint={t('hint_text')}>
          <div className="space-y-2">
            {params.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input value={p} dir="auto" disabled={dis} aria-label={t('f_param_n', { n: i + 1 })} placeholder={`{{${i + 1}}}`} onChange={e => set({ params: params.map((x, j) => (j === i ? e.target.value : x)) })} />
                <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('f_remove')} disabled={dis} onClick={() => set({ params: params.filter((_, j) => j !== i) })} />
              </div>
            ))}
            {params.length < 10 && <Button size="sm" variant="secondary" icon={PlusIcon} disabled={dis} onClick={() => set({ params: [...params, ''] })}>{t('f_add_param')}</Button>}
          </div>
        </Field>
        {hint('hint_template')}
      </>; break
    }
    case 'act.wa_products': {
      const ids = Array.isArray(c.product_ids) ? (c.product_ids as string[]) : []
      body = <>
        {area('text', t('f_intro'))}
        <Field label={t('f_products')}>
          {options.products.length ? (
            <ul className="max-h-60 space-y-1 overflow-y-auto rounded-xl border border-line p-1.5">
              {options.products.map(p => {
                const on = ids.includes(p.id)
                return (
                  <li key={p.id}>
                    <label className={cn('flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[13px]', on ? 'bg-chip text-chip-ink' : 'hover:bg-surface-2')}>
                      <input type="checkbox" className="h-4 w-4 accent-[#12B5BE]" checked={on} disabled={dis || (!on && ids.length >= 10)} onChange={() => set({ product_ids: on ? ids.filter(x => x !== p.id) : [...ids, p.id] })} />
                      <span className="min-w-0 flex-1 truncate" dir="auto">{p.name}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          ) : <p className="text-xs text-muted">{t('f_no_products')}</p>}
        </Field>
      </>; break
    }
    case 'act.create_task':
      body = <>
        {text('title', t('f_title'))}
        <div className="grid grid-cols-2 gap-2">
          {text('due_in_hours', t('f_due_in_hours'), { type: 'number', dir: 'ltr' })}
          {select('priority', t('f_priority'), ['low', 'normal', 'high', 'urgent'].map(p => ({ value: p, label: t(`pr_${p}` as NodeKey) })))}
        </div>
        {select('assignee_id', t('f_assignee'), [{ value: '', label: t('f_unassigned') }, ...options.members.map(m => ({ value: m.id, label: m.name }))])}
        {area('note', t('f_note'))}
      </>; break
    case 'act.create_deal': {
      const pid = str('pipeline_id') || homeOf(str('stage_id'))
      body = <>
        {text('title', t('f_title'), { hint: t('hint_text') })}
        {pipelineSelect(pid, [{ value: '', label: t('f_any_pipeline') }, ...options.pipelines.map(p => ({ value: p.id, label: p.name }))])}
        {pid && select('stage_id', t('f_stage'), [{ value: '', label: t('f_first_stage') }, ...stagesOf(pid).map(s => ({ value: s.id, label: s.name }))])}
        {text('value', t('f_deal_value'), { type: 'number', dir: 'ltr' })}
      </>; break
    }
    case 'act.update_field':
      body = <>
        {select('field', t('f_target_field'), [{ value: 'name', label: t('cf_name') }, { value: 'email', label: t('cf_email') }, ...options.fields.map(f => ({ value: `var.${f.key}`, label: f.label }))], t('f_pick'))}
        {text('value', t('f_new_value'), { hint: t('hint_text') })}
      </>; break
    case 'act.add_tag': case 'act.remove_tag': body = text('tag', t('f_tag')); break
    case 'act.set_lifecycle': body = select('stage', t('f_lifecycle'), ['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'].map(s => ({ value: s, label: t(`lc_${s}` as NodeKey) }))); break
    case 'act.handoff':
      body = <>
        {select('to', t('f_handoff_to'), [{ value: 'human', label: t('to_human') }, { value: 'ai', label: t('to_ai') }])}
        {str('to') !== 'ai' && select('assignee_id', t('f_assignee'), [{ value: '', label: t('f_unassigned') }, ...options.members.map(m => ({ value: m.id, label: m.name }))])}
        {str('to') === 'ai' && !options.adapters.includes('ai.agent') && hint('hint_handoff_ai')}
        {str('to') === 'ai' && options.adapters.includes('ai.agent') && <>
          {select('ai_channel', t('f_ai_channel'), ['whatsapp', 'instagram', 'messenger', 'telegram', 'sms', 'email'].map(c => ({ value: c, label: t(`ai_ch_${c}` as NodeKey) })))}
          {area('note', t('f_ai_goal'), t('f_ai_goal_hint'))}
          {hint('hint_handoff_ai_live')}
        </>}
      </>; break
    case 'act.webhook': body = <>{text('url', t('f_url'), { dir: 'ltr', placeholder: 'https://' })}{hint('hint_webhook')}</>; break
    case 'act.sequence': body = options.sequences.length ? select('sequence_id', t('f_sequence'), targets(options.sequences), t('f_pick')) : <p className="text-xs text-muted">{t('f_no_sequences')}</p>; break
    case 'act.run_flow':
      body = <>{options.flows.length ? select('flow_id', t('f_flow'), targets(options.flows), t('f_pick')) : <p className="text-xs text-muted">{t('f_no_flows')}</p>}{hint('hint_run_flow')}</>; break
    case 'goal':
      body = <>
        {select('goal', t('f_goal'), ['order_paid', 'deal_won', 'replied', 'tag', 'lifecycle', 'field'].map(g => ({ value: g, label: t(`goal_${g}` as NodeKey) })))}
        {str('goal') === 'tag' && text('value', t('f_tag'))}
        {str('goal') === 'lifecycle' && select('value', t('f_lifecycle'), ['lead', 'qualified', 'customer', 'repeat', 'vip', 'at_risk'].map(s => ({ value: s, label: t(`lc_${s}` as NodeKey) })), t('f_pick'))}
        {str('goal') === 'field' && <>
          {select('field', t('f_field'), fieldOptions, t('f_pick'))}
          {select('op', t('f_op'), opOptions(['equals', 'contains', 'gt', 'lt', 'is_set']))}
          {str('op') !== 'is_set' && text('value', t('f_value'))}
        </>}
        {toggle('exit', t('f_goal_exit'), t('f_goal_exit_hint'), true)}
        {hint('hint_goal')}
      </>; break
  }
  const adapterName = def?.adapter
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-3 border-b border-line-soft p-4">
        <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', GROUP_ACCENT[group].tile)}><Icon className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="eyebrow">{t(`group_${group}`)}</p>
          <h2 className="truncate text-[15px] font-semibold text-ink">{typeLabel(node.type, t, lang)}</h2>
        </div>
        <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={tb('close_panel')} onClick={onClose} />
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {dis && <p className="rounded-xl bg-surface-2 p-3 text-xs text-muted">{tb('read_only_hint')}</p>}
        {errors.length > 0 && (
          <ul role="alert" className="space-y-1 rounded-xl border border-danger/30 bg-danger-bg p-3 text-xs text-danger">
            {errors.map(e => <li key={e}>{t(`err_${e}` as NodeKey) === `err_${e}` ? e : t(`err_${e}` as NodeKey)}</li>)}
          </ul>
        )}
        {warnings.length > 0 && (
          <ul className="space-y-1 rounded-xl border border-warning/30 bg-warning-bg p-3 text-xs leading-5 text-warning">
            {warnings.map(w => <li key={w}>{t(`warn_${w}` as NodeKey)}</li>)}
          </ul>
        )}
        {adapterName && !options.adapters.includes(adapterName) && (
          <p className="rounded-xl border border-warning/30 bg-warning-bg p-3 text-xs leading-5 text-warning">
            {t('adapter_note', { area: t(`adapter_${adapterName.replace('.', '_')}` as NodeKey) })}
          </p>
        )}
        {def?.kind === 'trigger' && hint('hint_trigger')}
        <Field label={t('f_label')}><Input value={node.label || ''} disabled={dis} maxLength={80} dir="auto" onChange={e => onChange({ label: e.target.value })} /></Field>
        {body}
      </div>
      {!dis && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft p-3">
          {onTestSend && node.type === 'act.wa_text' && <Button size="sm" variant="secondary" icon={PaperAirplaneIcon} onClick={onTestSend}>{tb('test_send')}</Button>}
          <Button size="sm" variant="ghost" icon={DocumentDuplicateIcon} onClick={onDuplicate} disabled={def?.kind === 'trigger'}>{tb('duplicate')}</Button>
          <Button size="sm" variant="danger-soft" icon={TrashIcon} onClick={onDelete} className="ms-auto">{tb('delete_step')}</Button>
        </div>
      )}
    </div>
  )
}
