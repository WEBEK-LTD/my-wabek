import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BoltIcon, CalendarDaysIcon, ChatBubbleBottomCenterTextIcon, CheckCircleIcon, ClipboardDocumentIcon, Cog6ToothIcon, DocumentTextIcon,
  ExclamationTriangleIcon, IdentificationIcon, PlusIcon, RocketLaunchIcon, Squares2X2Icon, XMarkIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, Field, Input, PageHeader, Select, Skeleton, Switch, Tabs, Textarea, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { CurrencyField } from '@/components/CurrencyField'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/wa-flows/builder'
import common from '@/locales/dashboard/wa-flows/common'
import { defaultMessage } from '@/lib/wa-flows/texts'
import { FlowsGate, LANG_NAMES, STATUS_TONE, useFlowErrText, type FieldMode, type FlowItem, type FlowKind, type FlowsOverview } from '@/components/wa-flows/shared'
import { FlowScreens, MessageBubble } from '@/components/wa-flows/FlowPreview'
import { stableJson } from '@/lib/stable-json'

type Lang = 'en' | 'ar' | 'fr' | 'tr'
const LANGS: Lang[] = ['en', 'ar', 'fr', 'tr']
const MODES: FieldMode[] = ['off', 'optional', 'required']
const QUOTE_FIELDS = ['product', 'quantity', 'budget', 'deadline', 'notes'] as const
const MAX_CUSTOM = 5
const MAX_OPTIONS = 50

interface Contact { email: FieldMode; custom: { key: string; required: boolean }[] }
interface Form {
  name: string; instance_id: string; language: Lang; header_text: string; body_text: string; cta_text: string
  settings: Record<string, any>
}

function defaultSettings(kind: FlowKind, o: FlowsOverview): Record<string, any> {
  const contact: Contact = { email: 'optional', custom: [] }
  if (kind === 'booking') return { service_ids: [], days_ahead: 14, notes: true, contact }
  const p = o.pipelines?.find(x => x.is_default) || o.pipelines?.[0]
  return {
    pipeline_id: p?.id || null, stage_id: null, currency: p?.currency || 'USD', products: [], contact,
    fields: { product: 'required', quantity: 'optional', budget: 'optional', deadline: 'optional', notes: 'optional' },
  }
}

function Section({ icon, title, hint, children }: { icon: React.ElementType; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <Card padding="none">
      <CardHeader icon={icon} title={title} divider />
      <div className="flex flex-col gap-4 p-5">
        {hint && <p className="-mt-1 text-sm leading-relaxed text-muted">{hint}</p>}
        {children}
      </div>
    </Card>
  )
}

function ModePicker({ id, value, onChange, disabled, label }: { id: string; value: FieldMode; onChange: (m: FieldMode) => void; disabled?: boolean; label: string }) {
  const { t } = useT(messages)
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-sm font-medium text-ink">{label}</span>
      <Tabs variant="segmented" size="sm" idPrefix={id} aria-label={label} value={value} onChange={v => !disabled && onChange(v as FieldMode)}
        tabs={MODES.map(m => ({ id: m, label: t(`mode_${m}` as 'mode_off'), disabled }))} />
    </div>
  )
}

