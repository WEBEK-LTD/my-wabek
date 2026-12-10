import React, { useEffect, useState } from 'react'
import { XCircleIcon } from '@heroicons/react/24/outline'
import { Button, Field, Modal, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import common from '@/locales/dashboard/common-a'

const REASONS = ['price', 'competitor', 'budget', 'no_response', 'timing', 'fit', 'other'] as const

/** Asks why a deal was lost; returns the reason text (preset label + optional details). */
export function LostReasonModal({ open, onClose, onConfirm, saving, dealTitle }: {
  open: boolean; onClose: () => void; onConfirm: (reason: string) => void; saving?: boolean; dealTitle?: string
}) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [reason, setReason] = useState<(typeof REASONS)[number] | ''>('')
  const [details, setDetails] = useState('')
  useEffect(() => { if (open) { setReason(''); setDetails('') } }, [open])
  const label = reason ? t(`reason_${reason}`) : ''
  const text = [label, details.trim()].filter(Boolean).join(' — ').slice(0, 500)

  return (
    <Modal open={open} onClose={onClose} size="md" icon={XCircleIcon} title={t('lost_title')}
      description={dealTitle ? <span dir="auto">{dealTitle}</span> : t('lost_desc')}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={saving}>{tc('cancel')}</Button>
        <Button variant="danger" loading={saving} disabled={!reason} onClick={() => onConfirm(text)}>{t('mark_lost')}</Button>
      </>}>
      <fieldset className="flex flex-col gap-4">
        <legend className="sr-only">{t('lost_title')}</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('lost_reason_label')}>
          {REASONS.map(r => (
            <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)}
              className={cn('rounded-full border px-3.5 py-2 text-[13px] font-medium transition',
                reason === r ? 'border-danger bg-danger-bg text-danger' : 'border-line bg-surface text-body hover:border-line-strong')}>
              {t(`reason_${r}`)}
            </button>
          ))}
        </div>
        <Field label={t('reason_details')}>
          <Textarea rows={3} maxLength={400} value={details} placeholder={t('reason_details_ph')} onChange={e => setDetails(e.target.value)} dir="auto" />
        </Field>
      </fieldset>
    </Modal>
  )
}
