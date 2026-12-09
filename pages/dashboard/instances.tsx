// @ts-nocheck
declare global { interface Window { FB: any } }
import { useState, useEffect, useRef } from 'react'
import { useRouter } from 'next/router'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { useQuery, useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  PlusIcon, QrCodeIcon, CloudIcon, DevicePhoneMobileIcon, SignalIcon, CheckIcon,
  ExclamationTriangleIcon, BookOpenIcon,
} from '@heroicons/react/24/outline'
import { Button, Card, CardHeader, ConfirmDialog, EmptyState, PageHeader, StatCard, Tabs } from '@/components/ui'
import { CardsSkeleton, ErrorState, apiError } from '@/components/settings/Shared'
import { NumberCard, isWebInstance, type Instance } from '@/components/numbers/NumberCard'
import { QrDialog } from '@/components/numbers/QrDialog'
import { ConnectNumberDialog } from '@/components/numbers/ConnectNumberDialog'
import { CloudApiForm } from '@/components/numbers/CloudApiForm'
import { rich } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/instances'
import { usePermissions } from '@/components/layout/usePermissions'

// Server webhook_warning_code → dictionary key (the server text is English).
const WEBHOOK_WARNINGS: Record<string, keyof typeof messages.en> = {
  subscribe_failed: 'warnSubscribeFailed',
  subscribe_unconfirmed: 'warnSubscribeUnconfirmed',
  subscribe_error: 'warnSubscribeError',
  no_waba: 'warnNoWaba',
}

// Server error `code` → dictionary key.
const SERVER_CODES: Record<string, keyof typeof messages.en> = {
  plan_limit: 'oauth_plan_limit',
  number_in_use: 'numberInUse',
  missing_phone: 'oauth_no_phone',
  meta_lookup_failed: 'oauth_no_phone',
  state_expired: 'oauth_invalid_state',
  token_exchange_failed: 'oauth_token_exchange_failed',
  code_required: 'oauth_no_code',
  meta_not_configured: 'oauth_not_configured',
  save_failed: 'oauth_save_failed',
  wa_web_not_configured: 'webNotConfigured',
  wa_server_unreachable: 'waServerUnreachable',
  not_found: 'numberGone',
}