function Builder({ o, flow, kind }: { o: FlowsOverview; flow: FlowItem | null; kind: FlowKind }) {
  const { t, lang: uiLang } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useFlowErrText()
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('lead_capture', 'edit')
  const ro = !canEdit
  const cloud = (o.instances || []).filter(i => i.cloud)

  const initial: Form = useMemo(() => {
    if (flow) {
      return {
        name: flow.name, instance_id: flow.instance_id || '', language: flow.language,
        header_text: flow.header_text || '', body_text: flow.body_text || '', cta_text: flow.cta_text || '',
        settings: { ...defaultSettings(kind, o), ...flow.settings },
      }
    }
    const language = (LANGS as string[]).includes(uiLang) ? uiLang as Lang : 'en'
    const d = defaultMessage(kind, language)
    return { name: '', instance_id: cloud[0]?.id || '', language, header_text: d.header_text, body_text: d.body_text, cta_text: d.cta_text, settings: defaultSettings(kind, o) }
  }, [flow, kind]) // eslint-disable-line react-hooks/exhaustive-deps
  const [f, setF] = useState<Form>(initial)
  useEffect(() => setF(initial), [initial])
  const dirty = JSON.stringify(f) !== JSON.stringify(initial)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(x => ({ ...x, [k]: v }))
  const setS = (k: string, v: unknown) => setF(x => ({ ...x, settings: { ...x.settings, [k]: v } }))
  const contact: Contact = f.settings.contact || { email: 'optional', custom: [] }
  const setContact = (c: Partial<Contact>) => setS('contact', { ...contact, ...c })

  // Language switch: swap the message texts when they are still the defaults.
  const setLanguage = (l: Lang) => setF(x => {
    const before = defaultMessage(kind, x.language)
    const after = defaultMessage(kind, l)
    return {
      ...x, language: l,
      header_text: x.header_text === before.header_text ? after.header_text : x.header_text,
      body_text: x.body_text === before.body_text ? after.body_text : x.body_text,
      cta_text: x.cta_text === before.cta_text ? after.cta_text : x.cta_text,
    }
  })

  // Live preview (debounced) — the same builder the server publishes with.
  const [previewKey, setPreviewKey] = useState(() => JSON.stringify({ kind, language: f.language, settings: f.settings }))
  useEffect(() => {
    const h = window.setTimeout(() => setPreviewKey(JSON.stringify({ kind, language: f.language, settings: f.settings })), 350)
    return () => window.clearTimeout(h)
  }, [kind, f.language, f.settings])
  const preview = useQuery<{ flow_json: Record<string, any>; errors: string[] }>(['wa-flow-preview', previewKey],
    () => axios.post('/api/wa-flows/preview', JSON.parse(previewKey)).then(r => r.data), { keepPreviousData: true, staleTime: 60_000, retry: false })
  const [ptab, setPtab] = useState('screens')
  const [copied, setCopied] = useState(false)
  const jsonText = preview.data ? JSON.stringify(preview.data.flow_json, null, 2) : ''

  const quote = kind === 'quote'
  const fields = (f.settings.fields || {}) as Record<string, FieldMode>
  const products = (f.settings.products || []) as { id: string; title: string }[]
  const pipeline = o.pipelines?.find(p => p.id === f.settings.pipeline_id)
  const productsMissing = quote && fields.product !== 'off' && products.length === 0
  const errors = {
    name: !f.name.trim() ? t('invalid_name') : null,
    number: !f.instance_id ? t('invalid_number') : null,
    texts: !f.body_text.trim() || !f.cta_text.trim() ? t('invalid_texts') : null,
  }
  // A form customers already received closes when new screens are published, so that is asked first.
  const screens = JSON.stringify({ kind, language: f.language, settings: f.settings })
  const live = flow?.status === 'published' && !!flow.instance_id
  const newScreens = live && (previewKey !== screens || !preview.data ? dirty || !!flow?.pending_changes : stableJson(preview.data.flow_json) !== stableJson(flow?.flow_json))
  const [asking, setAsking] = useState(false)
  const valid = !errors.name && !errors.number && !errors.texts && !productsMissing

  const save = useMutation(async (publish: boolean) => {
    const body = { name: f.name.trim(), instance_id: f.instance_id, language: f.language, settings: f.settings, header_text: f.header_text, body_text: f.body_text, cta_text: f.cta_text }
    let saved: FlowItem
    if (flow) {
      const { instance_id, ...rest } = body
      saved = (await axios.put(`/api/wa-flows/${flow.id}`, instance_id !== flow.instance_id ? body : rest)).data.flow
    } else {
      saved = (await axios.post('/api/wa-flows', { ...body, kind })).data.flow
    }
    // Saved already when publishing fails: the next try must change this flow, not make another one.
    let failed: unknown = null
    if (publish) { try { saved = (await axios.post(`/api/wa-flows/${saved.id}/publish`)).data.flow } catch (e) { failed = e } }
    return { saved, publish, failed }
  }, {
    onSettled: () => setAsking(false),
    onSuccess: ({ saved, publish, failed }) => {
      qc.invalidateQueries('wa-flows'); qc.invalidateQueries('wa-flows-overview'); qc.setQueryData(['wa-flow', saved.id], { flow: saved })
      if (failed) toast.error(t('saved_not_published', { reason: errText(failed, tc('action_failed')) }), { duration: 7000 })
      else if (publish) { if (saved.status === 'published' && !saved.validation_errors?.length) toast.success(tc('toast_published')); else toast.error(tc(saved.status === 'published' ? 'toast_changes_failed' : 'toast_publish_errors')) }
      else toast.success(t('saved'))
      if (!flow) router.replace(`/dashboard/wa-flows/${saved.id}`)
    },
    onError: (e: unknown) => void toast.error(errText(e, tc('action_failed'))),
  })

  // Sample values for the screens preview.
  const firstService = (f.settings.service_ids?.length ? o.services?.find(s => f.settings.service_ids.includes(s.id)) : o.services?.find(s => s.is_public))?.name
  const sampleDate = useMemo(() => {
    try { return new Intl.DateTimeFormat(f.language === 'ar' ? 'ar-u-nu-latn' : f.language, { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(Date.now() + 2 * 86400_000)) } catch { return '' }
  }, [f.language])
  const sample: Record<string, string> = { summary: `${firstService || t('sample_service')} · ${sampleDate}`, __service: firstService || t('sample_service'), __slot: '10:30', __date: sampleDate }
  for (const p of QUOTE_FIELDS) sample[p] = ''
  const metaErrors = flow?.status === 'error' || flow?.status === 'published' ? flow.validation_errors || [] : []
  const title = flow ? (flow.name || t('edit_title')) : t(kind === 'booking' ? 'new_booking_title' : 'new_quote_title')

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-6">
      <PageHeader back={{ href: '/dashboard/wa-flows', label: t('back') }} title={title}
        description={flow ? undefined : undefined}
        actions={canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {flow && <Badge tone={STATUS_TONE[flow.status]} dot>{tc(`status_${flow.status}` as 'status_draft')}</Badge>}
            {dirty && <span className="text-xs text-muted">{t('unsaved')}</span>}
            <div className="hidden gap-2 lg:flex">
              <Button variant="secondary" onClick={() => save.mutate(false)} loading={save.isLoading && save.variables === false} disabled={!valid || (!dirty && !!flow)}>{t('save')}</Button>
              <Button icon={RocketLaunchIcon} onClick={() => (newScreens ? setAsking(true) : save.mutate(true))} loading={save.isLoading && save.variables === true} disabled={!valid || (live && !dirty && !flow?.pending_changes)}>{t('save_publish')}</Button>
            </div>
          </div>
        )} />

      {flow && !flow.instance_id && flow.status !== 'deprecated' && (
        <p className="flex items-start gap-2 rounded-card border border-warning/30 bg-warning-bg p-4 text-sm text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('number_gone')}</p>
      )}
      {live && (dirty || flow?.pending_changes) && (
        <p className="flex items-start gap-2 rounded-card border border-line bg-surface-2 p-4 text-sm text-body"><BoltIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />{t(quote ? 'published_note_quote' : 'published_note_booking')}</p>
      )}
      {metaErrors.length > 0 && (
        <div role="alert" className="rounded-card border border-danger/25 bg-danger-bg p-4 text-sm text-danger">
          <p className="mb-1.5 flex items-center gap-2 font-semibold"><ExclamationTriangleIcon className="h-5 w-5" aria-hidden="true" />{t('errors_title')}</p>
          {flow?.status === 'published' && <p className="mb-1.5 text-xs">{tc('live_kept')}</p>}
          <ul className="list-inside list-disc text-xs">{metaErrors.slice(0, 10).map((e, i) => <li key={i} dir="ltr" className="break-words">{e.message || e.error}{e.line ? ` (${tc('validation_line', { n: e.line })})` : ''}</li>)}</ul>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Section icon={Cog6ToothIcon} title={t('sec_basics')}>
            <Field label={t('f_name')} hint={t('f_name_hint')} required error={f.name && errors.name ? errors.name : undefined}>
              <Input value={f.name} maxLength={120} placeholder={t('f_name_ph')} disabled={ro} onChange={e => set('name', e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('f_number')} hint={t('f_number_hint')} required>
                <Select value={f.instance_id} placeholder={t('f_number_pick')} disabled={ro || live} onChange={e => set('instance_id', e.target.value)}
                  options={(o.instances || []).map(i => ({ value: i.id, label: i.cloud ? (i.display_name || i.phone_number || i.id) : t('f_number_web', { name: i.display_name || i.phone_number || '' }), disabled: !i.cloud }))} />
              </Field>
              <Field label={t('f_language')} hint={t('f_language_hint')}>
                <Select value={f.language} disabled={ro} onChange={e => setLanguage(e.target.value as Lang)} options={LANGS.map(l => ({ value: l, label: LANG_NAMES[l] }))} />
              </Field>
            </div>
          </Section>

          <Section icon={ChatBubbleBottomCenterTextIcon} title={t('sec_message')} hint={t('sec_message_hint')}>
            <Field label={t('f_header')} hint={t('chars', { n: f.header_text.length, max: 60 })}>
              <Input value={f.header_text} maxLength={60} disabled={ro} dir="auto" onChange={e => set('header_text', e.target.value)} />
            </Field>
            <Field label={t('f_body')} required hint={t('chars', { n: f.body_text.length, max: 1024 })}>
              <Textarea rows={3} value={f.body_text} maxLength={1024} disabled={ro} dir="auto" onChange={e => set('body_text', e.target.value)} />
            </Field>
            <Field label={t('f_cta')} required hint={t('chars', { n: f.cta_text.length, max: 30 })}>
              <Input value={f.cta_text} maxLength={30} disabled={ro} dir="auto" onChange={e => set('cta_text', e.target.value)} />
            </Field>
          </Section>

          {kind === 'booking' ? (
            <Section icon={CalendarDaysIcon} title={t('sec_booking')}>
              {!o.appointments ? (
                <p className="flex items-start gap-2 rounded-xl bg-warning-bg p-3 text-sm text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('appointments_off')}</p>
              ) : !(o.services || []).length ? (
                <EmptyState size="sm" icon={Squares2X2Icon} title={t('no_services_title')} description={t('no_services_desc')}
                  action={<Button size="sm" variant="secondary" href="/dashboard/appointments/services">{t('open_services')}</Button>} />
              ) : (
                <>
                  <Field label={t('f_services')} hint={t('f_services_hint')}>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {(o.services || []).map(s => (
                        <Checkbox key={s.id} disabled={ro} checked={(f.settings.service_ids || []).includes(s.id)}
                          label={<span dir="auto">{s.name}</span>} description={t('minutes', { n: s.duration_min })}
                          onChange={e => setS('service_ids', e.target.checked ? [...(f.settings.service_ids || []), s.id] : (f.settings.service_ids || []).filter((x: string) => x !== s.id))} />
                      ))}
                    </div>
                  </Field>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field label={t('f_days')}>
                      <Input type="number" min={1} max={60} dir="ltr" disabled={ro} value={String(f.settings.days_ahead ?? 14)} onChange={e => setS('days_ahead', Math.max(1, Math.min(60, Number(e.target.value) || 1)))} />
                    </Field>
                    <div className="flex items-end pb-2"><Switch size="sm" disabled={ro} checked={f.settings.notes !== false} onChange={v => setS('notes', v)} label={t('f_notes')} /></div>
                  </div>
                  <p className="flex items-start gap-2 rounded-xl bg-chip p-3 text-xs leading-relaxed text-chip-ink"><BoltIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('endpoint_note')}</p>
                </>
              )}
            </Section>
          ) : (
            <Section icon={DocumentTextIcon} title={t('sec_quote')}>
              {!o.crm ? (
                <p className="flex items-start gap-2 rounded-xl bg-warning-bg p-3 text-sm text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('crm_off')}</p>
              ) : (
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label={t('f_pipeline')}>
                    <Select value={f.settings.pipeline_id || ''} disabled={ro} onChange={e => { const p = o.pipelines?.find(x => x.id === e.target.value); setF(x => ({ ...x, settings: { ...x.settings, pipeline_id: e.target.value || null, stage_id: null, currency: p?.currency || x.settings.currency } })) }}
                      options={(o.pipelines || []).map(p => ({ value: p.id, label: p.name }))} />
                  </Field>
                  <Field label={t('f_stage')}>
                    <Select value={f.settings.stage_id || ''} disabled={ro} onChange={e => setS('stage_id', e.target.value || null)}
                      options={[{ value: '', label: t('f_stage_first') }, ...(pipeline?.stages || []).map(s => ({ value: s.id, label: s.name }))]} />
                  </Field>
                  <CurrencyField label={t('f_currency')} value={f.settings.currency || ''} disabled={ro} onChange={v => setS('currency', v)} />
                </div>
              )}
              <div className="flex flex-col divide-y divide-line-soft rounded-xl border border-line">
                {QUOTE_FIELDS.map(k => (
                  <div key={k} className="p-3">
                    <ModePicker id={`qf-${k}`} label={t(`fld_${k}` as 'fld_product')} value={fields[k] || 'off'} disabled={ro} onChange={m => setS('fields', { ...fields, [k]: m })} />
                  </div>
                ))}
              </div>
              {fields.product !== 'off' && (
                <ProductChoices products={products} catalog={o.products || []} disabled={ro} onChange={p => setS('products', p)} missing={productsMissing} />
              )}
            </Section>
          )}

          <Section icon={IdentificationIcon} title={t('sec_contact')} hint={t('contact_name_always')}>
            <ModePicker id="c-email" label={t('f_email')} value={contact.email} disabled={ro} onChange={m => setContact({ email: m })} />
            <CustomFields value={contact.custom} defs={o.custom_fields || []} disabled={ro} onChange={c => setContact({ custom: c })} />
          </Section>
        </div>

        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-20">
          <Card padding="none">
            <CardHeader title={t('preview_title')} divider
              action={preview.data && (preview.data.errors.length
                ? <Badge size="sm" tone="danger" icon={ExclamationTriangleIcon}>{t('json_invalid', { n: preview.data.errors.length })}</Badge>
                : <Badge size="sm" tone="success" icon={CheckCircleIcon}>{t('json_valid')}</Badge>)} />
            <div className="flex flex-col gap-4 p-5">
              <MessageBubble header={f.header_text} body={f.body_text} cta={f.cta_text} lang={f.language} />
              <Tabs variant="pills" size="sm" idPrefix="wfp" value={ptab} onChange={setPtab} aria-label={t('preview_title')}
                tabs={[{ id: 'screens', label: t('tab_screens') }, { id: 'json', label: t('tab_json') }]} />
              {preview.isError ? <LoadError size="sm" title={t('preview_error')} onRetry={() => preview.refetch()} /> : !preview.data ? (
                <div className="flex gap-4" aria-busy="true"><Skeleton className="h-[440px] w-[250px] rounded-[26px]" /><Skeleton className="hidden h-[440px] w-[250px] rounded-[26px] sm:block" /></div>
              ) : ptab === 'screens' ? (
                <FlowScreens json={preview.data.flow_json as never} lang={f.language} sample={sample} optionalLabel={t('optional')} screenLabel={n => t('screen_n', { n })} liveLabel={t('live_times')} />
              ) : (
                <div className="relative">
                  <Button size="xs" variant="secondary" icon={copied ? CheckCircleIcon : ClipboardDocumentIcon} className="absolute end-2 top-2 z-10"
                    onClick={() => { navigator.clipboard?.writeText(jsonText).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }).catch(() => {}) }}>
                    {copied ? t('copied') : t('copy')}
                  </Button>
                  <pre dir="ltr" className="max-h-[480px] overflow-auto rounded-xl bg-[#04282C] p-4 text-[11px] leading-relaxed text-[#CDEFEA]"><code>{jsonText}</code></pre>
                  {preview.data.errors.length > 0 && (
                    <ul className="mt-3 list-inside list-disc text-xs text-danger" dir="ltr">{preview.data.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                  )}
                </div>
              )}
            </div>
          </Card>
        </div>
      </div>

      <ConfirmDialog open={asking} onClose={() => setAsking(false)} onConfirm={() => save.mutate(true)} loading={save.isLoading}
        title={tc('republish_title')} description={tc('republish_desc')} confirmLabel={tc('republish')} cancelLabel={tc('cancel')} />
      {canEdit && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-line bg-surface/95 p-3 backdrop-blur lg:hidden">
          <Button className="flex-1" variant="secondary" onClick={() => save.mutate(false)} loading={save.isLoading && save.variables === false} disabled={!valid || (!dirty && !!flow)}>{t('save')}</Button>
          <Button className="flex-1" icon={RocketLaunchIcon} onClick={() => (newScreens ? setAsking(true) : save.mutate(true))} loading={save.isLoading && save.variables === true} disabled={!valid || (live && !dirty && !flow?.pending_changes)}>{t('save_publish')}</Button>
        </div>
      )}
    </div>
  )
}

