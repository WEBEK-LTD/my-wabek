// Send a published flow to one contact (picker) or a WhatsApp number.
import React, { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ClockIcon, PaperAirplaneIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal } from '@/components/ui'
import { ContactPicker } from '@/components/crm/ContactPicker'
import type { CrmContactRef } from '@/lib/crm/types'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/wa-flows/common'
import { useFlowErrText, type FlowItem } from './shared'
import { toLatinDigits } from '@/lib/bot-text'

export function SendFlowModal({ flow, onClose }: { flow: FlowItem | null; onClose: () => void }) {
  const { t } = useT(messages)
  const errText = useFlowErrText()
  const qc = useQueryClient()
  const [contact, setContact] = useState<CrmContactRef | null>(null)
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (flow) { setContact(null); setPhone(''); setError(null) } }, [flow])
  const digits = toLatinDigits(phone).replace(/[^0-9]/g, '')
  const valid = !!contact || (digits.length >= 7 && digits.length <= 15)
  const send = useMutation(() => axios.post(`/api/wa-flows/${flow!.id}/send`, contact ? { contact_id: contact.id } : { phone: digits }).then(r => r.data), {
    onSuccess: () => {
      toast.success(t('toast_sent'))
      qc.invalidateQueries('wa-flows'); qc.invalidateQueries('wa-flow-sends')
      onClose()
    },
    onError: (e: unknown) => setError(errText(e, t('action_failed'))),
  })
  return (
    <Modal open={!!flow} onClose={onClose} title={flow ? t('send_title', { name: flow.name }) : ''} description={t('send_desc')} icon={PaperAirplaneIcon}
      footer={<div className="flex w-full justify-end gap-2"><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button icon={PaperAirplaneIcon} onClick={() => { setError(null); send.mutate() }} loading={send.isLoading} disabled={!valid}>{t('send_cta')}</Button></div>}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (valid) { setError(null); send.mutate() } }}>
        <Field label={t('send_contact')}>
          <ContactPicker area="lead_capture" value={contact} onChange={c => { setContact(c); if (c) setPhone('') }} />
        </Field>
        <div className="flex items-center gap-3 text-xs uppercase tracking-wide text-muted" aria-hidden="true">
          <span className="h-px flex-1 bg-line" />{t('send_or')}<span className="h-px flex-1 bg-line" />
        </div>
        <Field label={t('send_phone')}>
          <Input value={phone} inputMode="tel" dir="ltr" placeholder={t('send_phone_ph')} disabled={!!contact} onChange={e => setPhone(e.target.value)} />
        </Field>
        <p className="flex items-start gap-2 rounded-xl bg-surface-2 p-3 text-xs leading-relaxed text-muted">
          <ClockIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />{t('send_window_note')}
        </p>
        {error && <p role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{error}</p>}
      </form>
    </Modal>
  )
}
