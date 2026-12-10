// After sending: delivery state + the signing link to copy.
import toast from 'react-hot-toast'
import { CheckCircleIcon, ClipboardDocumentIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { Button, Input, Modal } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/contracts'

export default function SentLinkModal({ result, onClose }: { result: { link?: string; delivered?: boolean; delivery_error?: string | null } | null; onClose: () => void }) {
  const { t } = useT(messages)
  const ok = !!result?.delivered
  const copy = () => result?.link && navigator.clipboard?.writeText(result.link).then(() => toast.success(t('link_copied')), () => undefined)
  return (
    <Modal open={!!result?.link} onClose={onClose} size="md" icon={ok ? CheckCircleIcon : ExclamationTriangleIcon}
      title={ok ? t('sent_title') : t('not_delivered_title')}
      description={ok ? t('sent_desc') : t('not_delivered_desc', { reason: result?.delivery_error || '—' })}
      footer={<Button onClick={onClose}>{t('done')}</Button>}>
      <div className="flex gap-2">
        <Input readOnly dir="ltr" value={result?.link || ''} onFocus={e => e.currentTarget.select()} wrapperClassName="flex-1" className="font-mono text-xs" aria-label={t('copy_link')} />
        <Button variant="secondary" icon={ClipboardDocumentIcon} onClick={copy}>{t('copy_link')}</Button>
      </div>
    </Modal>
  )
}
