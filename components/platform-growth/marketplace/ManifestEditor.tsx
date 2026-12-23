// Partner manifest editor: a form and the raw JSON, kept in sync.
import { useEffect, useState } from 'react'
import { ExclamationTriangleIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Input, Select, Tabs, Textarea } from '@/components/ui'
import { CurrencyField } from '@/components/CurrencyField'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/marketplace-publish'
import mkt from '@/locales/dashboard/platform-growth/marketplace'
import { MKT_CATEGORIES, MKT_KINDS, MKT_LANGS, MKT_LIMITS, MKT_SCOPES, type ManifestError, type MktLang } from '@/lib/platform-growth/marketplace/core'
import { scopeLabel } from './shared'

export type Draft = Record<string, unknown> & {
  name?: string; slug?: string; version?: string; kind?: string; category?: string
  tagline?: Partial<Record<MktLang, string>>; description?: Partial<Record<MktLang, string>>
  pricing?: { model: string; amount?: number | string; currency?: string }
  scopes?: string[]; install_webhook_url?: string; support_email?: string; privacy_url?: string; website_url?: string; icon_url?: string
  template?: { quick_replies: { title: string; message: string; shortcut?: string }[] }
}

export const EMPTY_DRAFT: Draft = {
  name: '', slug: '', version: '1.0.0', kind: 'integration', category: 'other', tagline: {}, description: {},
  pricing: { model: 'free' }, scopes: [], install_webhook_url: '', support_email: '', privacy_url: '', website_url: '', icon_url: '',
}

/** Removes empty optional fields so the JSON stays readable. */
export function cleanDraft(d: Draft): Draft {
  const out: Draft = { ...d }
  for (const k of ['slug', 'install_webhook_url', 'privacy_url', 'website_url', 'icon_url'] as const) if (!out[k]) delete out[k]
  if (out.kind !== 'template') delete out.template
  return out
}

type PMsg = keyof typeof messages.en

const FIELD_LABEL: Record<string, PMsg> = {
  name: 'f_name', slug: 'f_slug', version: 'f_version', kind: 'f_kind', category: 'f_category', tagline: 'f_tagline', description: 'f_description',
  pricing: 'f_pricing', scopes: 'f_scopes', install_webhook_url: 'f_webhook', support_email: 'f_support', privacy_url: 'f_privacy',
  website_url: 'f_website', icon_url: 'f_icon', template: 'f_template',
}

export function ManifestErrors({ errors }: { errors: ManifestError[] }) {
  const { t } = useT(messages)
  if (!errors.length) return null
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-card border border-danger/25 bg-danger-bg px-4 py-3 text-sm text-danger">
      <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-medium">{t('errors_title')}</p>
        <ul className="mt-1 list-disc ps-5">
          {errors.map((e, i) => {
            const root = e.field.split('.')[0]
            const label = FIELD_LABEL[root] ? t(FIELD_LABEL[root]) : e.field
            const item = e.field.match(/quick_replies\.(\d+)\.(\w+)/)
            const code = `e_${e.code}` as PMsg
            return <li key={i}>{label}{item ? ` #${Number(item[1]) + 1} (${t(`f_qr_${item[2]}` as PMsg)})` : ''}: {(messages.en as Record<string, string>)[code] ? t(code) : e.code}</li>
          })}
        </ul>
      </div>
    </div>
  )
}

/** The typed JSON as a manifest; null while it is not a JSON object. */
export function parseDraft(json: string): Draft | null {
  try {
    const v: unknown = JSON.parse(json)
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Draft : null
  } catch { return null }
}

