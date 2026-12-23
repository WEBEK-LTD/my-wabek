import toast from 'react-hot-toast'
import { Button } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import common from '@/locales/dashboard/appointments/common'

/** A link to hand over by yourself, with a copy button. */
export function LinkToCopy({ label, url }: { label: string; url: string }) {
  const { t } = useT(common)
  return (
    <div>
      <p className="mb-1.5 text-sm text-body">{label}</p>
      <div className="flex items-center gap-2 rounded-xl bg-surface-2 p-2 ps-3">
        <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink" dir="ltr">{url}</code>
        <Button type="button" size="sm" variant="secondary" onClick={() => navigator.clipboard?.writeText(url).then(() => toast.success(t('copied')), () => {})}>{t('copy')}</Button>
      </div>
    </div>
  )
}
