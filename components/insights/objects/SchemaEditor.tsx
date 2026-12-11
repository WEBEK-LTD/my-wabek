// Create / edit a custom object's schema: names, icon, typed fields
// (the CRM custom-field types), title field, allowed links.
import React, { useEffect, useState } from 'react'
import { useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CubeTransparentIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Input, Modal, Select, cn } from '@/components/ui'
import { errorBody } from '@/components/campaigns/shared'
import { useT } from '@/lib/i18n-local'
import { FIELD_TYPES, type FieldType } from '@/lib/crm/core'
import { OBJECT_ICONS, slugKey, type ObjectField, type ObjectIcon, type ObjectRelations } from '@/lib/crm-objects/core'
import { OBJECT_ICON_COMPONENTS } from './icons'
import dict from '@/locales/dashboard/insights/objects'

export interface ObjectType {
  id: string; key: string; label: string; label_plural: string; icon: string; description: string | null
  fields: ObjectField[]; primary_field: string; relations: ObjectRelations; records_count?: number
}

interface FieldDraft { key: string; label: string; type: FieldType; options: string; currency: string; required: boolean; isNew: boolean }
const draftOf = (f: ObjectField): FieldDraft => ({ key: f.key, label: f.label, type: f.type, options: (f.options || []).join(', '), currency: f.currency || '', required: !!f.required, isNew: false })
const emptyField = (): FieldDraft => ({ key: '', label: '', type: 'text', options: '', currency: '', required: false, isNew: true })

