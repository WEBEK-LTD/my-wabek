// Settings → Notifications: announcements of the platform on this computer or phone's browser.
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { BellAlertIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { disablePush, enablePush, pushState, type PushState } from '@/lib/push-client'
import messages from '@/locales/dashboard/settings'
import { SectionTitle } from './Shared'

export function BrowserPushCard() {
  const { t } = useT(messages)
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { pushState().then(setState).catch(() => setState('unavailable')) }, [])
  // The platform sends none: nothing to switch.
  if (!state || state === 'unavailable') return null
  const change = async () => {
    setBusy(true)
    try {
      const next = state === 'on' ? await disablePush() : await enablePush()
      setState(next)
      if (next === 'on') toast.success(t('pushTurnedOn'))
      else if (state === 'on') toast.success(t('pushTurnedOff'))
    } catch { toast.error(t('pushFailed')) } finally { setBusy(false) }
  }
  return (
    <Card>
      <SectionTitle icon={BellAlertIcon} title={t('pushTitle')} subtitle={t('pushSub')} />
      <p className="text-sm leading-relaxed text-muted">{t(state === 'denied' ? 'pushDenied' : state === 'unsupported' ? 'pushUnsupported' : 'pushBody')}</p>
      {state === 'on' || state === 'off' ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant={state === 'on' ? 'secondary' : 'primary'} loading={busy} onClick={change}>{t(state === 'on' ? 'pushTurnOff' : 'pushTurnOn')}</Button>
          {state === 'on' ? <Badge tone="success" dot>{t('pushOn')}</Badge> : null}
        </div>
      ) : null}
    </Card>
  )
}
