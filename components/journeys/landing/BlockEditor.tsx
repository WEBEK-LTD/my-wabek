// One block's settings in the landing-page editor.
import React, { useRef } from 'react'
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, DocumentDuplicateIcon, ExclamationTriangleIcon, PlusIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { StarIcon } from '@heroicons/react/24/solid'
import { Button, Field, Input, ParsedInput, Select, Switch, Textarea, cn } from '@/components/ui'
import { toLatinDigits } from '@/lib/bot-text'
import { useT } from '@/lib/i18n-local'
import { SOCIAL_NETWORKS, formFieldKey, linkProblems, type Block, type FormField, type KnownKey } from '@/lib/journeys/landing-blocks'
import messages from '@/locales/dashboard/journeys/landing'
import { BLOCK_ICON } from './blockMeta'
import { ImageField } from './ImageField'

const formatOptions = (v: string[]) => v.join(', ')
const parseOptions = (text: string) => text.split(/[,،]/).map(o => o.trim()).filter(Boolean)

export interface Sources {
  /** Fields the account's contacts and forms use already. */
  fields: KnownKey[]
  products: Array<{ id: string; name: string; price: number; currency: string; image_url: string | null }>
  reviews: Array<{ id: string; name: string | null; rating: number; feedback: string }>
  numbers: Array<{ id: string; label: string; phone: string; connected: boolean; is_default: boolean }>
  booking_path: string | null
  pipelines: Array<{ id: string; name: string; stages: Array<{ id: string; name: string }> }>
}

