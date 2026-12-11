// Create / edit a record of a custom object — the form is generated from the schema.
import React, { useEffect, useState } from 'react'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { Button, Field, Input, Modal, Select } from '@/components/ui'
import { errorBody } from '@/components/campaigns/shared'
import { ContactPicker } from '@/components/crm/ContactPicker'
import { useT } from '@/lib/i18n-local'
import type { CrmContactRef } from '@/lib/crm/types'
import type { ObjectType } from './SchemaEditor'
import { iconFor } from './icons'
import dict from '@/locales/dashboard/insights/objects'

export interface ObjectRecord {
  id: string; title: string; values: Record<string, string>; contact_id: string | null; company_id: string | null; deal_id: string | null; updated_at: string
  contact: { id: string; name: string | null; phone: string | null } | null
  company: { id: string; name: string } | null
  deal: { id: string; title: string } | null
}

export function RecordForm({ open, onClose, type, record, onSaved }: { open: boolean; onClose: () => void; type: ObjectType; record: ObjectRecord | null; onSaved: () => void }) {
  const { t } = useT(dict)
  const [values, setValues] = useState<Record<string, string>>({})
  const [contact, setContact] = useState<CrmContactRef | null>(null)
  const [companyId, setCompanyId] = useState('')
  const [dealId, setDealId] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formErr, setFormErr] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setValues(record?.values || {}); setErrors({}); setFormErr(null)
    setContact(record?.contact ? { id: record.contact.id, name: record.contact.name, phone: record.contact.phone } : null)
    setCompanyId(record?.company_id || ''); setDealId(record?.deal_id || '')
  }, [open, record])
  const companies = useQuery<{ companies: Array<{ id: string; name: string }> }>('ib-object-companies', () => axios.get('/api/crm/companies?limit=200&sort=name').then(r => r.data), { enabled: open && type.relations.company, retry: false, staleTime: 60_000 })
  const deals = useQuery<{ deals: Array<{ id: string; title: string }> }>('ib-object-deals', () => axios.get('/api/crm/deals?status=open&limit=200').then(r => r.data), { enabled: open && type.relations.deal, retry: false, staleTime: 60_000 })
  const save = useMutation(() => {
    const body: Record<string, unknown> = { values: Object.fromEntries(type.fields.map(f => [f.key, values[f.key] ?? ''])) }
    if (type.relations.contact) body.contact_id = contact?.id || null
    if (type.relations.company) body.company_id = companyId || null
    if (type.relations.deal) body.deal_id = dealId || null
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
                <Select value={companyId} onChange={e => setCompanyId(e.target.value)} options={[{ value: '', label: t('none') }, ...(companies.data?.companies || []).map(c => ({ value: c.id, label: c.name }))]} />
              </Field>
            )}
            {type.relations.deal && (
              <Field label={t('link_deal')}>
                <Select value={dealId} onChange={e => setDealId(e.target.value)} options={[{ value: '', label: t('none') }, ...(deals.data?.deals || []).map(d => ({ value: d.id, label: d.title })), ...(record?.deal && !(deals.data?.deals || []).some(d => d.id === record.deal!.id) ? [{ value: record.deal.id, label: record.deal.title }] : [])]} />
              </Field>
            )}
          </div>
        )}
      </form>
    </Modal>
  )
}
