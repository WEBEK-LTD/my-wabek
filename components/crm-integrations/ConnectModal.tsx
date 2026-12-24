import { useEffect, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useRouter } from 'next/router'
import { ArrowTopRightOnSquareIcon, LockClosedIcon, ShieldCheckIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Field, Input, Modal, Select } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import type { ProviderDef } from '@/lib/integrations/registry'
import { ProviderTile } from './ProviderTile'
import { errMessage } from './shared'

type Key = keyof typeof messages.en

/** Connect form: credential fields, or the OAuth hand-off for providers that sign in with their own app. */
export function ConnectModal({ provider, initial, oauthReady, onClose, onConnected }: {
  provider: ProviderDef | null
  /** Connecting again: the values that are not secret. */
  initial?: Record<string, unknown>
  oauthReady: boolean
  onClose: () => void
  onConnected: (id: string) => void
}) {
  const { t } = useT(messages)
  const router = useRouter()
  const [values, setValues] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [badFields, setBadFields] = useState<string[]>([])

  useEffect(() => {
    if (!provider) return
    const init: Record<string, string> = {}
    for (const f of provider.fields) if (f.type === 'select' && f.options?.length) init[f.key] = f.options[0].value
    for (const f of provider.fields) if (f.public && typeof initial?.[f.key] === 'string') init[f.key] = initial[f.key] as string
    setValues(init); setError(null); setBadFields([])
  }, [provider]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!provider) return <Modal open={false} onClose={onClose} title=""><span /></Modal>
  const name = provider.name
  const isOAuth = provider.auth === 'oauth'

  const submit = async () => {
    setBusy(true); setError(null); setBadFields([])
    try {
      if (isOAuth) {
        const r = await axios.post('/api/integrations/oauth/start', { provider: provider.id, settings: values })
        window.location.href = r.data.url
        return
      }
      const missing = provider.fields.filter(f => f.required && !String(values[f.key] || '').trim()).map(f => f.key)
      if (missing.length) { setBadFields(missing); setError(t('err_missing_fields')); setBusy(false); return }
      const r = await axios.post('/api/integrations/connections', { provider: provider.id, fields: values })
      toast.success(t('connected_toast', { name }))
      setBusy(false)
      onConnected(r.data.connection.id)
      router.push(`/dashboard/crm/connectors/${r.data.connection.id}?connected=1`)
    } catch (e) {
      const fields = (e as { response?: { data?: { fields?: string[] } } })?.response?.data?.fields
      if (Array.isArray(fields)) setBadFields(fields)
      setError(errMessage(e, t as never))
      setBusy(false)
    }
  }

  return (
    <Modal open={!!provider} onClose={busy ? () => {} : onClose} size="md"
      title={t('connect_title', { name })}
      description={isOAuth ? t('connect_desc_oauth', { name }) : t('connect_desc_credentials', { name })}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
        <Button onClick={submit} loading={busy} disabled={isOAuth && !oauthReady}
          iconEnd={isOAuth ? ArrowTopRightOnSquareIcon : undefined}>
          {isOAuth ? t('oauth_continue', { name }) : t('connect_submit')}
        </Button>
      </>}>
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-card border border-line bg-surface-2 p-3">
          <ProviderTile provider={provider} size="sm" />
          <div className="min-w-0">
            <p className="font-semibold text-ink" dir="ltr">{name}</p>
            <p className="text-xs text-muted">{t(`cat_${provider.category}_title` as Key)}</p>
          </div>
        </div>

        {isOAuth && !oauthReady && (
          <p className="rounded-card bg-warning-bg p-3 text-sm text-warning">{t('oauth_unavailable', { name })}</p>
        )}

        {provider.fields.map(f => (
          <Field key={f.key} label={t(`f_${f.key}` as Key)} required={f.required}
            hint={f.helpKey ? t(f.helpKey as Key) : undefined}
            error={badFields.includes(f.key) ? t('required') : undefined}>
            {f.type === 'select'
              ? <Select value={values[f.key] || ''} onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))}
                  options={(f.options || []).map(o => ({ value: o.value, label: (messages.en as Record<string, string>)[`opt_${o.value}`] ? t(`opt_${o.value}` as Key) : o.label }))} />
              : <Input dir="ltr" type={f.type === 'password' ? 'password' : f.type === 'url' ? 'url' : 'text'} autoComplete="off" spellCheck={false}
                  placeholder={f.placeholder} value={values[f.key] || ''} invalid={badFields.includes(f.key)}
                  onChange={e => setValues(v => ({ ...v, [f.key]: e.target.value }))} />}
          </Field>
        ))}

        {error && <p role="alert" className="rounded-card bg-danger-bg p-3 text-sm text-danger">{error}</p>}

        <p className="flex items-start gap-2 text-xs text-muted">
          {isOAuth ? <ShieldCheckIcon className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" /> : <LockClosedIcon className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />}
          <span>{isOAuth ? t('oauth_note', { name }) : t('secure_note')}</span>
        </p>
        <div className="flex flex-wrap gap-1.5">
          {provider.regions.length > 0 && <Badge size="sm" tone="neutral"><span dir="ltr">{provider.regions.join(' · ')}</span></Badge>}
          <Badge size="sm" tone="brand">{isOAuth ? t('cap_oauth') : t('cap_api_key')}</Badge>
        </div>
      </div>
    </Modal>
  )
}
