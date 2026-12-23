// Create / edit a company (modal).
import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BuildingOffice2Icon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { errorBody } from '@/components/campaigns/shared'
import { formerMember, useCrmT, usePeople } from '@/components/crm/shared'
import { useT } from '@/lib/i18n-local'
import { COMPANY_SIZES } from '@/lib/crm-companies/core'
import dict from '@/locales/dashboard/insights/companies'

export interface CompanyRow {
  id: string; name: string; domain: string | null; industry: string | null; size: string | null; phone: string | null; website: string | null
  address: { line?: string; city?: string; region?: string; postal_code?: string; country?: string } | null
  owner_id: string | null; tags: string[]; notes: string | null; created_at: string; updated_at: string
  contacts_count?: number; deals_count?: number
}

type Form = { name: string; domain: string; website: string; industry: string; size: string; phone: string; owner_id: string; tags: string; notes: string; line: string; city: string; region: string; postal_code: string; country: string }
const fromRow = (c: CompanyRow | null): Form => ({
  name: c?.name || '', domain: c?.domain || '', website: c?.website || '', industry: c?.industry || '', size: c?.size || '', phone: c?.phone || '',
  owner_id: c?.owner_id || '', tags: (c?.tags || []).join(', '), notes: c?.notes || '',
  line: c?.address?.line || '', city: c?.address?.city || '', region: c?.address?.region || '', postal_code: c?.address?.postal_code || '', country: c?.address?.country || '',
})

export function CompanyForm({ open, onClose, company, onSaved, industries = [] }: { open: boolean; onClose: () => void; company: CompanyRow | null; onSaved: (c: CompanyRow) => void; industries?: string[] }) {
  const { t } = useT(dict)
  const { t: tc } = useCrmT()
  const { people } = usePeople(open)
  const [f, setF] = useState<Form>(fromRow(company))
  const [err, setErr] = useState<{ code?: string; existing?: { id?: string; name?: string } } | null>(null)
  useEffect(() => { if (open) { setF(fromRow(company)); setErr(null) } }, [open, company])
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF(x => ({ ...x, [k]: e.target.value }))
  const save = useMutation(() => {
    const body = {
      name: f.name, domain: f.domain, website: f.website, industry: f.industry, size: f.size, phone: f.phone, owner_id: f.owner_id || null,
      tags: f.tags, notes: f.notes, address: { line: f.line, city: f.city, region: f.region, postal_code: f.postal_code, country: f.country },
    }
    return (company ? axios.patch(`/api/crm/companies/${company.id}`, body) : axios.post('/api/crm/companies', body)).then(r => r.data.company as CompanyRow)
  }, {
    onSuccess: c => { toast.success(company ? t('saved') : t('created')); onSaved(c); onClose() },
    onError: (e: unknown) => {
      const b = errorBody(e) as { code?: string; existing?: { id?: string; name?: string } } | undefined
      setErr(b || { code: 'generic' })
    },
  })
  const errText = (() => {
    switch (err?.code) {
      case undefined: return null
      case 'duplicate_domain': return t('duplicate', { name: err.existing?.name || f.domain })
      case 'invalid_name': return t('err_invalid_name')
      case 'invalid_domain': return t('err_invalid_domain')
      case 'invalid_website': return t('err_invalid_website')
      case 'plan_limit': return t('err_plan_limit')
      default: return t('err_generic')
    }
  })()
  return (
    <Modal open={open} onClose={onClose} title={company ? t('form_title_edit') : t('form_title_new')} icon={BuildingOffice2Icon} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} disabled={!f.name.trim()} onClick={() => save.mutate()}>{company ? t('save') : t('create')}</Button></>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (f.name.trim()) save.mutate() }}>
        {errText && (
          <div role="alert" className="rounded-xl border border-danger/30 bg-danger-bg px-3.5 py-2.5 text-sm text-danger">
            {errText}
            {err?.code === 'duplicate_domain' && err.existing?.id && <> · <Link href={`/dashboard/crm/companies/${err.existing.id}`} className="font-semibold underline">{t('open_existing')}</Link></>}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('f_name')} required><Input value={f.name} onChange={set('name')} maxLength={200} dir="auto" autoFocus /></Field>
          <Field label={t('f_domain')} hint={t('f_domain_hint')} error={err?.code === 'invalid_domain' || err?.code === 'duplicate_domain' ? ' ' : undefined}><Input value={f.domain} onChange={set('domain')} dir="ltr" placeholder="acme.com" /></Field>
          <Field label={t('f_website')}><Input value={f.website} onChange={set('website')} dir="ltr" placeholder="https://" /></Field>
          <Field label={t('f_industry')}><Input value={f.industry} onChange={set('industry')} list="ib-industries" maxLength={80} dir="auto" /></Field>
          <Field label={t('f_size')}><Select value={f.size} onChange={set('size')} options={[{ value: '', label: '—' }, ...COMPANY_SIZES.map(s => ({ value: s, label: s }))]} /></Field>
          <Field label={t('f_phone')}><Input value={f.phone} onChange={set('phone')} dir="ltr" inputMode="tel" maxLength={40} /></Field>
          <Field label={t('f_owner')}><Select value={f.owner_id} onChange={set('owner_id')} options={[{ value: '', label: t('f_owner_none') }, ...people.map(p => ({ value: p.id, label: p.name })), ...formerMember(people, f.owner_id, tc('former_member'))]} /></Field>
          <Field label={t('f_tags')}><Input value={f.tags} onChange={set('tags')} placeholder={t('f_tags_ph')} dir="auto" /></Field>
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-ink">{t('f_address')}</legend>
          <Input value={f.line} onChange={set('line')} aria-label={t('f_address')} dir="auto" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Input value={f.city} onChange={set('city')} aria-label={t('f_city')} placeholder={t('f_city')} dir="auto" />
            <Input value={f.region} onChange={set('region')} aria-label={t('f_region')} placeholder={t('f_region')} dir="auto" />
            <Input value={f.postal_code} onChange={set('postal_code')} aria-label={t('f_postal')} placeholder={t('f_postal')} dir="ltr" />
            <Input value={f.country} onChange={set('country')} aria-label={t('f_country')} placeholder={t('f_country')} dir="auto" />
          </div>
        </fieldset>
        <Field label={t('f_notes')}><Textarea value={f.notes} onChange={set('notes')} rows={3} maxLength={10000} dir="auto" /></Field>
        <datalist id="ib-industries">{industries.map(i => <option key={i} value={i} />)}</datalist>
      </form>
    </Modal>
  )
}
