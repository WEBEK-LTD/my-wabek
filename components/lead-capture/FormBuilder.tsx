// Lead form builder: fields + CRM mapping, deal, WhatsApp welcome, thank-you, style, live preview.
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, LockClosedIcon, PlusIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, Field, Input, Select, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/lead-capture/forms'
import common from '@/locales/dashboard/lead-capture/common'
import {
  DEFAULT_STYLE, FORM_FIELD_TYPES, MAP_TYPES, defaultFields, embedLang, keyFromLabel,
  type EmbedLang, type FieldMap, type FormField, type FormFieldType, type FormStyle,
} from '@/lib/lead-capture/core'
import { CodeBlock, ColorField, OVERVIEW_KEY, SaveBar, formCode, isConnected, useErrText, useNumberLabel, type LeadForm, type Overview, SectionTitle } from './shared'
import { FORMS_KEY } from './FormsTab'
import FormPreview from './FormPreview'
import { splitTags } from '@/lib/tags'

const COLORS = ['#12B5BE', '#25D366', '#0B1F24', '#6B9BF2', '#B59CF5', '#F28B9B', '#E7A15C']
const LANGS: EmbedLang[] = ['auto', 'en', 'ar', 'fr', 'tr']

export interface Draft {
  name: string; fields: FormField[]; create_deal: boolean; pipeline_id: string; stage_id: string; deal_title: string; tags: string
  welcome_enabled: boolean; welcome_text: string; instance_id: string; consent_text: string
  submit_label: string; success_message: string; redirect_url: string; style: FormStyle; is_active: boolean
}

export function draftFrom(f: LeadForm): Draft {
  return {
    name: f.name, fields: f.fields, create_deal: f.create_deal && !!f.pipeline_id, pipeline_id: f.pipeline_id || '', stage_id: f.stage_id || '',
    deal_title: f.deal_title || '', tags: (f.tags || []).join(', '), welcome_enabled: f.welcome_enabled, welcome_text: f.welcome_text || '',
    instance_id: f.instance_id || '', consent_text: f.consent_text || '', submit_label: f.submit_label || '', success_message: f.success_message || '',
    redirect_url: f.redirect_url || '', style: { ...DEFAULT_STYLE, ...f.style }, is_active: f.is_active,
  }
}

function bodyOf(d: Draft) {
  return {
    name: d.name, fields: d.fields, create_deal: d.create_deal && !!d.pipeline_id, pipeline_id: d.create_deal ? d.pipeline_id || null : null,
    stage_id: d.create_deal ? d.stage_id || null : null, deal_title: d.deal_title || null,
    tags: splitTags(d.tags), welcome_enabled: d.welcome_enabled, welcome_text: d.welcome_text || null,
    instance_id: d.instance_id || null, consent_text: d.consent_text || null, submit_label: d.submit_label || null,
    success_message: d.success_message || null, redirect_url: d.redirect_url || null, style: d.style, is_active: d.is_active,
  }
}

