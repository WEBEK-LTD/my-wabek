import React, { useEffect, useMemo, useState } from 'react'
import { BriefcaseIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Select } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import common from '@/locales/dashboard/common-a'
import { COMMON_CURRENCIES, parseMoney } from '@/lib/crm/logic'
import type { CrmContactRef, CrmPersonRef } from '@/lib/crm/types'
import type { PipelineWithStages } from './hooks'
import { ContactPicker } from './ContactPicker'
import { contactLabel } from '@/lib/channels/phone-display'

export interface DealFormValues {
  title: string
  value: number
  currency: string
  pipeline_id: string
  stage_id: string
  owner_member_id: string | null
  contact_id: string | null
  conversation_id?: string | null
  expected_close_date: string | null
}

export interface DealFormModalProps {
  open: boolean
  onClose: () => void
  onSubmit: (v: DealFormValues) => void
  saving?: boolean
  pipelines: PipelineWithStages[]
  members: CrmPersonRef[]
  /** Prefill */
  initial?: Partial<{ title: string; pipeline_id: string; stage_id: string; contact: CrmContactRef | null; conversation_id: string | null; owner_member_id: string | null }>
  /** Server error to show (already translated). */
  error?: string | null
}

/** "New deal" dialog (board, column "+", inbox side panel). */
export function DealFormModal({ open, onClose, onSubmit, saving, pipelines, members, initial, error }: DealFormModalProps) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const defaultPipeline = pipelines.find(p => p.id === initial?.pipeline_id) || pipelines.find(p => p.is_default) || pipelines[0]
  const [title, setTitle] = useState('')
  const [value, setValue] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [pipelineId, setPipelineId] = useState('')
  const [stageId, setStageId] = useState('')
  const [owner, setOwner] = useState('')
  const [contact, setContact] = useState<CrmContactRef | null>(null)
  const [close, setClose] = useState('')
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(initial?.title || '')
    setValue('')
    setCurrency(defaultPipeline?.currency || 'USD')
    setPipelineId(defaultPipeline?.id || '')
    setStageId(initial?.stage_id || defaultPipeline?.stages[0]?.id || '')
    setOwner(initial?.owner_member_id ?? '')
    setContact(initial?.contact || null)
    setClose('')
    setTouched(false)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const pipeline = pipelines.find(p => p.id === pipelineId) || defaultPipeline
  const currencies = useMemo(() => Array.from(new Set([currency, pipeline?.currency || 'USD', ...COMMON_CURRENCIES])), [currency, pipeline?.currency])
  const money = value.trim() === '' ? 0 : parseMoney(value)
  const titleErr = touched && !title.trim() ? t('err_title') : ''
  const valueErr = money === null ? t('err_value') : ''
  const valid = !!title.trim() && money !== null && !!pipeline && !!stageId

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!valid || !pipeline) return
    onSubmit({
      title: title.trim(), value: money || 0, currency, pipeline_id: pipeline.id, stage_id: stageId,
      owner_member_id: owner || null, contact_id: contact?.id || null, conversation_id: initial?.conversation_id || null,
      expected_close_date: close || null,
    })
  }

  return (
    <Modal open={open} onClose={onClose} title={t('new_deal')} icon={BriefcaseIcon} size="lg"
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={saving}>{tc('cancel')}</Button>
        <Button type="submit" form="crm-deal-form" loading={saving}>{t('create')}</Button>
      </>}>
      <form id="crm-deal-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {error && <p role="alert" className="rounded-xl bg-danger-bg px-3.5 py-2.5 text-sm text-danger sm:col-span-2">{error}</p>}
        <Field label={t('f_title')} required error={titleErr || undefined} className="sm:col-span-2">
          <Input value={title} maxLength={200} placeholder={t('f_title_ph')} autoFocus onChange={e => setTitle(e.target.value)} onBlur={() => setTouched(true)} dir="auto" />
        </Field>
        <Field label={t('f_value')} error={valueErr || undefined}>
          <Input value={value} inputMode="decimal" placeholder="0" onChange={e => setValue(e.target.value)} dir="ltr" className="tabular" />
        </Field>
        <Field label={t('f_currency')}>
          <Select value={currency} onChange={e => setCurrency(e.target.value)} options={currencies.map(c => ({ value: c, label: c }))} />
        </Field>
        {pipelines.length > 1 && (
          <Field label={t('f_pipeline')}>
            <Select value={pipeline?.id || ''} onChange={e => {
              const p = pipelines.find(x => x.id === e.target.value)
              setPipelineId(e.target.value); setStageId(p?.stages[0]?.id || ''); if (p) setCurrency(p.currency)
            }} options={pipelines.map(p => ({ value: p.id, label: p.name }))} />
          </Field>
        )}
        <Field label={t('f_stage')}>
          <Select value={stageId} onChange={e => setStageId(e.target.value)}
            options={(pipeline?.stages || []).map(s => ({ value: s.id, label: `${s.name} · ${t('pct', { n: s.probability })}` }))} />
        </Field>
        <Field label={t('f_contact')} className="sm:col-span-2">
          <ContactPicker value={contact} onChange={c => { setContact(c); if (c && !title.trim()) setTitle(contactLabel(c)) }} />
        </Field>
        <Field label={t('f_owner')}>
          <Select value={owner} onChange={e => setOwner(e.target.value)}>
            <option value="">{t('unassigned')}</option>
            {members.map(m => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
          </Select>
        </Field>
        <Field label={t('f_close_date')}>
          <Input type="date" value={close} onChange={e => setClose(e.target.value)} dir="ltr" />
        </Field>
      </form>
    </Modal>
  )
}