function ProductChoices({ products, catalog, disabled, onChange, missing }: {
  products: { id: string; title: string }[]; catalog: { id: string; name: string }[]; disabled: boolean
  onChange: (p: { id: string; title: string }[]) => void; missing: boolean
}) {
  const { t } = useT(messages)
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const nextId = () => { let n = 1; while (products.some(p => p.id === `o${n}`)) n++; return `o${n}` }
  const full = products.length >= MAX_OPTIONS
  const add = () => { const v = text.trim(); if (!v || full) return; onChange([...products, { id: nextId(), title: v.slice(0, 80) }]); setText(''); inputRef.current?.focus() }
  const available = catalog.filter(c => !products.some(p => p.id === c.id))
  return (
    <Field label={t('f_products')} hint={t('f_products_hint', { n: MAX_OPTIONS })} error={missing ? t('products_empty') : undefined}>
      <div className="flex flex-col gap-3">
        {products.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {products.map(p => (
              <span key={p.id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-surface-2 py-1 pe-1 ps-3 text-sm text-ink">
                <span className="truncate" dir="auto">{p.title}</span>
                {!disabled && <button type="button" aria-label={t('product_remove', { name: p.title })} onClick={() => onChange(products.filter(x => x.id !== p.id))}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-surface-3 hover:text-ink"><XMarkIcon className="h-3.5 w-3.5" aria-hidden="true" /></button>}
              </span>
            ))}
          </div>
        )}
        {!disabled && !full && (
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex gap-2">
              <Input ref={inputRef} value={text} maxLength={80} placeholder={t('product_ph')} dir="auto" aria-label={t('product_add')} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
              <Button variant="secondary" size="icon" icon={PlusIcon} aria-label={t('product_add')} onClick={add} disabled={!text.trim()} />
            </div>
            {available.length > 0 && (
              <Select value="" aria-label={t('product_from_catalog')} onChange={e => { const c = catalog.find(x => x.id === e.target.value); if (c) onChange([...products, { id: c.id, title: c.name.slice(0, 80) }]) }}
                options={[{ value: '', label: t('product_from_catalog') }, ...available.map(c => ({ value: c.id, label: c.name }))]} />
            )}
          </div>
        )}
      </div>
    </Field>
  )
}

function CustomFields({ value, defs, disabled, onChange }: {
  value: { key: string; required: boolean }[]; defs: { key: string; label: string; type: string }[]; disabled: boolean
  onChange: (v: { key: string; required: boolean }[]) => void
}) {
  const { t } = useT(messages)
  const available = defs.filter(d => !value.some(v => v.key === d.key))
  return (
    <Field label={t('f_custom')} hint={defs.length ? t('custom_max', { n: MAX_CUSTOM }) : undefined}>
      {defs.length === 0 ? <p className="rounded-xl bg-surface-2 p-3 text-sm text-muted">{t('custom_none')}</p> : (
        <div className="flex flex-col gap-2">
          {value.map(v => {
            const d = defs.find(x => x.key === v.key)
            return (
              <div key={v.key} className="flex items-center gap-3 rounded-xl border border-line px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-sm text-ink" dir="auto">{d?.label || v.key}</span>
                <Switch size="sm" disabled={disabled} checked={v.required} label={t('custom_required')} onChange={r => onChange(value.map(x => (x.key === v.key ? { ...x, required: r } : x)))} />
                {!disabled && <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('custom_remove', { name: d?.label || v.key })} onClick={() => onChange(value.filter(x => x.key !== v.key))} />}
              </div>
            )
          })}
          {!disabled && value.length < MAX_CUSTOM && available.length > 0 && (
            <Select value="" aria-label={t('custom_add')} onChange={e => { if (e.target.value) onChange([...value, { key: e.target.value, required: false }]) }}
              options={[{ value: '', label: t('custom_add') }, ...available.map(d => ({ value: d.key, label: d.label }))]} />
          )}
        </div>
      )}
    </Field>
  )
}

