// Create / edit a record of a custom object — the form is generated from the schema.
// People who may only look see the same record as plain values.
import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { Button, Field, Input, Modal, Select } from '@/components/ui'
import { errorBody } from '@/components/campaigns/shared'
import { ContactPicker } from '@/components/crm/ContactPicker'
import { EntityPicker, type EntityRef } from '@/components/insights/EntityPicker'
import { contactLabel } from '@/components/insights/shared'
import { useT } from '@/lib/i18n-local'
import type { CrmContactRef } from '@/lib/crm/types'
import type { ObjectType } from './SchemaEditor'
import { FieldValue } from './FieldValue'
import { iconFor } from './icons'
import dict from '@/locales/dashboard/insights/objects'

export interface ObjectRecord {
  id: string; title: string; values: Record<string, string>; contact_id: string | null; company_id: string | null; deal_id: string | null; updated_at: string
  contact: { id: string; name: string | null; phone: string | null } | null
  company: { id: string; name: string } | null
  deal: { id: string; title: string } | null
}

export function RecordForm({ open, onClose, type, record, onSaved, readOnly = false }: { open: boolean; onClose: () => void; type: ObjectType; record: ObjectRecord | null; onSaved: () => void; readOnly?: boolean }) {
  const { t } = useT(dict)
  const [values, setValues] = useState<Record<string, string>>({})
  const [contact, setContact] = useState<CrmContactRef | null>(null)
  const [company, setCompany] = useState<EntityRef | null>(null)
  const [deal, setDeal] = useState<EntityRef | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formErr, setFormErr] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setValues(record?.values || {}); setErrors({}); setFormErr(null)
    setContact(record?.contact ? { id: record.contact.id, name: record.contact.name, phone: record.contact.phone } : null)
    setCompany(record?.company ? { id: record.company.id, name: record.company.name } : null)
    setDeal(record?.deal ? { id: record.deal.id, name: record.deal.title } : null)
  }, [open, record])
  const save = useMutation(() => {
    const body: Record<string, unknown> = { values: Object.fromEntries(type.fields.map(f => [f.key, values[f.key] ?? ''])) }
    if (type.relations.contact) body.contact_id = contact?.id || null
    if (type.relations.company) body.company_id = company?.id || null
    if (type.relations.deal) body.deal_id = deal?.id || null
    return record ? axios.patch(`/api/crm/objects/${type.key}/records/${record.id}`, body) : axios.post(`/api/crm/objects/${type.key}/records`, body)
  }, {
    onSuccess: () => { toast.success(t('saved')); onSaved(); onClose() },
    onError: (e: unknown) => {
      const b = errorBody(e) as { code?: string; errors?: Array<{ field: string; error: string }> } | undefined
      if (b?.code === 'invalid_values' && b.errors) { setErrors(Object.fromEntries(b.errors.map(x => [x.field, t(`err_${x.error}` as keyof typeof dict.en)]))); setFormErr(null) }
      else setFormErr(b?.code === 'invalid_link' ? t('err_invalid_link') : t('err_generic'))
    },
  })
  const Icon = iconFor(type.icon)
  if (readOnly) return (
    <Modal open={open} onClose={onClose} title={<span dir="auto">{record?.title || type.label}</span>} icon={Icon} size="lg" footer={<Button variant="secondary" onClick={onClose}>{t('close')}</Button>}>
      <dl className="divide-y divide-line-soft text-sm">
        {type.fields.map(f => (
          <div key={f.key} className="grid gap-1 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4">
            <dt className="text-muted"><bdi>{f.label}</bdi></dt><dd className="min-w-0 break-words text-ink"><FieldValue f={f} v={record?.values?.[f.key]} /></dd>
          </div>
        ))}
        {type.relations.contact && <div className="grid gap-1 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4"><dt className="text-muted">{t('link_contact')}</dt><dd className="min-w-0 break-words">{record?.contact ? <Link href={`/dashboard/crm/contacts/${record.contact.id}`} className="text-link hover:underline" dir="auto">{contactLabel(record.contact)}</Link> : '—'}</dd></div>}
        {type.relations.company && <div className="grid gap-1 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4"><dt className="text-muted">{t('link_company')}</dt><dd className="min-w-0 break-words">{record?.company ? <Link href={`/dashboard/crm/companies/${record.company.id}`} className="text-link hover:underline" dir="auto">{record.company.name}</Link> : '—'}</dd></div>}
        {type.relations.deal && <div className="grid gap-1 py-2.5 sm:grid-cols-[180px_minmax(0,1fr)] sm:gap-4"><dt className="text-muted">{t('link_deal')}</dt><dd className="min-w-0 break-words"><bdi>{record?.deal?.title || '—'}</bdi></dd></div>}
      </dl>
    </Modal>
  )
  return (
    <Modal open={open} onClose={onClose} title={record ? t('record_edit_title', { name: type.label }) : t('record_new_title', { name: type.label })} icon={Icon} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} onClick={() => save.mutate()}>{record ? t('save') : t('create')}</Button></>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        {formErr && <p role="alert" className="rounded-xl border border-danger/30 bg-danger-bg px-3.5 py-2.5 text-sm text-danger">{formErr}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          {type.fields.map(f => {
            const v = values[f.key] ?? ''
            const set = (x: string) => { setValues(s => ({ ...s, [f.key]: x })); setErrors(er => { const n = { ...er }; delete n[f.key]; return n }) }
            return (
              <Field key={f.key} label={f.type === 'currency' && f.currency ? `${f.label} (${f.currency})` : f.label} required={f.required} error={errors[f.key]}>
                {f.type === 'select' ? (
                  <Select value={v} onChange={e => set(e.target.value)} options={[{ value: '', label: '—' }, ...f.options.map(o => ({ value: o, label: o }))]} />
                ) : (
                  <Input value={v} onChange={e => set(e.target.value)} dir={f.type === 'text' ? 'auto' : 'ltr'}
                    type={f.type === 'date' ? 'date' : f.type === 'file' ? 'url' : 'text'} inputMode={f.type === 'number' || f.type === 'currency' ? 'decimal' : undefined}
                    placeholder={f.type === 'file' ? 'https://' : undefined} />
                )}
              </Field>
            )
          })}
        </div>
        {(type.relations.contact || type.relations.company || type.relations.deal) && (
          <div className="grid gap-4 border-t border-line-soft pt-4 sm:grid-cols-2">
            {type.relations.contact && <Field label={t('link_contact')}><ContactPicker value={contact} onChange={setContact} /></Field>}
            {type.relations.company && (
              <Field label={t('link_company')}>
                <EntityPicker kind="company" value={company} onChange={setCompany} />
              </Field>
            )}
            {type.relations.deal && (
              <Field label={t('link_deal')}>
                <EntityPicker kind="deal" value={deal} onChange={setDeal} />
              </Field>
            )}
          </div>
        )}
      </form>
    </Modal>
  )
}
