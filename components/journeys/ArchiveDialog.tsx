// The question before a journey is archived: how many contacts it ends for, and pausing as the way back.
import { ExclamationTriangleIcon, PauseIcon } from '@heroicons/react/24/outline'
import { Button, Modal } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/journeys/builder'

export function ArchiveDialog({ open, onClose, inside, onArchive, onPause, loading }: {
  open: boolean
  onClose: () => void
  /** Contacts in it now. */
  inside: number
  onArchive: () => void
  /** Only for a live journey. */
  onPause?: () => void
  loading?: boolean
}) {
  const { t, fmtNumber } = useT(messages)
  return (
    <Modal open={open} onClose={onClose} size="sm" icon={ExclamationTriangleIcon} sheetOnMobile={false} title={t('archive_title')}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={loading}>{t('cancel')}</Button>
        {onPause && <Button variant="secondary" icon={PauseIcon} onClick={onPause} disabled={loading}>{t('pause')}</Button>}
        <Button variant="danger" onClick={onArchive} loading={loading}>{t('archive')}</Button>
      </>}>
      <div className="space-y-2 text-sm text-body">
        {inside > 0 && <p className="font-medium text-ink">{t('archive_inside', { n: fmtNumber(inside) })}</p>}
        <p>{t('archive_final')}</p>
        {onPause && <p>{t('archive_or_pause')}</p>}
      </div>
    </Modal>
  )
}