export function BlockEditor({ block, open, onToggle, onChange, onMove, onDuplicate, onDelete, first, last, sources, readOnly, pageId, liveFields }: {
  block: Block; open: boolean; onToggle: () => void; onChange: (b: Block) => void; onMove: (d: -1 | 1) => void; onDuplicate: () => void; onDelete: () => void
  first: boolean; last: boolean; sources: Sources; readOnly: boolean
  pageId: string
  /** Keys of this form's fields on the live page: answers are saved under them already. */
  liveFields?: string[]
}) {
  const { t } = useT(messages)
  const Icon = BLOCK_ICON[block.type]
  // The newest block: an upload ends long after the click that started it.
  const latest = useRef(block)
  latest.current = block
  const set = (patch: Record<string, unknown>) => onChange({ ...latest.current, ...patch })
  const s = (k: string) => (typeof block[k] === 'string' ? (block[k] as string) : '')
  const dis = readOnly
  const problems = linkProblems(block)
  const problem = (field: string) => (problems[field] ? t(problems[field] === 'https' ? 'link_https' : field.endsWith('.label') ? 'label_missing' : 'link_missing') : undefined)
  const text = (k: string, label: string, opts: { dir?: 'ltr' | 'auto'; placeholder?: string; hint?: string; max?: number } = {}) => (
    <Field label={label} hint={opts.hint} error={problem(k)}><Input value={s(k)} disabled={dis} dir={opts.dir || 'auto'} placeholder={opts.placeholder} maxLength={opts.max || 300} onChange={e => set({ [k]: e.target.value })} /></Field>
  )
  const image = (k: string, label: string) => <ImageField label={label} error={problem(k)} value={s(k)} disabled={dis} onChange={v => set({ [k]: v })} />
  const area = (k: string, label: string, max = 3000) => <Field label={label}><Textarea value={s(k)} disabled={dis} rows={4} dir="auto" maxLength={max} onChange={e => set({ [k]: e.target.value })} /></Field>
  const pickList = (k: string, items: Array<{ id: string; label: React.ReactNode }>, max: number, empty: string) => {
    const sel = (block[k] as string[]) || []
    if (!items.length) return <p className="rounded-xl bg-surface-2 p-3 text-xs text-muted">{empty}</p>
    return (
      <ul className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-line p-1.5">
        {items.map(it => {
          const on = sel.includes(it.id)
          return (
            <li key={it.id}>
              <label className={cn('flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-[13px]', on ? 'bg-chip text-chip-ink' : 'hover:bg-surface-2')}>
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[#12B5BE]" checked={on} disabled={dis || (!on && sel.length >= max)}
                  onChange={() => set({ [k]: on ? sel.filter(x => x !== it.id) : [...sel, it.id] })} />
                <span className="min-w-0 flex-1">{it.label}</span>
              </label>
            </li>
          )
        })}
      </ul>
    )
  }

  let body: React.ReactNode = null
  switch (block.type) {
    case 'profile': body = <>{text('name', t('b_name'), { max: 80 })}{area('bio', t('b_bio'), 300)}{image('avatar_url', t('b_avatar'))}</>; break
    case 'hero':
      body = <>
        {text('title', t('b_title'), { max: 120 })}{area('subtitle', t('b_subtitle'), 300)}{image('image_url', t('b_image'))}
        <div className="grid gap-3 sm:grid-cols-2">
          {text('cta_label', t('b_cta_label'), { max: 40 })}
          <Field label={t('b_cta_target')}><Select value={s('cta_target')} disabled={dis} onChange={e => set({ cta_target: e.target.value })}
            options={['whatsapp', 'form', 'booking', 'url'].map(v => ({ value: v, label: t(`cta_${v}` as 'cta_whatsapp') }))} /></Field>
        </div>
        {s('cta_target') === 'url' && text('cta_url', t('b_url'), { dir: 'ltr', placeholder: 'https://' })}
        {s('cta_target') === 'booking' && !sources.booking_path && <p className="rounded-xl bg-warning-bg p-3 text-xs text-warning">{t('booking_not_set')}</p>}
      </>; break
    case 'text': body = <>{text('heading', t('b_heading'), { max: 120 })}{area('body', t('b_body'))}</>; break
    case 'image': body = <>{image('image_url', t('b_image'))}{text('alt', t('b_alt'), { max: 160 })}{text('link', t('b_link'), { dir: 'ltr', placeholder: 'https://' })}</>; break
    case 'products':
      body = <>
        {text('title', t('b_title'), { max: 120 })}
        <Field label={t('b_products')}>{pickList('product_ids', sources.products.map(p => ({ id: p.id, label: <span className="flex items-center justify-between gap-2"><span className="truncate" dir="auto">{p.name}</span><span className="shrink-0 text-2xs text-muted" dir="ltr">{p.price} {p.currency}</span></span> })), 12, t('no_products'))}</Field>
        <Field label={t('b_button')}><Select value={s('button') || 'whatsapp'} disabled={dis} onChange={e => set({ button: e.target.value })} options={[{ value: 'whatsapp', label: t('btn_whatsapp') }, { value: 'link', label: t('btn_link') }]} /></Field>
      </>; break
    case 'booking':
      body = <>{text('title', t('b_title'), { max: 120 })}{text('label', t('b_cta_label'), { max: 40 })}
        <p className={cn('rounded-xl p-3 text-xs', sources.booking_path ? 'bg-surface-2 text-body' : 'bg-warning-bg text-warning')} dir="auto">{sources.booking_path ? t('booking_links_to', { path: sources.booking_path }) : t('booking_not_set')}</p></>; break
    case 'whatsapp':
      body = <>
        {text('label', t('b_cta_label'), { max: 40 })}{area('message', t('b_prefill'), 500)}
        <Field label={t('b_number')} hint={t('b_number_hint')}>
          <Select value={s('number')} disabled={dis} onChange={e => set({ number: e.target.value })}
            options={[{ value: '', label: t('default_number') }, ...sources.numbers.map(n => ({ value: n.phone, label: `${n.label} (+${n.phone})` }))]} />
        </Field>
      </>; break
    case 'testimonials':
      body = <>
        {text('title', t('b_title'), { max: 120 })}
        <Field label={t('b_reviews')} hint={t('b_reviews_hint')}>
          {pickList('review_ids', sources.reviews.map(r => ({ id: r.id, label: <span className="block"><span className="flex gap-0.5 text-[#F5A623]">{Array.from({ length: r.rating }).map((_, i) => <StarIcon key={i} className="h-3 w-3" aria-hidden="true" />)}</span><span className="line-clamp-2 text-xs" dir="auto">{r.feedback}</span></span> })), 12, t('no_reviews'))}
        </Field>
      </>; break
    case 'links': {
      const items = (block.items as Array<{ id: string; label: string; url: string }>) || []
      body = <>
        <ul className="space-y-2">
          {items.map((it, i) => (
            <li key={it.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] gap-x-2 gap-y-1">
              <Input value={it.label} disabled={dis} dir="auto" maxLength={60} invalid={!!problem(`items.${i}.label`)} aria-label={t('b_link_label')} placeholder={t('b_link_label')} onChange={e => set({ items: items.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
              <Input value={it.url} disabled={dis} dir="ltr" invalid={!!problem(`items.${i}.url`)} aria-label={t('b_url')} placeholder="https://" onChange={e => set({ items: items.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })} />
              <Button size="icon" variant="ghost" icon={XMarkIcon} aria-label={t('remove')} disabled={dis} onClick={() => set({ items: items.filter((_, j) => j !== i) })} />
              {(problem(`items.${i}.label`) || problem(`items.${i}.url`)) && <p role="alert" className="col-span-full text-xs text-danger">{problem(`items.${i}.label`) || problem(`items.${i}.url`)}</p>}
            </li>
          ))}
        </ul>
        <Button size="sm" variant="secondary" icon={PlusIcon} disabled={dis || items.length >= 20} onClick={() => set({ items: [...items, { id: Math.random().toString(36).slice(2, 10), label: '', url: '' }] })}>{t('add_link')}</Button>
        <p className="text-2xs text-muted">{t('https_only')}</p>
      </>; break
    }
    case 'social': {
      const items = (block.items as Array<{ network: string; url: string }>) || []
      body = <>
        <ul className="space-y-2">
          {items.map((it, i) => (
            <li key={i} className="grid grid-cols-[140px_minmax(0,1fr)_auto] gap-x-2 gap-y-1">
              <Select value={it.network} disabled={dis} aria-label={t('b_network')} onChange={e => set({ items: items.map((x, j) => (j === i ? { ...x, network: e.target.value } : x)) })}
                options={SOCIAL_NETWORKS.map(n => ({ value: n, label: t(`net_${n}` as 'net_instagram') }))} />
              <Input value={it.url} disabled={dis} dir="ltr" invalid={!!problem(`items.${i}.url`)} aria-label={t('b_url')} placeholder="https://" onChange={e => set({ items: items.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })} />
              <Button size="icon" variant="ghost" icon={XMarkIcon} aria-label={t('remove')} disabled={dis} onClick={() => set({ items: items.filter((_, j) => j !== i) })} />
              {(problem(`items.${i}.label`) || problem(`items.${i}.url`)) && <p role="alert" className="col-span-full text-xs text-danger">{problem(`items.${i}.label`) || problem(`items.${i}.url`)}</p>}
            </li>
          ))}
        </ul>
        <Button size="sm" variant="secondary" icon={PlusIcon} disabled={dis || items.length >= 12} onClick={() => set({ items: [...items, { network: 'instagram', url: '' }] })}>{t('add_social')}</Button>
      </>; break
    }
    case 'form': {
      const fields = (block.fields as FormField[]) || []
      const pid = s('pipeline_id')
      const known = sources.fields.filter(f => f.page_id !== pageId)
      // Until the form is live, a field's key follows its question ("City" → city). Name and WhatsApp keep theirs.
      const change = (i: number, patch: Partial<FormField>) => set({
        fields: fields.map((x, j) => {
          if (j !== i) return x
          const f = { ...x, ...patch }
          if (['name', 'phone'].includes(x.key) || liveFields?.includes(x.key)) return f
          return { ...f, key: formFieldKey(f.label, f.type, fields.filter((_, k) => k !== i).map(o => o.key), known) }
        }),
      })
      const stages = (sources.pipelines.find(p => p.id === pid) || sources.pipelines[0])?.stages || []
      body = <>
        {text('title', t('b_title'), { max: 120 })}
        <Field label={t('b_fields')} hint={t('b_fields_hint')}>
          <ul className="space-y-2">
            {fields.map((f, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2">
                <Input size="sm" className="min-w-0 basis-full sm:flex-1 sm:basis-0" value={f.label} disabled={dis} dir="auto" maxLength={80} aria-label={t('b_field_label')} onChange={e => change(i, { label: e.target.value })} />
                <Select size="sm" value={f.type} disabled={dis || f.key === 'phone'} aria-label={t('b_field_type')} onChange={e => change(i, { type: e.target.value as FormField['type'] })}
                  options={['text', 'email', 'tel', 'textarea', 'select'].map(v => ({ value: v, label: t(`ft_${v}` as 'ft_text') }))} />
                <Switch size="sm" checked={f.required} disabled={dis || f.key === 'phone'} onChange={v => set({ fields: fields.map((x, j) => (j === i ? { ...x, required: v } : x)) })} label={t('b_required')} />
                {f.key !== 'phone' && <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('remove')} disabled={dis} onClick={() => set({ fields: fields.filter((_, j) => j !== i) })} />}
                {f.type === 'select' && <ParsedInput size="sm" className="w-full" value={f.options || []} format={formatOptions} parse={parseOptions} disabled={dis} dir="auto" placeholder={t('b_options')} aria-label={t('b_options')}
                  onChange={options => set({ fields: fields.map((x, j) => (j === i ? { ...x, options } : x)) })} />}
                <span className="w-full font-mono text-2xs text-muted" dir="ltr">{'{{'}{f.key}{'}}'}</span>
              </li>
            ))}
          </ul>
        </Field>
        <Button size="sm" variant="secondary" icon={PlusIcon} disabled={dis || fields.length >= 12} onClick={() => {
          set({ fields: [...fields, { key: formFieldKey(t('new_field'), 'text', fields.map(f => f.key), known), label: t('new_field'), type: 'text', required: false }] })
        }}>{t('add_field')}</Button>
        <div className="grid gap-3 sm:grid-cols-2">{text('submit_label', t('b_submit'), { max: 40 })}{text('tag', t('b_tag'), { max: 60, hint: t('b_tag_hint') })}</div>
        <Field label={t('b_country')} hint={t('b_country_hint')}><Input value={s('country_code')} disabled={dis} dir="ltr" inputMode="numeric" className="w-32" maxLength={4} placeholder="20" onChange={e => set({ country_code: toLatinDigits(e.target.value).replace(/[^0-9]/g, '').replace(/^0+/, '').slice(0, 3) })} /></Field>
        {area('success_message', t('b_success'), 300)}
        {area('consent_text', t('b_consent'), 300)}
        <Switch checked={block.create_deal === true} disabled={dis} onChange={v => set({ create_deal: v })} label={t('b_create_deal')} description={t('b_create_deal_hint')} />
        {block.create_deal === true && sources.pipelines.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('b_pipeline')}><Select value={pid} disabled={dis} onChange={e => set({ pipeline_id: e.target.value, stage_id: '' })} options={[{ value: '', label: t('default_pipeline') }, ...sources.pipelines.map(p => ({ value: p.id, label: p.name }))]} /></Field>
            <Field label={t('b_stage')}><Select value={s('stage_id')} disabled={dis} onChange={e => set({ stage_id: e.target.value })} options={[{ value: '', label: t('first_stage') }, ...stages.map(st => ({ value: st.id, label: st.name }))]} /></Field>
          </div>
        )}
      </>; break
    }
  }
  const title = s('title') || s('heading') || s('name') || s('label')
  return (
    <li className={cn('overflow-hidden rounded-2xl border bg-surface', open ? 'border-brand-teal/60 shadow-card' : 'border-line')}>
      <div className="flex items-center gap-2 p-2.5">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 text-start hover:bg-surface-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-chip text-chip-ink"><Icon className="h-4 w-4" aria-hidden="true" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-semibold text-ink">{t(`block_${block.type}`)}</span>
            {title && <span className="block truncate text-xs text-muted" dir="auto">{title}</span>}
          </span>
          {Object.keys(problems).length > 0 && <ExclamationTriangleIcon className="h-4 w-4 shrink-0 text-danger" role="img" aria-label={t('needs_fix')} />}
          <ChevronDownIcon className={cn('h-4 w-4 shrink-0 text-muted transition', open && 'rotate-180')} aria-hidden="true" />
        </button>
        {!dis && <>
          <Button size="icon-sm" variant="ghost" icon={ArrowUpIcon} aria-label={t('move_up')} disabled={first} onClick={() => onMove(-1)} />
          <Button size="icon-sm" variant="ghost" icon={ArrowDownIcon} aria-label={t('move_down')} disabled={last} onClick={() => onMove(1)} />
        </>}
      </div>
      {open && (
        <div className="space-y-3 border-t border-line-soft p-4">
          {body}
          {!dis && (
            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="ghost" icon={DocumentDuplicateIcon} onClick={onDuplicate}>{t('duplicate')}</Button>
              <Button size="sm" variant="danger-soft" icon={TrashIcon} onClick={onDelete}>{t('remove_block')}</Button>
            </div>
          )}
        </div>
      )}
    </li>
  )
}