/** onValid(false): the JSON box holds something that cannot be saved. */
export function ManifestEditor({ value, onChange, onValid }: { value: Draft; onChange: (d: Draft) => void; onValid?: (ok: boolean) => void }) {
  const { t } = useT(messages)
  const { t: tm, lang } = useT(mkt)
  const [mode, setMode] = useState<'form' | 'json'>('form')
  const [json, setJson] = useState('')
  const [jsonErr, setJsonErr] = useState(false)
  const [tl, setTl] = useState<MktLang>((MKT_LANGS as readonly string[]).includes(lang) ? lang as MktLang : 'en')
  useEffect(() => { if (mode === 'json') setJson(JSON.stringify(cleanDraft(value), null, 2)) }, [mode]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { onValid?.(!jsonErr) }, [jsonErr]) // eslint-disable-line react-hooks/exhaustive-deps
  const takeJson = (text: string) => {
    const draft = parseDraft(text)
    setJsonErr(!draft)
    if (draft) onChange(draft)
    return !!draft
  }

  const set = (patch: Partial<Draft>) => onChange({ ...value, ...patch })
  const qrs = value.template?.quick_replies || []
  const setQr = (i: number, patch: Partial<{ title: string; message: string; shortcut: string }>) =>
    set({ template: { quick_replies: qrs.map((q, j) => (j === i ? { ...q, ...patch } : q)) } })

  return (
    <div className="flex flex-col gap-5">
      <Tabs size="sm" variant="segmented" value={mode} onChange={id => {
        if (id === 'form' && mode === 'json' && !takeJson(json)) return
        setMode(id as 'form' | 'json')
      }} tabs={[{ id: 'form', label: t('tab_form') }, { id: 'json', label: t('tab_json') }]} />

      {mode === 'json' ? (
        <Field label={t('tab_json')} hint={t('json_hint')} error={jsonErr ? t('json_invalid') : undefined}>
          <Textarea dir="ltr" rows={20} spellCheck={false} className="font-mono text-xs" value={json}
            onChange={e => { setJson(e.target.value); takeJson(e.target.value) }} />
        </Field>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('f_name')} required><Input value={value.name || ''} maxLength={MKT_LIMITS.name} onChange={e => set({ name: e.target.value })} /></Field>
            <Field label={t('f_slug')} hint={t('f_slug_hint')}><Input dir="ltr" value={value.slug || ''} maxLength={MKT_LIMITS.slug} onChange={e => set({ slug: e.target.value.toLowerCase() })} /></Field>
            <Field label={t('f_kind')}>
              <Select value={value.kind || 'integration'} onChange={e => set({ kind: e.target.value, ...(e.target.value === 'template' && !value.template ? { template: { quick_replies: [{ title: '', message: '' }] } } : {}) })}
                options={MKT_KINDS.map(k => ({ value: k, label: tm(`kind_${k}`) }))} />
            </Field>
            <Field label={t('f_category')}>
              <Select value={value.category || 'other'} onChange={e => set({ category: e.target.value })} options={MKT_CATEGORIES.map(c => ({ value: c, label: tm(`cat_${c}`) }))} />
            </Field>
          </div>

          <div className="flex flex-col gap-3 rounded-card border border-line-soft p-4">
            <Tabs size="sm" variant="pills" value={tl} onChange={id => setTl(id as MktLang)}
              tabs={MKT_LANGS.map(l => ({ id: l, label: <span className="inline-flex items-center gap-1">{l.toUpperCase()}{l === 'en' ? <span className="text-danger" aria-hidden="true">*</span> : value.tagline?.[l] ? <span className="h-1.5 w-1.5 rounded-full bg-brand-teal" aria-hidden="true" /> : null}</span> }))} />
            <Field label={t('f_tagline')} hint={t('f_tagline_hint')} required={tl === 'en'}>
              <Input dir={tl === 'ar' ? 'rtl' : 'ltr'} lang={tl} maxLength={MKT_LIMITS.tagline} value={value.tagline?.[tl] || ''} onChange={e => set({ tagline: { ...value.tagline, [tl]: e.target.value } })} />
            </Field>
            <Field label={t('f_description')} required={tl === 'en'}>
              <Textarea dir={tl === 'ar' ? 'rtl' : 'ltr'} lang={tl} rows={5} maxLength={MKT_LIMITS.description} value={value.description?.[tl] || ''} onChange={e => set({ description: { ...value.description, [tl]: e.target.value } })} />
            </Field>
          </div>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-medium text-ink">{t('f_pricing')}</legend>
            <div className="flex flex-wrap gap-2">
              {(['free', 'one_time'] as const).map(m => (
                <label key={m} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm ${value.pricing?.model === m ? 'border-brand-teal bg-chip/40' : 'border-line'}`}>
                  <input type="radio" name="pricing" className="accent-[#12B5BE]" checked={(value.pricing?.model || 'free') === m}
                    onChange={() => set({ pricing: m === 'free' ? { model: 'free' } : { model: 'one_time', amount: value.pricing?.amount || 10, currency: value.pricing?.currency || 'USD' } })} />
                  {t(m === 'free' ? 'f_free' : 'f_one_time')}
                </label>
              ))}
            </div>
            {value.pricing?.model === 'one_time' && (
              <div className="grid max-w-sm grid-cols-2 gap-3">
                <Field label={t('f_amount')}><Input type="number" dir="ltr" min={MKT_LIMITS.priceMin} max={MKT_LIMITS.priceMax} step="0.01" value={String(value.pricing.amount ?? '')} onChange={e => set({ pricing: { ...value.pricing!, amount: e.target.value } })} /></Field>
                <CurrencyField label={t('f_currency')} value={value.pricing.currency ?? 'USD'} onChange={currency => set({ pricing: { ...value.pricing!, currency } })} />
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend className="text-sm font-medium text-ink">{t('f_scopes')}</legend>
            <p className="mb-2 mt-0.5 text-xs text-muted">{t('f_scopes_hint')}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {MKT_SCOPES.map(s => (
                <div key={s} className="rounded-xl border border-line-soft bg-surface-2 px-3 py-2.5">
                  <Checkbox checked={(value.scopes || []).includes(s)} label={scopeLabel(tm, s)} description={<code dir="ltr" className="font-mono text-2xs">{s}</code>}
                    onChange={e => set({ scopes: e.target.checked ? [...(value.scopes || []), s] : (value.scopes || []).filter(x => x !== s) })} />
                </div>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('f_webhook')} hint={t('f_webhook_hint')} className="sm:col-span-2">
              <Input dir="ltr" type="url" placeholder="https://" value={value.install_webhook_url || ''} onChange={e => set({ install_webhook_url: e.target.value })} />
            </Field>
            <Field label={t('f_support')} required><Input dir="ltr" type="email" value={value.support_email || ''} onChange={e => set({ support_email: e.target.value })} /></Field>
            <Field label={t('f_privacy')}><Input dir="ltr" type="url" placeholder="https://" value={value.privacy_url || ''} onChange={e => set({ privacy_url: e.target.value })} /></Field>
            <Field label={t('f_website')}><Input dir="ltr" type="url" placeholder="https://" value={value.website_url || ''} onChange={e => set({ website_url: e.target.value })} /></Field>
            <Field label={t('f_icon')} hint={t('f_icon_hint')}><Input dir="ltr" type="url" placeholder="https://" value={value.icon_url || ''} onChange={e => set({ icon_url: e.target.value })} /></Field>
            <Field label={t('f_version')}><Input dir="ltr" value={value.version || ''} onChange={e => set({ version: e.target.value })} /></Field>
          </div>

          {value.kind === 'template' && (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-sm font-medium text-ink">{t('f_template')}</legend>
              {qrs.map((q, i) => (
                <div key={i} className="grid gap-3 rounded-card border border-line-soft p-3 sm:grid-cols-[1fr_160px_auto]">
                  <Field label={t('f_qr_title')}><Input value={q.title} maxLength={MKT_LIMITS.qrTitle} onChange={e => setQr(i, { title: e.target.value })} /></Field>
                  <Field label={t('f_qr_shortcut')}><Input dir="ltr" value={q.shortcut || ''} maxLength={MKT_LIMITS.qrShortcut} onChange={e => setQr(i, { shortcut: e.target.value })} /></Field>
                  <div className="flex items-end"><Button variant="ghost" size="icon-sm" icon={TrashIcon} aria-label={t('f_qr_remove')} onClick={() => set({ template: { quick_replies: qrs.filter((_, j) => j !== i) } })} /></div>
                  <Field label={t('f_qr_message')} className="sm:col-span-3"><Textarea rows={2} dir="auto" maxLength={MKT_LIMITS.qrMessage} value={q.message} onChange={e => setQr(i, { message: e.target.value })} /></Field>
                </div>
              ))}
              {qrs.length < MKT_LIMITS.quickReplies && (
                <div><Button variant="secondary" size="sm" icon={PlusIcon} onClick={() => set({ template: { quick_replies: [...qrs, { title: '', message: '' }] } })}>{t('f_qr_add')}</Button></div>
              )}
            </fieldset>
          )}
        </>
      )}
    </div>
  )
}