export default function InstancesPage() {
  const { t } = useT(messages)
  const { can } = usePermissions()
  const canEdit = can('numbers', 'edit')
  const qc = useQueryClient()
  const router = useRouter()
  const [filter, setFilter] = useState<'all' | 'cloud' | 'web'>('all')
  const [showConnect, setShowConnect] = useState(false)
  const [showCloudForm, setShowCloudForm] = useState(false)
  const [metaLoading, setMetaLoading] = useState(false)
  const [qrInstance, setQrInstance] = useState(null)
  const [toDelete, setToDelete] = useState<Instance | null>(null)
  const qrPollRef = useRef(null)

  // Meta Embedded Signup handler (unchanged flow)
  const launchMetaSignup = async () => {
    setMetaLoading(true)
    try {
      const signupData = await axios.get('/api/whatsapp/meta-signup').then(r => r.data)
      if (!signupData.appId) throw new Error('META_APP_ID not configured')

      const appUrl      = window.location.origin
      const redirectUri = `${appUrl}/api/whatsapp/meta-oauth-callback`
      const oauthState  = signupData.oauthState

      // Load FB SDK if not loaded (blocked by an ad blocker / offline → stop with a message)
      if (!window.FB) {
        const loaded = await new Promise<boolean>((resolve) => {
          const script = document.createElement('script')
          script.src = 'https://connect.facebook.net/en_US/sdk.js'
          script.onload = () => resolve(true)
          script.onerror = () => { script.remove(); resolve(false) }
          document.head.appendChild(script)
        })
        if (!loaded || !window.FB) {
          toast.error(t('fbSdkFailed'), { duration: 8000 })
          setMetaLoading(false)
          return
        }
      }

      // Init FB SDK
      window.FB.init({
        appId:   signupData.appId,
        cookie:  true,
        xfbml:   true,
        version: 'v19.0',
      })

      // Embedded Signup session info: keep the ids from the FINISH event and
      // send them in the POST below (the POST consumes the state, so a
      // separate PUT could arrive too late).
      let esIds: { phone_number_id?: string; waba_id?: string } | null = null
      const handleMessage = (event: MessageEvent) => {
        if (event.origin !== 'https://www.facebook.com' && event.origin !== 'https://web.facebook.com') return
        try {
          const parsed = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
          if (parsed?.type === 'WA_EMBEDDED_SIGNUP' && parsed?.event === 'FINISH') {
            esIds = {
              phone_number_id: String(parsed?.data?.phone_number_id || '') || undefined,
              waba_id: String(parsed?.data?.waba_id || '') || undefined,
            }
          }
        } catch {}
      }
      window.addEventListener('message', handleMessage)

      // The FINISH message can land a moment after FB.login's callback.
      const waitForIds = async () => {
        for (let i = 0; i < 15 && !esIds; i++) await new Promise(r => setTimeout(r, 200))
        return esIds || {}
      }

      // Launch FB.login with config_id (Embedded Signup)
      window.FB.login((response: any) => {
        if (response?.authResponse?.code) {
          // Exchange code server-side (no redirect_uri mismatch)
          waitForIds().then(ids => axios.post('/api/whatsapp/meta-signup', {
            code: response.authResponse.code,
            oauthState,
            redirectUri,
            ...ids,
          })).then(r => {
            if (r.data.success) {
              toast.success(r.data.reconnected ? t('cloudReconnected') : t('connectedOk'))
              if (r.data.webhook_subscribed === false) toast(t('warnSubscribeUnconfirmed'), { duration: 9000 })
              qc.invalidateQueries('instances')
            } else {
              toast.error(t('connectError'))
            }
          }).catch(e => {
            toast.error(metaErrorText(e))
          }).finally(() => {
            window.removeEventListener('message', handleMessage)
            setMetaLoading(false)
          })
        } else {
          window.removeEventListener('message', handleMessage)
          setMetaLoading(false)
          if (response?.status !== 'connected') {
            toast.error(t('metaCancelled'))
          }
        }
      }, {
        config_id:       signupData.configId,
        response_type:   'code',
        override_default_response_type: true,
        extras: {
          setup: {},
          featureType: '',
          sessionInfoVersion: '3',
        },
      })

    } catch (e: any) {
      toast.error(e?.response?.data ? metaErrorText(e) : t('metaNotConfigured'))
      setMetaLoading(false)
    }
  }

  // Server error codes → this page's dictionary (the server text is English).
  const codeText = (e: any, fallback: string) => {
    const d = e?.response?.data || {}
    const code = String(d.code || '')
    const key = SERVER_CODES[code] || SERVER_CODES[code.toLowerCase()]
    if (key) return t(key)
    if (e?.response?.status === 503) return t('waServerUnreachable')
    return fallback
  }
  const metaErrorText = (e: any) => codeText(e, t('connectError'))

  const { data, isLoading, isError, error, refetch } = useQuery('instances', () => axios.get('/api/whatsapp/instances').then(r => r.data))
  const instances: Instance[] = data?.instances || []
  const cloudInstances = instances.filter(i => !i.instance_type || i.instance_type === 'cloud_api')
  const webInstances = instances.filter(i => i.instance_type === 'wa_web')
  const connectedCount = instances.filter(i => i.status === 'connected').length
  const visible = filter === 'cloud' ? cloudInstances : filter === 'web' ? webInstances : instances

  // Show success/error from Meta OAuth redirect
  useEffect(() => {
    const { success, error } = router.query
    if (success === 'connected') {
      toast.success(t('connectedViaMeta'))
      qc.invalidateQueries('instances')
      router.replace('/dashboard/instances', undefined, { shallow: true })
    } else if (error) {
      const errCode = decodeURIComponent(error as string)
      const known = `oauth_${errCode}` in messages.en
      toast.error(known ? t(`oauth_${errCode}` as keyof typeof messages.en) : errCode)
      router.replace('/dashboard/instances', undefined, { shallow: true })
    }
  }, [router.query])

  // Poll QR code status (unchanged)
  useEffect(() => {
    if (!qrInstance) { clearInterval(qrPollRef.current); return }
    qrPollRef.current = setInterval(async () => {
      try {
        const { data } = await axios.get(`/api/whatsapp/wa-web?instanceId=${qrInstance.id}`)
        if (data.status === 'connected') {
          clearInterval(qrPollRef.current)
          setQrInstance(null)
          qc.invalidateQueries('instances')
          toast.success(t('connectedPhone', { phone: data.phoneNumber }))
        } else if (data.qrCode && data.qrCode !== qrInstance.qr_code) {
          setQrInstance(prev => ({ ...prev, qr_code: data.qrCode, status: data.status }))
        }
      } catch {}
    }, 3000)
    return () => clearInterval(qrPollRef.current)
  }, [qrInstance?.id])

  const createCloudMut = useMutation(
    (body) => axios.post('/api/whatsapp/instances', body),
    { onSuccess: (res) => {
        qc.invalidateQueries('instances'); setShowCloudForm(false)
        toast.success(res?.data?.reconnected ? t('cloudReconnected') : t('cloudConnected'))
        const warnKey = WEBHOOK_WARNINGS[res?.data?.webhook_warning_code]
        if (warnKey) toast(t(warnKey, { reason: res?.data?.meta_reason || '' }), { duration: 9000 })
        else if (res?.data?.webhook_warning) toast(res.data.webhook_warning, { duration: 8000 })
      }, onError: (e) => toast.error(e?.response?.data?.code === 'number_in_use' ? t('numberInUse') : apiError(e, t('connectError'))) }
  )

  const setDefaultMut = useMutation(
    (id) => axios.put(`/api/whatsapp/instances/${id}`, { is_default: true }),
    {
      onSuccess: () => { qc.invalidateQueries('instances'); toast.success(t('defaultSet')) },
      onError: (e) => toast.error(apiError(e, t('defaultSetError'))),
    }
  )

  const fixWebhookMut = useMutation(
    (id) => axios.post('/api/whatsapp/subscribe-webhook', { instance_id: id }),
    {
      onSuccess: () => toast.success(t('webhookFixed'), { duration: 6000 }),
      onError: (e) => toast.error(t('webhookFixFailed', { reason: e?.response?.data?.error || '' }), { duration: 9000 }),
    }
  )

  const createWebMut = useMutation(
    () => axios.post('/api/whatsapp/wa-web', { action: 'create' }),
    {
      onSuccess: (res) => {
        qc.invalidateQueries('instances')
        setShowConnect(false)
        const inst = res.data?.instance
        if (inst) {
          setQrInstance({ ...inst, qr_code: res.data?.qrCode || null })
          if (!res.data?.qrCode) toast(t('waitingQr'), { duration: 5000 })
        }
      },
      onError: (e) => {
        if (e?.response?.data?.configured === false) {
          toast.error(t('webNotConfigured'), { duration: 6000 })
        } else {
          toast.error(codeText(e, t('sessionError')), { duration: 5000 })
        }
      },
    }
  )

  const refreshQRMut = useMutation(
    (instanceId) => axios.post('/api/whatsapp/wa-web', { action: 'request_qr', instanceId }),
    {
      onSuccess: (res, instanceId) => {
        const inst = instances.find(i => i.id === instanceId)
        if (inst) setQrInstance(prev => ({ ...(prev?.id === instanceId ? prev : inst), qr_code: res.data?.qrCode || prev?.qr_code || inst.qr_code }))
        toast.success(t('qrRefreshed'))
      },
      onError: (e) => toast.error(codeText(e, t('qrRefreshFailed')), { duration: 6000 }),
    }
  )

  // Closing the QR dialog of a number that was never linked removes it, so an
  // abandoned attempt does not count against the plan's number limit.
  const closeQr = () => {
    const inst = qrInstance
    setQrInstance(null)
    if (inst?.id && inst.instance_type === 'wa_web' && (!inst.phone_number || inst.phone_number === 'pending')) {
      axios.post('/api/whatsapp/wa-web', { action: 'abandon', instanceId: inst.id })
        .catch(() => {})
        .finally(() => qc.invalidateQueries('instances'))
    } else {
      qc.invalidateQueries('instances')
    }
  }

  const deleteMut = useMutation(
    (id) => axios.delete(`/api/whatsapp/instances/${id}`),
    {
      onSuccess: () => { qc.invalidateQueries('instances'); setToDelete(null); toast.success(t('numberDeleted')) },
      onError: (e) => toast.error(apiError(e, t('deleteError'))),
    }
  )

  const appUrl = typeof window !== 'undefined' ? window.location.origin : 'https://your-site.netlify.app'

  const reconnect = (inst: Instance) => { refreshQRMut.mutate(inst.id); setQrInstance(inst) }
  const openManual = () => { setShowConnect(false); setShowCloudForm(true) }

  return (
    <DashboardLayout title={t('title')}>
      <div className="space-y-6">
        <PageHeader
          eyebrow={t('eyebrow')}
          title={t('title')}
          description={t('description')}
          actions={
            <>
              <Button variant="secondary" icon={BookOpenIcon} href="/docs/getting-started/connect-number">{t('guide')}</Button>
              {canEdit && <Button icon={PlusIcon} onClick={() => setShowConnect(true)}>{t('connectNumber')}</Button>}
            </>
          }
        />

        <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
          <StatCard label={t('statAll')} value={String(instances.length)} icon={SignalIcon} loading={isLoading} />
          <StatCard label={t('statConnected')} value={String(connectedCount)} icon={CheckIcon} loading={isLoading}
            sub={instances.length ? t('statDisconnected', { n: instances.length - connectedCount }) : undefined}
            subTone={instances.length - connectedCount > 0 ? 'warning' : 'muted'} />
          <StatCard label="Cloud API" value={String(cloudInstances.length)} icon={CloudIcon} loading={isLoading} sub={t('statOfficial')} />
          <StatCard label="WhatsApp Web" value={String(webInstances.length)} icon={DevicePhoneMobileIcon} loading={isLoading} sub={t('statQr')} />
        </div>

        {isLoading ? (
          <CardsSkeleton count={2} className="h-64" />
        ) : isError ? (
          <ErrorState message={apiError(error, t('loadError'))} onRetry={() => refetch()} />
        ) : instances.length === 0 ? (
          <EmptyState
            variant="card"
            icon={SignalIcon}
            title={t('emptyTitle')}
            description={t('emptyDesc')}
            action={canEdit && 
              <>
                <Button icon={CloudIcon} loading={metaLoading} onClick={launchMetaSignup}>{t('connectMeta')}</Button>
                <Button variant="secondary" icon={QrCodeIcon} loading={createWebMut.isLoading} onClick={() => createWebMut.mutate()}>{t('connectQr')}</Button>
              </>
            }
          />
        ) : (
          <section aria-label={t('linkedNumbers')} className="space-y-4">
            <Tabs
              variant="segmented"
              size="sm"
              idPrefix="numbers"
              aria-label={t('filterLabel')}
              value={filter}
              onChange={v => setFilter(v as typeof filter)}
              tabs={[
                { id: 'all', label: t('filterAll'), count: instances.length },
                { id: 'cloud', label: 'Cloud API', count: cloudInstances.length },
                { id: 'web', label: 'WhatsApp Web', count: webInstances.length },
              ]}
            />
            {visible.length === 0 ? (
              <EmptyState
                variant="card"
                size="sm"
                icon={filter === 'web' ? DevicePhoneMobileIcon : CloudIcon}
                title={filter === 'web' ? t('noWeb') : t('noCloud')}
                action={!canEdit ? undefined : filter === 'web'
                  ? <Button size="sm" icon={QrCodeIcon} loading={createWebMut.isLoading} onClick={() => createWebMut.mutate()}>{t('connectQr')}</Button>
                  : <Button size="sm" icon={CloudIcon} loading={metaLoading} onClick={launchMetaSignup}>{t('connectMeta')}</Button>}
              />
            ) : (
              <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr))]">
                {visible.map(inst => (
                  <NumberCard
                    key={inst.id}
                    inst={inst}
                    onDelete={canEdit ? setToDelete : undefined}
                    onReconnect={canEdit && isWebInstance(inst) ? reconnect : undefined}
                    reconnecting={refreshQRMut.isLoading && refreshQRMut.variables === inst.id}
                    onSetDefault={canEdit ? i => setDefaultMut.mutate(i.id) : undefined}
                    onFixWebhook={!canEdit || isWebInstance(inst) ? undefined : i => fixWebhookMut.mutate(i.id)}
                    fixingWebhook={fixWebhookMut.isLoading && fixWebhookMut.variables === inst.id}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {/* Which method fits? */}
        <Card padding="none">
          <CardHeader title={t('compareTitle')} subtitle={t('compareSubtitle')} divider />
          <div className="grid gap-px bg-line-soft md:grid-cols-2">
            <div className="space-y-2 bg-surface p-5">
              <p className="flex items-center gap-2 font-semibold text-ink"><CloudIcon className="h-5 w-5 text-brand-ink" aria-hidden="true" />{t('cloudOfficial')}</p>
              <ul className="space-y-1.5 text-sm text-body">
                <li>{t('cloud1')}</li>
                <li>{t('cloud2')}</li>
                <li>{t('cloud3')}</li>
                <li>{rich(t('cloud4'), { link: <a className="text-link hover:text-link-hover" href="https://developers.facebook.com" target="_blank" rel="noopener noreferrer" dir="ltr">developers.facebook.com</a> })}</li>
              </ul>
            </div>
            <div className="space-y-2 bg-surface p-5">
              <p className="flex items-center gap-2 font-semibold text-ink"><ExclamationTriangleIcon className="h-5 w-5 text-warning" aria-hidden="true" />{t('webUnofficial')}</p>
              <ul className="space-y-1.5 text-sm text-body">
                <li>{t('web1')}</li>
                <li>{t('web2')}</li>
                <li>{t('web3')}</li>
              </ul>
            </div>
          </div>
        </Card>
      </div>

      <ConnectNumberDialog
        open={showConnect}
        onClose={() => setShowConnect(false)}
        onMeta={launchMetaSignup}
        metaLoading={metaLoading}
        onManual={openManual}
        onWeb={() => createWebMut.mutate()}
        webLoading={createWebMut.isLoading}
      />

      <CloudApiForm
        open={showCloudForm}
        onClose={() => setShowCloudForm(false)}
        loading={createCloudMut.isLoading}
        webhookUrl={`${appUrl}/api/whatsapp/webhook`}
        onSubmit={(d, reset) => createCloudMut.mutate(d, { onSuccess: () => reset() })}
      />

      <QrDialog
        instance={qrInstance}
        onClose={closeQr}
        onRefresh={() => qrInstance && refreshQRMut.mutate(qrInstance.id)}
        refreshing={refreshQRMut.isLoading}
      />

      <ConfirmDialog cancelLabel={t('cancel')}
        destructive
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={() => toDelete && deleteMut.mutate(toDelete.id)}
        loading={deleteMut.isLoading}
        title={t('deleteTitle')}
        description={t('deleteDesc', { name: toDelete?.display_name || toDelete?.phone_number || t('thisNumber') })}
        confirmLabel={t('deleteConfirm')}
      />
    </DashboardLayout>
  )
}