function Loader({ o }: { o: FlowsOverview }) {
  const router = useRouter()
  const { t } = useT(messages)
  const id = String(router.query.id || '')
  const isNew = id === 'new'
  const q = useQuery<{ flow: FlowItem }>(['wa-flow', id], () => axios.get(`/api/wa-flows/${id}`).then(r => r.data), { enabled: router.isReady && !isNew && !!id, retry: false })
  if (!router.isReady) return null
  if (isNew) {
    const kind: FlowKind = router.query.kind === 'quote' ? 'quote' : 'booking'
    return <Builder key={`new-${kind}`} o={o} flow={null} kind={kind} />
  }
  if (q.isLoading) return <div className="flex flex-col gap-6" aria-busy="true"><Skeleton className="h-10 w-72" /><div className="grid gap-6 lg:grid-cols-2"><Card><Skeleton lines={8} /></Card><Card><Skeleton lines={8} /></Card></div></div>
  const status = (q.error as { response?: { status?: number } } | null)?.response?.status
  if (status === 404) return <EmptyState variant="card" icon={DocumentTextIcon} title={t('not_found')} action={<Button href="/dashboard/wa-flows" variant="secondary">{t('back')}</Button>} />
  if (q.isError || !q.data) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  return <Builder key={q.data.flow.id} o={o} flow={q.data.flow} kind={q.data.flow.kind} />
}

export default function WaFlowBuilderPage() {
  const { t } = useT(common)
  return (
    <DashboardLayout title={t('title')}>
      <FlowsGate>{o => <Loader o={o} />}</FlowsGate>
    </DashboardLayout>
  )
}
