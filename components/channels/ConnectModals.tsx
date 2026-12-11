// Channels page: connect forms (Telegram, SMS, email) and the Meta Page picker.
import { useEffect, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { CheckCircleIcon, LockClosedIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Input, Modal, Select, Skeleton, Switch, Tabs } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/channels'
import type { ExtraChannel } from '@/lib/channels/types'
import { ChannelTile } from './ChannelBadge'

type T = ReturnType<typeof useT<typeof messages.en>>['t']

/** Translated message for an API error of the channels endpoints. */
export function channelError(e: unknown, t: T): string {
  const d = (e as { response?: { data?: { code?: string } } })?.response?.data
  const key = `err_${d?.code || ''}` as keyof typeof messages.en
  return d?.code && key in messages.en ? t(key) : t('err_generic')
}

function SecretsNote() {
  const { t } = useT(messages)
  return <p className="flex items-center gap-1.5 text-xs text-muted"><LockClosedIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t('secrets_note')}</p>
}

// ── Telegram / SMS / email ───────────────────────────────────────────────────

export function ConnectModal({ channel, onClose, onSaved }: { channel: Exclude<ExtraChannel, 'instagram' | 'messenger'> | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useT(messages)
  const [f, setF] = useState<Record<string, any>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setError(null)
    setF(channel === 'sms' ? { provider: 'twilio' } : channel === 'email' ? { inbound_provider: 'mailgun', sending: { provider: 'smtp', smtp: { port: 587, secure: false } } } : {})
  }, [channel])
  const set = (k: string, v: unknown) => setF(p => ({ ...p, [k]: v }))
  const setSending = (path: string, v: unknown) => setF(p => {
    const sending = { ...(p.sending || {}) }
    const [a, b] = path.split('.')
    if (b) sending[a] = { ...(sending[a] || {}), [b]: v }
    else sending[a] = v
    return { ...p, sending }
  })

  const submit = async () => {
    if (!channel) return
    setSaving(true); setError(null)
    try {
      const body: Record<string, unknown> = { ...f, channel }
      if (channel === 'email' && body.sending) {
        const s = body.sending as Record<string, any>
        body.sending = { provider: s.provider, [s.provider]: s[s.provider] || {} }
      }
      await axios.post('/api/channels/accounts', body)
      onSaved()
    } catch (e) {
      setError(channelError(e, t))
    } finally { setSaving(false) }
  }

  const sending = (f.sending || {}) as Record<string, any>
  const title = channel ? t(`ch_${channel}` as 'ch_sms') : ''
  return (
    <Modal open={!!channel} onClose={onClose} size="md" title={title} description={channel ? t(`d_${channel}` as 'd_sms') : undefined}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button loading={saving} onClick={submit}>{t('connect')}</Button>
      </>}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); submit() }}>
        {channel === 'telegram' && (
          <>
            <Field label={t('f_bot_token')} hint={t('f_bot_token_hint')} required>
              <Input dir="ltr" autoComplete="off" spellCheck={false} value={f.bot_token || ''} onChange={e => set('bot_token', e.target.value.trim())} placeholder="123456789:AA…" />
            </Field>
            <Field label={t('f_name')}><Input value={f.name || ''} onChange={e => set('name', e.target.value)} placeholder={t('f_name_ph')} /></Field>
          </>
        )}

        {channel === 'sms' && (
          <>
            <Tabs variant="segmented" size="sm" value={f.provider} onChange={v => set('provider', v)} aria-label={t('f_provider')}
              tabs={[{ id: 'twilio', label: t('twilio') }, { id: 'infobip', label: t('infobip') }]} />
            {f.provider === 'twilio' ? (
              <>
                <Field label={t('f_account_sid')} required><Input dir="ltr" autoComplete="off" value={f.account_sid || ''} onChange={e => set('account_sid', e.target.value.trim())} placeholder="AC…" /></Field>
                <Field label={t('f_auth_token')} required><Input dir="ltr" type="password" autoComplete="new-password" value={f.auth_token || ''} onChange={e => set('auth_token', e.target.value.trim())} /></Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('f_from')} hint={t('f_from_hint')}><Input dir="ltr" value={f.from || ''} onChange={e => set('from', e.target.value)} placeholder="+12025550123" /></Field>
                  <Field label={t('f_msid')} hint={t('f_msid_hint')}><Input dir="ltr" value={f.messaging_service_sid || ''} onChange={e => set('messaging_service_sid', e.target.value.trim())} placeholder="MG…" /></Field>
                </div>
              </>
            ) : (
              <>
                <Field label={t('f_base_url')} hint={t('f_base_url_hint')} required><Input dir="ltr" value={f.base_url || ''} onChange={e => set('base_url', e.target.value.trim())} placeholder="xxxxx.api.infobip.com" /></Field>
                <Field label={t('f_api_key')} required><Input dir="ltr" type="password" autoComplete="new-password" value={f.api_key || ''} onChange={e => set('api_key', e.target.value.trim())} /></Field>
                <Field label={t('f_sender')} hint={t('f_sender_hint')} required><Input dir="ltr" value={f.from || ''} onChange={e => set('from', e.target.value)} /></Field>
              </>
            )}
            <Field label={t('f_name')}><Input value={f.name || ''} onChange={e => set('name', e.target.value)} placeholder={t('f_name_ph')} /></Field>
          </>
        )}

        {channel === 'email' && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('f_address')} hint={t('f_address_hint')} required><Input type="email" dir="ltr" value={f.address || ''} onChange={e => set('address', e.target.value.trim())} placeholder="support@example.com" /></Field>
              <Field label={t('f_from_name')}><Input value={f.from_name || ''} onChange={e => set('from_name', e.target.value)} /></Field>
            </div>
            <fieldset className="flex flex-col gap-3 rounded-2xl border border-line-soft p-4">
              <legend className="px-1 text-sm font-semibold text-ink">{t('f_inbound')}</legend>
              <p className="-mt-1 text-xs text-muted">{t('f_inbound_hint')}</p>
              <Tabs variant="segmented" size="sm" value={f.inbound_provider} onChange={v => set('inbound_provider', v)} aria-label={t('f_inbound')}
                tabs={[{ id: 'mailgun', label: t('mailgun') }, { id: 'sendgrid', label: t('sendgrid') }, { id: 'postmark', label: t('postmark') }]} />
              {f.inbound_provider === 'mailgun' && (
                <Field label={t('f_signing_key')}><Input dir="ltr" type="password" autoComplete="new-password" value={f.inbound_signing_key || ''} onChange={e => set('inbound_signing_key', e.target.value.trim())} /></Field>
              )}
            </fieldset>
            <fieldset className="flex flex-col gap-3 rounded-2xl border border-line-soft p-4">
              <legend className="px-1 text-sm font-semibold text-ink">{t('f_sending')}</legend>
              <Select value={sending.provider} onChange={e => setSending('provider', e.target.value)} aria-label={t('f_provider')}
                options={(['smtp', 'sendgrid', 'mailgun', 'ses'] as const).map(p => ({ value: p, label: t(p) }))} />
              {sending.provider === 'smtp' && (
                <>
                  <div className="grid grid-cols-[1fr_96px] gap-3">
                    <Field label={t('f_smtp_host')} required><Input dir="ltr" value={sending.smtp?.host || ''} onChange={e => setSending('smtp.host', e.target.value.trim())} placeholder="smtp.example.com" /></Field>
                    <Field label={t('f_smtp_port')}><Input dir="ltr" type="number" value={sending.smtp?.port ?? 587} onChange={e => setSending('smtp.port', parseInt(e.target.value) || 0)} /></Field>
                  </div>
                  <Switch size="sm" checked={!!sending.smtp?.secure} onChange={v => setSending('smtp.secure', v)} label={t('f_smtp_secure')} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t('f_smtp_user')} required><Input dir="ltr" autoComplete="off" value={sending.smtp?.user || ''} onChange={e => setSending('smtp.user', e.target.value.trim())} /></Field>
                    <Field label={t('f_smtp_pass')} required><Input dir="ltr" type="password" autoComplete="new-password" value={sending.smtp?.pass || ''} onChange={e => setSending('smtp.pass', e.target.value)} /></Field>
                  </div>
                </>
              )}
              {sending.provider === 'sendgrid' && (
                <Field label={t('f_sg_key')} required><Input dir="ltr" type="password" autoComplete="new-password" value={sending.sendgrid?.api_key || ''} onChange={e => setSending('sendgrid.api_key', e.target.value.trim())} placeholder="SG.…" /></Field>
              )}
              {sending.provider === 'mailgun' && (
                <>
                  <Field label={t('f_mg_key')} required><Input dir="ltr" type="password" autoComplete="new-password" value={sending.mailgun?.api_key || ''} onChange={e => setSending('mailgun.api_key', e.target.value.trim())} /></Field>
                  <div className="grid grid-cols-[1fr_120px] gap-3">
                    <Field label={t('f_mg_domain')} required><Input dir="ltr" value={sending.mailgun?.domain || ''} onChange={e => setSending('mailgun.domain', e.target.value.trim())} placeholder="mg.example.com" /></Field>
                    <Field label={t('f_mg_region')}>
                      <Select value={sending.mailgun?.region || 'us'} onChange={e => setSending('mailgun.region', e.target.value)} options={[{ value: 'us', label: t('region_us') }, { value: 'eu', label: t('region_eu') }]} />
                    </Field>
                  </div>
                </>
              )}
              {sending.provider === 'ses' && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t('f_ses_key')} required><Input dir="ltr" autoComplete="off" value={sending.ses?.access_key_id || ''} onChange={e => setSending('ses.access_key_id', e.target.value.trim())} placeholder="AKIA…" /></Field>
                    <Field label={t('f_ses_region')} required><Input dir="ltr" value={sending.ses?.region || ''} onChange={e => setSending('ses.region', e.target.value.trim())} placeholder="eu-west-1" /></Field>
                  </div>
                  <Field label={t('f_ses_secret')} required><Input dir="ltr" type="password" autoComplete="new-password" value={sending.ses?.secret_access_key || ''} onChange={e => setSending('ses.secret_access_key', e.target.value.trim())} /></Field>
                </>
              )}
            </fieldset>
            <Field label={t('f_name')}><Input value={f.name || ''} onChange={e => set('name', e.target.value)} placeholder={t('f_name_ph')} /></Field>
          </>
        )}

        <SecretsNote />
        {error && <p role="alert" className="rounded-xl border border-danger/25 bg-danger-bg px-3.5 py-2.5 text-sm text-danger">{error}</p>}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  )
}