export default function FormBuilder({ overview, form, canEdit }: { overview: Overview; form: LeadForm | null; canEdit: boolean }) {
  const { t, lang } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useErrText()
  const numberLabel = useNumberLabel()
  const router = useRouter()
  const qc = useQueryClient()
  const pipelines = overview.pipelines || []
  const crmFields = overview.crm_fields || []
  const numbers = (overview.instances || []).filter(isConnected)

  const initial = useMemo<Draft>(() => form ? draftFrom(form) : {
    name: '', fields: defaultFields({ name: t('default_name'), phone: t('default_phone'), email: t('default_email'), message: t('default_message') }),
    create_deal: pipelines.length > 0, pipeline_id: (pipelines.find(p => p.is_default) || pipelines[0])?.id || '', stage_id: '', deal_title: '', tags: '',
    welcome_enabled: false, welcome_text: '', instance_id: numbers[0]?.id || '', consent_text: '', submit_label: '', success_message: '', redirect_url: '',
    style: { ...DEFAULT_STYLE }, is_active: true,
  }, [form]) // eslint-disable-line react-hooks/exhaustive-deps
  const [d, setD] = useState<Draft>(initial)
  const [open, setOpen] = useState<string | null>(null)
  useEffect(() => setD(initial), [initial])
  const dirty = JSON.stringify(d) !== JSON.stringify(initial)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(x => ({ ...x, [k]: v }))
  const setStyle = <K extends keyof FormStyle>(k: K, v: FormStyle[K]) => setD(x => ({ ...x, style: { ...x.style, [k]: v } }))
  const ro = !canEdit

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return
    const onBefore = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', onBefore)
    return () => window.removeEventListener('beforeunload', onBefore)
  }, [dirty])

  const save = useMutation(() => (form
    ? axios.put(`/api/lead-capture/forms/${form.id}`, bodyOf(d))
    : axios.post('/api/lead-capture/forms', bodyOf(d))).then(r => r.data as { form: LeadForm }), {
    onSuccess: r => {
      qc.invalidateQueries(FORMS_KEY); qc.invalidateQueries(OVERVIEW_KEY)
      if (form) { qc.setQueryData(['lead-form', form.id], r); toast.success(tc('saved')) }
      else { toast.success(t('created')); setD(draftFrom(r.form)); router.replace(`/dashboard/lead-capture/forms/${r.form.id}`) }
    },
    onError: (e: unknown) => {
      const idx = (e as { response?: { data?: { index?: number } } })?.response?.data?.index
      if (typeof idx === 'number' && d.fields[idx]) setOpen(d.fields[idx].key)
      toast.error(errText(e, tc('save_failed')))
    },
  })

  // ── Fields ──
  const updateField = (i: number, patch: Partial<FormField>) => setD(x => {
    const fields = x.fields.slice()
    const next = { ...fields[i], ...patch }
    if (patch.type && next.map !== 'phone') {
      const m = next.map
      if ((m === 'name' || m === 'email') && !MAP_TYPES[m].includes(next.type)) next.map = 'none'
      if (next.type === 'select' && !next.options.length) next.options = []
    }
    fields[i] = next
    return { ...x, fields }
  })
  const move = (i: number, dir: -1 | 1) => setD(x => {
    const j = i + dir
    if (j < 0 || j >= x.fields.length) return x
    const fields = x.fields.slice()
    ;[fields[i], fields[j]] = [fields[j], fields[i]]
    return { ...x, fields }
  })
  const removeField = (i: number) => setD(x => ({ ...x, fields: x.fields.filter((_, k) => k !== i) }))
  const addField = () => {
    const key = keyFromLabel(t('new_field_label'), d.fields.map(f => f.key))
    setD(x => ({ ...x, fields: [...x.fields, { key, label: t('new_field_label'), type: 'text', required: false, placeholder: '', options: [], map: 'note' }] }))
    setOpen(key)
  }
  const usedMaps = new Set(d.fields.map(f => f.map))
  const mapOptions = (f: FormField) => {
    const opt = (value: FieldMap, label: string, ok: boolean) => <option key={value} value={value} disabled={!ok || (value !== f.map && usedMaps.has(value) && value !== 'note' && value !== 'none')}>{label}</option>
    return (
      <>
        <optgroup label={t('map_group_contact')}>
          {opt('name', t('map_name'), MAP_TYPES.name.includes(f.type))}
          {opt('email', t('map_email'), MAP_TYPES.email.includes(f.type))}
          {opt('note', t('map_note'), true)}
        </optgroup>
        {crmFields.length > 0 && (
          <optgroup label={t('map_group_fields')}>
            {crmFields.map(c => opt(`field:${c.key}`, c.label, true))}
          </optgroup>
        )}
        <optgroup label={t('map_group_other')}>{opt('none', t('map_none'), true)}</optgroup>
      </>
    )
  }
  const mapLabel = (m: FieldMap) => m === 'name' ? t('map_name') : m === 'phone' ? t('map_phone') : m === 'email' ? t('map_email') : m === 'note' ? t('map_note')
    : m === 'none' ? t('map_none') : crmFields.find(c => `field:${c.key}` === m)?.label || m.slice(6)

  const pipeline = pipelines.find(p => p.id === d.pipeline_id)
  const previewLang = embedLang(d.style.language, lang)
  const saveLabel = form ? tc('save') : t('create')

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="flex min-w-0 flex-col gap-5">
        <Card>
          <SectionTitle title={t('sec_basics')} as="h3" />
          <div className="mt-4 grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Field label={t('name')} hint={t('name_hint')} required>
              <Input dir="auto" value={d.name} maxLength={120} onChange={e => set('name', e.target.value)} placeholder={t('name_ph')} disabled={ro} />
            </Field>
            <div className="sm:pb-7"><Switch checked={d.is_active} onChange={v => set('is_active', v)} disabled={ro} label={t('is_active')} /></div>
          </div>
        </Card>

        <Card>
          <SectionTitle title={t('sec_fields')} subtitle={t('fields_desc')} as="h3"
            action={canEdit && d.fields.length < 25 ? <Button size="sm" variant="secondary" icon={PlusIcon} onClick={addField}>{t('add_field')}</Button> : undefined} />
          <ol className="mt-4 flex flex-col gap-2">
            {d.fields.map((f, i) => {
              const isPhone = f.map === 'phone'
              const expanded = open === f.key
              const panelId = `field-${f.key}`
              return (
                <li key={f.key} className={cn('rounded-field border bg-surface transition-colors', expanded ? 'border-brand-teal/50 shadow-card' : 'border-line')}>
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    <button type="button" onClick={() => setOpen(expanded ? null : f.key)} aria-expanded={expanded} aria-controls={panelId}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal">
                      <ChevronDownIcon className={cn('h-4 w-4 shrink-0 text-muted transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
                      <span className="min-w-0 truncate text-sm font-semibold text-ink">{f.label || t('new_field_label')}{f.required && <span className="ms-0.5 text-danger">*</span>}</span>
                      <span className="hidden shrink-0 gap-1.5 sm:flex">
                        <Badge size="sm">{t(`type_${f.type}` as 'type_text')}</Badge>
                        <Badge size="sm" tone={isPhone ? 'brand' : f.map.startsWith('field:') ? 'violet' : 'neutral'}>{mapLabel(f.map)}</Badge>
                      </span>
                    </button>
                    {canEdit && (
                      <div className="flex shrink-0 items-center">
                        <Button size="icon-sm" variant="ghost" icon={ArrowUpIcon} aria-label={t('move_up')} disabled={i === 0} onClick={() => move(i, -1)} />
                        <Button size="icon-sm" variant="ghost" icon={ArrowDownIcon} aria-label={t('move_down')} disabled={i === d.fields.length - 1} onClick={() => move(i, 1)} />
                        {isPhone
                          ? <span className="flex h-8 w-8 items-center justify-center text-muted" title={t('phone_locked')}><LockClosedIcon className="h-4 w-4" aria-hidden="true" /><span className="sr-only">{t('phone_locked')}</span></span>
                          : <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove_field')} onClick={() => removeField(i)} className="text-danger" />}
                      </div>
                    )}
                  </div>
                  {expanded && (
                    <div id={panelId} className="grid gap-4 border-t border-line-soft px-3 pb-4 pt-3 sm:grid-cols-2">
                      <Field label={t('label')}>
                        <Input dir="auto" value={f.label} maxLength={120} onChange={e => updateField(i, { label: e.target.value })} disabled={ro} />
                      </Field>
                      <Field label={t('type')}>
                        <Select value={f.type} onChange={e => updateField(i, { type: e.target.value as FormFieldType })} disabled={ro || isPhone}
                          options={FORM_FIELD_TYPES.filter(x => isPhone ? x === 'phone' : true).map(x => ({ value: x, label: t(`type_${x}` as 'type_text') }))} />
                      </Field>
                      <Field label={t('maps_to')} hint={isPhone ? t('phone_locked') : undefined}>
                        {isPhone
                          ? <Input dir="auto" value={t('map_phone')} readOnly disabled />
                          : <Select value={f.map} onChange={e => updateField(i, { map: e.target.value as FieldMap })} disabled={ro}>{mapOptions(f)}</Select>}
                      </Field>
                      {f.type !== 'checkbox' && (
                        <Field label={t('placeholder')}>
                          <Input dir="auto" value={f.placeholder} maxLength={120} onChange={e => updateField(i, { placeholder: e.target.value })} disabled={ro} />
                        </Field>
                      )}
                      {f.type === 'select' && (
                        <Field label={t('options')} hint={t('options_hint')} className="sm:col-span-2">
                          <Textarea dir="auto" rows={4} value={f.options.join('\n')} disabled={ro}
                            onChange={e => updateField(i, { options: e.target.value.split('\n').map(o => o.slice(0, 80)) })}
                            onBlur={e => updateField(i, { options: Array.from(new Set(e.target.value.split('\n').map(o => o.trim()).filter(Boolean))).slice(0, 50) })} />
                        </Field>
                      )}
                      <div className="sm:col-span-2">
                        <Switch size="sm" checked={f.required} onChange={v => updateField(i, { required: v })} disabled={ro || isPhone} label={t('required')} />
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </Card>

        <Card>
          <SectionTitle title={t('sec_crm')} subtitle={t('crm_desc')} as="h3" />
          <div className="mt-4 grid gap-5">
            <Field label={t('tags')} hint={t('tags_hint')}>
              <Input dir="auto" value={d.tags} onChange={e => set('tags', e.target.value)} placeholder={t('tags_ph')} disabled={ro} />
            </Field>
            {pipelines.length ? (
              <>
                <Switch checked={d.create_deal} onChange={v => set('create_deal', v)} disabled={ro} label={t('create_deal')} />
                {d.create_deal && (
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label={t('pipeline')}>
                      <Select value={d.pipeline_id} onChange={e => setD(x => ({ ...x, pipeline_id: e.target.value, stage_id: '' }))} disabled={ro} placeholder={t('pipeline_ph')}
                        options={pipelines.map(p => ({ value: p.id, label: p.name }))} />
                    </Field>
                    <Field label={t('stage')}>
                      <Select value={d.stage_id} onChange={e => set('stage_id', e.target.value)} disabled={ro || !pipeline}>
                        <option value="">{t('stage_first')}</option>
                        {(pipeline?.stages || []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </Select>
                    </Field>
                    <Field label={t('deal_title')} hint={t('deal_title_hint')} className="sm:col-span-2">
                      <Input dir="auto" value={d.deal_title} maxLength={200} onChange={e => set('deal_title', e.target.value)} placeholder="{name} · {form}" disabled={ro} />
                    </Field>
                  </div>
                )}
              </>
            ) : <p className="rounded-field border border-dashed border-line-strong px-4 py-3 text-sm text-muted">{t('no_pipelines')}</p>}
          </div>
        </Card>

        <Card>
          <SectionTitle title={t('sec_welcome')} subtitle={t('welcome_desc')} as="h3" />
          <div className="mt-4 grid gap-5">
            {numbers.length ? (
              <>
                <Switch checked={d.welcome_enabled} onChange={v => set('welcome_enabled', v)} disabled={ro} label={t('welcome_enabled')} />
                {d.welcome_enabled && (
                  <>
                    <Field label={t('number')}>
                      <Select value={d.instance_id} onChange={e => set('instance_id', e.target.value)} disabled={ro} placeholder={t('number_ph')}
                        options={numbers.map(n => ({ value: n.id, label: numberLabel(n) }))} />
                    </Field>
                    <Field label={t('welcome_text')} hint={t('welcome_hint')} required>
                      <Textarea dir="auto" rows={3} value={d.welcome_text} maxLength={1000} showCount onChange={e => set('welcome_text', e.target.value)} placeholder={t('welcome_ph')} disabled={ro} />
                    </Field>
                    <Field label={t('consent_text')} hint={t('consent_hint')}>
                      <Input dir="auto" value={d.consent_text} maxLength={500} onChange={e => set('consent_text', e.target.value)} disabled={ro} />
                    </Field>
                  </>
                )}
              </>
            ) : <p className="rounded-field border border-dashed border-line-strong px-4 py-3 text-sm text-muted">{t('no_numbers')}</p>}
          </div>
        </Card>

        <Card>
          <SectionTitle title={t('sec_after')} as="h3" />
          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            <Field label={t('submit_label')}><Input dir="auto" value={d.submit_label} maxLength={60} onChange={e => set('submit_label', e.target.value)} disabled={ro} /></Field>
            <Field label={t('redirect_url')} hint={t('redirect_hint')}>
              <Input dir="ltr" type="url" value={d.redirect_url} maxLength={1000} onChange={e => set('redirect_url', e.target.value)} placeholder="https://" disabled={ro} />
            </Field>
            <Field label={t('success_message')} className="sm:col-span-2">
              <Textarea dir="auto" rows={2} value={d.success_message} maxLength={500} onChange={e => set('success_message', e.target.value)} disabled={ro} />
            </Field>
          </div>
        </Card>

        <Card>
          <SectionTitle title={t('sec_style')} as="h3" />
          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            <Field label={t('color')} className="sm:col-span-2"><ColorField value={d.style.color} onChange={c => setStyle('color', c)} label={t('color')} swatches={COLORS} disabled={ro} /></Field>
            <Field label={t('radius')}>
              <div className="flex items-center gap-3">
                <input type="range" min={0} max={24} value={d.style.radius} onChange={e => setStyle('radius', Number(e.target.value))} disabled={ro} aria-label={t('radius')}
                  className="h-2 flex-1 cursor-pointer accent-brand-teal" />
                <span className="w-14 text-end text-sm tabular-nums text-muted">{t('radius_value', { n: d.style.radius })}</span>
              </div>
            </Field>
            <Field label={t('theme')}>
              <Tabs variant="segmented" size="sm" idPrefix="form-theme" className="self-start" value={d.style.theme} onChange={v => !ro && setStyle('theme', v as FormStyle['theme'])} aria-label={t('theme')}
                tabs={[{ id: 'light', label: t('theme_light') }, { id: 'dark', label: t('theme_dark') }, { id: 'auto', label: t('theme_auto') }]} />
            </Field>
            <Field label={t('language')} hint={t('language_hint')} className="sm:col-span-2">
              <Select value={d.style.language} onChange={e => setStyle('language', e.target.value as EmbedLang)} disabled={ro}
                options={LANGS.map(l => ({ value: l, label: tc(`lang_${l}` as 'lang_auto') }))} />
            </Field>
          </div>
        </Card>

        {form && (
          <Card>
            <SectionTitle title={t('embed_title')} subtitle={t('embed_desc')} as="h3" />
            <CodeBlock code={formCode(form.public_id)} className="mt-4" copiedMessage={t('code_copied')} />
          </Card>
        )}

        {canEdit && (form ? <SaveBar dirty={dirty} saving={save.isLoading} onSave={() => save.mutate()} onDiscard={() => setD(initial)} label={saveLabel} />
          : (
            <div className="sticky bottom-3 z-20 flex justify-end gap-2 rounded-panel border border-line bg-surface/95 px-4 py-3 shadow-dropdown backdrop-blur">
              <Button variant="ghost" size="sm" href="/dashboard/lead-capture">{tc('discard')}</Button>
              <Button size="sm" onClick={() => save.mutate()} loading={save.isLoading} disabled={!d.name.trim()}>{saveLabel}</Button>
            </div>
          ))}
      </div>

      <aside className="xl:sticky xl:top-20 xl:self-start" aria-label={tc('preview')}>
        <h3 className="text-sm font-semibold text-ink">{tc('preview')}</h3>
        <p className="mb-3 text-xs text-muted">{tc('preview_hint')}</p>
        <div className={cn('rounded-panel border border-line p-4 sm:p-6', d.style.theme === 'dark' ? 'bg-[#07130F]' : 'bg-[#F4F7F8] dark:bg-surface-2')}>
          <FormPreview lang={previewLang} form={{ fields: d.fields, style: d.style, submit_label: d.submit_label, consent: d.welcome_enabled && d.instance_id ? d.consent_text : null }} />
        </div>
      </aside>
    </div>
  )
}
