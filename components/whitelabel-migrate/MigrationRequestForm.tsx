// "We migrate you" request form (#130) — in-app (/dashboard/crm/migration) and
// on the public /migrate page. Validation mirrors lib/migration/service.ts.
import { useState } from 'react'
import { PaperAirplaneIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Select, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/whitelabel-migrate/migration-form'
import { DATA_SIZES, RECORD_TYPES, SLOTS, SOURCE_CRMS, validateRequest } from '@/lib/migration/service'

type Key = keyof typeof messages.en
export interface RequestBody extends Record<string, unknown> { language: string }

export function MigrationRequestForm({ initial, onSubmit, honeypot, compact }: {
  initial?: { contact_name?: string; contact_email?: string; company?: string }
  /** Resolves to invalid field names from the server (empty = sent). */
  onSubmit: (body: RequestBody) => Promise<string[]>
  honeypot?: boolean
  compact?: boolean
}) {
  const { t, lang } = useT(messages)
  const [f, setF] = useState({
    source_crm: 'hubspot', source_other: '', data_size: '1k_10k', record_types: ['contacts'] as string[],
    contact_name: initial?.contact_name || '', contact_email: initial?.contact_email || '', contact_phone: '', company: initial?.company || '',
    preferred_date: '', preferred_slot: 'any', notes: '', website: '',
  })
  const [bad, setBad] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string | string[]) => { setF(p => ({ ...p, [k]: v })); setBad(b => b.filter(x => x !== k)) }
  const err = (k: string) => (bad.includes(k) ? t('invalid') : undefined)
  const today = new Date().toISOString().slice(0, 10)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const body = { ...f, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, language: lang }
    const v = validateRequest(body, today)
    if (!v.ok) { setBad(v.fields); return }
    setBusy(true)
    try { setBad(await onSubmit(body)) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className={cn('grid gap-4', !compact && 'sm:grid-cols-2')}>
        <Field label={t('source_crm')} error={err('source_crm')} required>
          <Select value={f.source_crm} onChange={e => set('source_crm', e.target.value)} options={SOURCE_CRMS.map(s => ({ value: s, label: t(`src_${s}` as Key) }))} />
        </Field>
        {f.source_crm === 'other' ? (
          <Field label={t('source_other')} error={err('source_other')} required>
            <Input dir="auto" maxLength={80} value={f.source_other} onChange={e => set('source_other', e.target.value)} />
          </Field>
        ) : (
          <Field label={t('data_size')} error={err('data_size')} required>
            <Select value={f.data_size} onChange={e => set('data_size', e.target.value)} options={DATA_SIZES.map(s => ({ value: s, label: t(`size_${s}` as Key) }))} />
          </Field>
        )}
        {f.source_crm === 'other' && (
          <Field label={t('data_size')} error={err('data_size')} required>
            <Select value={f.data_size} onChange={e => set('data_size', e.target.value)} options={DATA_SIZES.map(s => ({ value: s, label: t(`size_${s}` as Key) }))} />
          </Field>
        )}
      </div>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-ink">{t('record_types')}</legend>
        <div className="flex flex-wrap gap-2">
          {RECORD_TYPES.map(rt => {
            const on = f.record_types.includes(rt)
            return (
              <button key={rt} type="button" aria-pressed={on} onClick={() => set('record_types', on ? f.record_types.filter(x => x !== rt) : [...f.record_types, rt])}
                className={cn('rounded-full border px-3 py-1.5 text-sm transition', on ? 'border-brand-teal bg-chip font-medium text-chip-ink' : 'border-line text-body hover:border-line-strong hover:bg-surface-2')}>
                {t(`rt_${rt}` as Key)}
              </button>
            )
          })}
        </div>
        {bad.includes('record_types') && <p role="alert" className="mt-1 text-sm text-danger">{t('invalid')}</p>}
      </fieldset>

      <div className={cn('grid gap-4', !compact && 'sm:grid-cols-2')}>
        <Field label={t('contact_name')} error={err('contact_name')} required><Input dir="auto" autoComplete="name" maxLength={120} value={f.contact_name} onChange={e => set('contact_name', e.target.value)} /></Field>
        <Field label={t('contact_email')} error={err('contact_email')} required><Input dir="ltr" type="email" autoComplete="email" maxLength={200} value={f.contact_email} onChange={e => set('contact_email', e.target.value)} /></Field>
        <Field label={t('contact_phone')} hint={t('contact_phone_hint')} error={err('contact_phone')}><Input dir="ltr" type="tel" autoComplete="tel" maxLength={30} value={f.contact_phone} onChange={e => set('contact_phone', e.target.value)} /></Field>
        <Field label={t('company')}><Input dir="auto" autoComplete="organization" maxLength={120} value={f.company} onChange={e => set('company', e.target.value)} /></Field>
        <Field label={t('preferred_date')} error={err('preferred_date')}><Input dir="ltr" type="date" min={today} value={f.preferred_date} onChange={e => set('preferred_date', e.target.value)} /></Field>
        <Field label={t('preferred_slot')}>
          <Select value={f.preferred_slot} onChange={e => set('preferred_slot', e.target.value)} options={(['any', ...SLOTS.filter(s => s !== 'any')] as string[]).map(s => ({ value: s, label: t(`slot_${s}` as Key) }))} />
        </Field>
      </div>
      <Field label={t('notes')} hint={t('notes_hint')}><Textarea rows={3} maxLength={2000} value={f.notes} onChange={e => set('notes', e.target.value)} /></Field>
      {honeypot && (
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <input tabIndex={-1} name="website" autoComplete="off" value={f.website} onChange={e => set('website', e.target.value)} />
        </div>
      )}
      <Button type="submit" icon={PaperAirplaneIcon} loading={busy} fullWidth={compact}>{busy ? t('sending') : t('send')}</Button>
    </form>
  )
}
