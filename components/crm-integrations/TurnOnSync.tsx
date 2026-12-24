import { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowsRightLeftIcon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import { errMessage } from './shared'

/** A connection made for the contact import becomes a full one (the plan must include it). */
export function TurnOnSync({ id, onDone }: { id: string; onDone: () => void }) {
  const { t } = useT(messages)
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      await axios.patch(`/api/integrations/connections/${id}`, { import_only: false })
      toast.success(t('sync_turned_on'))
      onDone()
    } catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setBusy(false) }
  }
  return <Button size="sm" icon={ArrowsRightLeftIcon} loading={busy} onClick={run}>{t('turn_on_sync')}</Button>
}