// ── Meta (Facebook Pages + Instagram) picker ─────────────────────────────────

interface PendingPage {
  id: string; name: string; picture: string | null
  instagram: { id: string; username: string | null; picture: string | null } | null
  connected: { messenger: boolean; instagram: boolean }
}

export function MetaPickModal({ pendingKey, onClose, onSaved }: { pendingKey: string | null; onClose: () => void; onSaved: (failed: string[]) => void }) {
  const { t } = useT(messages)
  const { data, isLoading, isError } = useQuery<{ pages: PendingPage[] }>(['channels-meta-pages', pendingKey], () => axios.get('/api/channels/meta/pages', { params: { key: pendingKey } }).then(r => r.data), { enabled: !!pendingKey, retry: false })
  const [sel, setSel] = useState<Record<string, { messenger: boolean; instagram: boolean }>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const init: typeof sel = {}
    for (const p of data?.pages || []) init[p.id] = { messenger: !p.connected.messenger, instagram: !!p.instagram && !p.connected.instagram }
    setSel(init)
  }, [data])
  const count = Object.values(sel).reduce((n, v) => n + (v.messenger ? 1 : 0) + (v.instagram ? 1 : 0), 0)

  const submit = async () => {
    setSaving(true); setError(null)
    try {
      const items = Object.entries(sel).map(([page_id, v]) => ({ page_id, ...v })).filter(i => i.messenger || i.instagram)
      const { data: r } = await axios.post('/api/channels/meta/pages', { key: pendingKey, items })
      onSaved((r.failed || []).map((f: { page_id: string }) => data?.pages.find(p => p.id === f.page_id)?.name || f.page_id))
    } catch (e) {
      setError(channelError(e, t))
    } finally { setSaving(false) }
  }

  return (
    <Modal open={!!pendingKey} onClose={onClose} size="lg" title={t('meta_pick_title')} description={t('meta_pick_desc')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button loading={saving} disabled={!count || isError} onClick={submit}>{t('meta_connect_selected')}</Button>
      </>}>
      {isLoading ? <Skeleton lines={4} /> : isError ? (
        <p className="text-sm text-muted">{t('meta_pick_expired')}</p>
      ) : !data?.pages.length ? (
        <p className="text-sm text-muted">{t('meta_pick_none')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.pages.map(p => {
            const v = sel[p.id] || { messenger: false, instagram: false }
            const row = (ch: 'messenger' | 'instagram', label: React.ReactNode, disabled: boolean, done: boolean) => (
              <label className={cn('flex items-center gap-3 rounded-xl border px-3 py-2.5 transition', disabled ? 'border-line-soft opacity-70' : 'cursor-pointer border-line hover:border-line-strong')}>
                <ChannelTile channel={ch} />
                <span className="min-w-0 flex-1 text-sm">{label}</span>
                {done ? <span className="inline-flex items-center gap-1 text-xs font-medium text-success"><CheckCircleIcon className="h-4 w-4" aria-hidden="true" />{t('meta_connected_already')}</span> : null}
                <Checkbox checked={v[ch]} disabled={disabled} onChange={e => setSel(s => ({ ...s, [p.id]: { ...v, [ch]: (e.target as HTMLInputElement).checked } }))} aria-label={`${t(`ch_${ch}`)} · ${p.name}`} />
              </label>
            )
            return (
              <li key={p.id} className="flex flex-col gap-2 rounded-2xl border border-line-soft bg-surface-2 p-3">
                <p className="px-1 text-sm font-semibold text-ink" dir="auto">{p.name}</p>
                {row('messenger', <><span className="font-medium text-ink">{t('ch_messenger')}</span> · <bdi>{p.name}</bdi></>, false, p.connected.messenger)}
                {p.instagram
                  ? row('instagram', <><span className="font-medium text-ink">{t('ch_instagram')}</span> · <bdi dir="ltr">@{p.instagram.username || p.instagram.id}</bdi></>, false, p.connected.instagram)
                  : <p className="px-1 text-xs text-muted">{t('meta_no_ig')}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {error && <p role="alert" className="mt-3 rounded-xl border border-danger/25 bg-danger-bg px-3.5 py-2.5 text-sm text-danger">{error}</p>}
    </Modal>
  )
}