export function SchemaEditor({ open, onClose, type, onSaved }: { open: boolean; onClose: () => void; type: ObjectType | null; onSaved: (t: ObjectType) => void }) {
  const { t } = useT(dict)
  const [label, setLabel] = useState('')
  const [plural, setPlural] = useState('')
  const [key, setKey] = useState('')
  const [keyTouched, setKeyTouched] = useState(false)
  const [icon, setIcon] = useState<ObjectIcon>('cube')
  const [description, setDescription] = useState('')
  const [fields, setFields] = useState<FieldDraft[]>([emptyField()])
  const [primary, setPrimary] = useState('')
  const [rel, setRel] = useState<ObjectRelations>({ contact: true, company: false, deal: false })
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setLabel(type?.label || ''); setPlural(type?.label_plural || ''); setKey(type?.key || ''); setKeyTouched(false)
    setIcon((type?.icon as ObjectIcon) || 'cube'); setDescription(type?.description || '')
    setFields(type ? type.fields.map(draftOf) : [{ ...emptyField(), label: '' }])
    setPrimary(type?.primary_field || ''); setRel(type?.relations || { contact: true, company: false, deal: false }); setErr(null)
  }, [open, type])
  const fieldKey = (f: FieldDraft, i: number) => f.key || slugKey(f.label, `field_${i + 1}`)
  const setField = (i: number, patch: Partial<FieldDraft>) => setFields(fs => fs.map((f, j) => (j === i ? { ...f, ...patch } : f)))

  const save = useMutation(() => {
    const body = {
      ...(type ? {} : { key: key || slugKey(label) }), label, label_plural: plural || label, icon, description,
      fields: fields.filter(f => f.label.trim()).map((f, i) => ({
        key: fieldKey(f, i), label: f.label.trim(), type: f.type, required: f.required,
        ...(f.type === 'select' ? { options: f.options.split(/[,،]/).map(x => x.trim()).filter(Boolean) } : {}),
        ...(f.type === 'currency' ? { currency: f.currency.trim().toUpperCase() } : {}),
      })),
      primary_field: primary, relations: rel,
    }
    return (type ? axios.patch(`/api/crm/objects/${type.key}`, body) : axios.post('/api/crm/objects', body)).then(r => r.data.type as ObjectType)
  }, {
    onSuccess: x => { toast.success(type ? t('saved') : t('created')); onSaved(x); onClose() },
    onError: (e: unknown) => {
      const b = errorBody(e) as { code?: string; field?: string } | undefined
      const map: Record<string, string> = {
        invalid_key: t('err_invalid_key'), invalid_label: t('err_invalid_label'), invalid_fields: t('err_invalid_fields'),
        invalid_field: t('err_invalid_field', { field: b?.field || '' }), duplicate_field: t('err_duplicate_field', { field: b?.field || '' }),
        duplicate_key: t('err_duplicate_key'), plan_limit: t('err_plan_limit'),
      }
      setErr(map[b?.code || ''] || t('err_generic'))
    },
  })
  const named = fields.filter(f => f.label.trim())
  return (
    <Modal open={open} onClose={onClose} title={type ? t('schema_edit', { name: type.label }) : t('schema_new')} icon={CubeTransparentIcon} size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} disabled={!label.trim() || !named.length} onClick={() => save.mutate()}>{type ? t('save') : t('create')}</Button></>}>
      <div className="space-y-5">
        {err && <p role="alert" className="rounded-xl border border-danger/30 bg-danger-bg px-3.5 py-2.5 text-sm text-danger">{err}</p>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('f_label')} required><Input value={label} placeholder={t('f_label_ph')} maxLength={60} dir="auto" autoFocus
            onChange={e => { setLabel(e.target.value); if (!type && !keyTouched) setKey(slugKey(e.target.value)) }} /></Field>
          <Field label={t('f_plural')}><Input value={plural} placeholder={t('f_plural_ph')} maxLength={60} dir="auto" onChange={e => setPlural(e.target.value)} /></Field>
          <Field label={t('f_key')} hint={t('f_key_hint')}><Input value={key} disabled={!!type} dir="ltr" maxLength={40} onChange={e => { setKey(e.target.value.toLowerCase()); setKeyTouched(true) }} /></Field>
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('f_icon')}</legend>
          <div className="flex flex-wrap gap-2">
            {OBJECT_ICONS.map(k => {
              const I = OBJECT_ICON_COMPONENTS[k]
              return (
                <button key={k} type="button" onClick={() => setIcon(k)} aria-pressed={icon === k} aria-label={k}
                  className={cn('flex h-10 w-10 items-center justify-center rounded-xl border transition', icon === k ? 'border-transparent bg-brand-gradient text-[#04282C]' : 'border-line bg-surface text-body hover:border-line-strong')}>
                  <I className="h-5 w-5" aria-hidden="true" />
                </button>
              )
            })}
          </div>
        </fieldset>
        <Field label={t('f_description')}><Input value={description} onChange={e => setDescription(e.target.value)} maxLength={500} dir="auto" /></Field>

        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-ink">{t('fields')}</legend>
          <ol className="space-y-2">
            {fields.map((f, i) => (
              <li key={i} className="grid gap-2 rounded-card border border-line bg-surface-2 p-2.5 sm:grid-cols-[1.4fr_1fr_1.2fr_auto_auto] sm:items-center">
                <Input size="sm" value={f.label} aria-label={t('field_label')} placeholder={t('field_label')} maxLength={80} dir="auto" onChange={e => setField(i, { label: e.target.value })} />
                <Select size="sm" value={f.type} aria-label={t('field_type')} onChange={e => setField(i, { type: e.target.value as FieldType })}
                  options={FIELD_TYPES.map(x => ({ value: x, label: t(`type_${x}`) }))} />
                {f.type === 'select' ? (
                  <Input size="sm" value={f.options} aria-label={t('field_options')} placeholder={t('field_options_ph')} dir="auto" onChange={e => setField(i, { options: e.target.value })} />
                ) : f.type === 'currency' ? (
                  <Input size="sm" value={f.currency} aria-label={t('field_currency')} placeholder="USD" maxLength={3} dir="ltr" onChange={e => setField(i, { currency: e.target.value.toUpperCase() })} />
                ) : <span className="hidden sm:block" />}
                <Checkbox label={t('field_required')} checked={f.required} onChange={e => setField(i, { required: e.target.checked })} />
                <Button type="button" size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove_field')} disabled={fields.length === 1} onClick={() => setFields(fs => fs.filter((_, j) => j !== i))} className="hover:text-danger" />
              </li>
            ))}
          </ol>
          <Button type="button" size="sm" variant="secondary" icon={PlusIcon} disabled={fields.length >= 40} onClick={() => setFields(fs => [...fs, emptyField()])}>{t('add_field')}</Button>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('primary')} hint={t('primary_hint')}>
            <Select value={primary} onChange={e => setPrimary(e.target.value)} options={[{ value: '', label: '—' }, ...named.map((f, i) => ({ value: fieldKey(f, fields.indexOf(f)) || String(i), label: f.label }))]} />
          </Field>
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-ink">{t('relations')}</legend>
            <div className="flex flex-wrap gap-4">
              {(['contact', 'company', 'deal'] as const).map(k => <Checkbox key={k} label={t(`rel_${k}`)} checked={rel[k]} onChange={e => setRel(r => ({ ...r, [k]: e.target.checked }))} />)}
            </div>
          </fieldset>
        </div>
      </div>
    </Modal>
  )
}
