// Email marketing settings: the account's own sending provider, sender
// identity (company + postal address), test send and the event webhook URL.
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, BuildingOffice2Icon, CheckCircleIcon, ClipboardDocumentIcon, ExclamationTriangleIcon, PaperAirplaneIcon, ServerStackIcon, ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import { Button, Card, ConfirmDialog, Field, Input, Select, Skeleton, Switch, Tabs, Textarea } from '@/components/ui'
import { SectionHeader } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/email-marketing'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import { hexColor } from '@/lib/hex-color'
import { emailErrorText, EmailLoadState, errText, LANGS, rebase, type Lang } from './shared'

type Provider = 'smtp' | 'sendgrid' | 'mailgun' | 'ses'
type Key = keyof typeof messages.en
const MASK = '••••••••'

interface SettingsData {
  settings: null | {
    provider_config: null | {
      provider: Provider; from_email: string; from_name: string | null; reply_to: string | null
      smtp?: { host: string; port: number; secure: boolean; user: string; pass: string }
      sendgrid?: { api_key: string }; mailgun?: { api_key: string; domain: string; region: 'us' | 'eu' }
      ses?: { access_key_id: string; secret_access_key: string; region: string }
    }
    company_name: string | null; physical_address: string | null; brand_color: string; default_language: Lang
    webhook_signing_key_set: boolean; last_test_at: string | null; last_test_ok: boolean | null
  }
  webhooks: null | { sendgrid: string; mailgun: string; ses: string }
  ready: boolean
}

interface Form {
  provider: Provider; from_email: string; from_name: string; reply_to: string
  smtp_host: string; smtp_port: string; smtp_secure: boolean; smtp_user: string; smtp_pass: string
  sg_key: string; mg_key: string; mg_domain: string; mg_region: 'us' | 'eu'; ses_key: string; ses_secret: string; ses_region: string
  company_name: string; physical_address: string; brand_color: string; default_language: Lang; signing_key: string
}

function toForm(d: SettingsData['settings']): Form {
  const c = d?.provider_config
  return {
    provider: c?.provider || 'smtp', from_email: c?.from_email || '', from_name: c?.from_name || '', reply_to: c?.reply_to || '',
    smtp_host: c?.smtp?.host || '', smtp_port: String(c?.smtp?.port || 587), smtp_secure: !!c?.smtp?.secure, smtp_user: c?.smtp?.user || '', smtp_pass: c?.smtp?.pass || '',
    sg_key: c?.sendgrid?.api_key || '', mg_key: c?.mailgun?.api_key || '', mg_domain: c?.mailgun?.domain || '', mg_region: c?.mailgun?.region || 'us',
    ses_key: c?.ses?.access_key_id || '', ses_secret: c?.ses?.secret_access_key || '', ses_region: c?.ses?.region || 'eu-west-1',
    company_name: d?.company_name || '', physical_address: d?.physical_address || '', brand_color: d?.brand_color || '#0B8A92',
    default_language: d?.default_language || 'en', signing_key: '',
  }
}

const IDENTITY: (keyof Form)[] = ['company_name', 'physical_address', 'brand_color', 'default_language']
const changed = (f: Form, base: Form, keys: (keyof Form)[]) => keys.some(k => f[k] !== base[k])

function providerBody(f: Form) {
  const provider_config: Record<string, unknown> = { provider: f.provider, from_email: f.from_email.trim(), from_name: f.from_name.trim() || null, reply_to: f.reply_to.trim() || null }
  if (f.provider === 'smtp') provider_config.smtp = { host: f.smtp_host.trim(), port: Number(f.smtp_port) || 587, secure: f.smtp_secure, user: f.smtp_user, pass: f.smtp_pass }
  if (f.provider === 'sendgrid') provider_config.sendgrid = { api_key: f.sg_key }
  if (f.provider === 'mailgun') provider_config.mailgun = { api_key: f.mg_key, domain: f.mg_domain.trim(), region: f.mg_region }
  if (f.provider === 'ses') provider_config.ses = { access_key_id: f.ses_key.trim(), secret_access_key: f.ses_secret, region: f.ses_region.trim() }
  return { provider_config }
}
const identityBody = (f: Form) => ({ company_name: f.company_name, physical_address: f.physical_address, brand_color: f.brand_color, default_language: f.default_language })

function Secret({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint?: string }) {
  const { t } = useT(messages)
  return (
    <Field label={label} hint={value === MASK ? t('secret_kept') : hint}>
      <Input type="password" dir="ltr" autoComplete="new-password" value={value} onFocus={e => { if (value === MASK) e.currentTarget.select() }} onChange={e => onChange(e.target.value)} />
    </Field>
  )
}

function CopyRow({ url }: { url: string }) {
  const { t } = useT(messages)
  return (
    <div className="flex items-center gap-2">
      <Input readOnly dir="ltr" value={url} className="font-mono text-xs" onFocus={e => e.currentTarget.select()} aria-label="URL" />
      <Button variant="secondary" size="sm" icon={ClipboardDocumentIcon} onClick={() => { void navigator.clipboard?.writeText(url).then(() => toast.success(t('copied'))) }}>{t('copy')}</Button>
    </div>
  )
}

export function SettingsPanel({ canEdit }: { canEdit: boolean }) {
  const { t, lang, fmtRelative } = useT(messages)
  const has = (k: string) => k in messages.en
  const qc = useQueryClient()
  const q = useQuery<SettingsData>('email-mkt-settings', () => axios.get('/api/email-marketing/settings').then(r => r.data))
  const [f, setF] = useState<Form>(toForm(null))
  const [saving, setSaving] = useState<'provider' | 'identity' | 'key' | null>(null)
  const [testTo, setTestTo] = useState('')
  const [testing, setTesting] = useState(false)
  const [rotateOpen, setRotateOpen] = useState(false)
  // Each part is saved on its own: what is typed in the other parts stays.
  const base = useRef<Form>(toForm(null))
  const take = (d: SettingsData, sent: Form) => { const to = toForm(d.settings); base.current = to; setF(cur => rebase(cur, sent, to)) }
  useEffect(() => { if (q.data) take(q.data, base.current) }, [q.data])
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(p => ({ ...p, [k]: v }))

  const stored = toForm(q.data?.settings || null)
  const provDirty = !!q.data && changed(f, stored, (Object.keys(f) as (keyof Form)[]).filter(k => !IDENTITY.includes(k) && k !== 'signing_key'))
  const idDirty = !!q.data && changed(f, stored, IDENTITY)
  const colorBad = !hexColor(f.brand_color)
  useLeaveGuard(canEdit && (provDirty || idDirty || !!f.signing_key.trim()), t('leave_question'))

  if (q.error && !q.data) return <EmailLoadState error={q.error} onRetry={() => q.refetch()} notMigrated={t('err_not_migrated')} />
  if (q.isLoading || !q.data) return <div className="grid gap-6 lg:grid-cols-2"><Card><Skeleton lines={6} /></Card><Card><Skeleton lines={6} /></Card></div>

  const s = q.data.settings
  const save = async (part: 'provider' | 'identity' | 'key', body: Record<string, unknown>, done: Key = 'saved') => {
    const keys = (Object.keys(f) as (keyof Form)[]).filter(k => (part === 'key' ? k === 'signing_key' : part === 'identity' ? IDENTITY.includes(k) : !IDENTITY.includes(k) && k !== 'signing_key'))
    // The parts that were not saved count as changed since the last answer, the saved one since now.
    const sent = { ...base.current, ...Object.fromEntries(keys.map(k => [k, f[k]])) } as Form
    setSaving(part)
    try {
      const r = await axios.put('/api/email-marketing/settings', body)
      take(r.data, sent)
      qc.setQueryData('email-mkt-settings', r.data)
      void qc.invalidateQueries('email-mkt-campaigns')
      toast.success(t(done))
    } catch (e) { toast.error(errText<Key>(e, t, has)) } finally { setSaving(null) }
  }
  const test = async () => {
    setTesting(true)
    try {
      await axios.post('/api/email-marketing/settings', { action: 'test', email: testTo.trim() })
      toast.success(t('test_sent'))
    } catch (e) {
      const b = (e as { response?: { data?: { code?: string; error?: string } } })?.response?.data
      toast.error(b?.code === 'send_failed' ? t('test_failed', { error: emailErrorText(b.error || '', lang) }) : errText<Key>(e, t, has))
    } finally { setTesting(false); void q.refetch() }
  }
  const rotate = async () => {
    try { const r = await axios.post('/api/email-marketing/settings', { action: 'rotate_webhook' }); qc.setQueryData('email-mkt-settings', r.data); toast.success(t('rotated')) } catch (e) { toast.error(errText<Key>(e, t, has)) }
    setRotateOpen(false)
  }
  const hooks = q.data.webhooks
  const providerStored = s?.provider_config?.provider === f.provider
  const keySet = !!s?.webhook_signing_key_set && providerStored

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
      <div className="flex min-w-0 flex-col gap-6">
        <Card padding="none">
          <SectionHeader title={t('set_provider')} subtitle={t('set_provider_sub')} icon={ServerStackIcon}
            action={canEdit ? <Button size="sm" loading={saving === 'provider'} disabled={!provDirty} onClick={() => save('provider', providerBody(f))}>{t('save')}</Button> : undefined} />
          <fieldset disabled={!canEdit} className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="-mx-1 overflow-x-auto px-1 pb-1">
              <Tabs variant="segmented" size="sm" value={f.provider} onChange={v => set('provider', v as Provider)} aria-label={t('set_provider')}
                tabs={(['smtp', 'sendgrid', 'mailgun', 'ses'] as Provider[]).map(p => ({ id: p, label: t(`provider_${p}` as Key), disabled: !canEdit }))} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('from_email')} hint={t('from_email_hint')} required><Input type="email" dir="ltr" value={f.from_email} onChange={e => set('from_email', e.target.value)} placeholder="news@yourshop.com" /></Field>
              <Field label={t('from_name')}><Input dir="auto" value={f.from_name} maxLength={120} onChange={e => set('from_name', e.target.value)} /></Field>
            </div>
            <Field label={t('reply_to')}><Input type="email" dir="ltr" value={f.reply_to} onChange={e => set('reply_to', e.target.value)} /></Field>
            {f.provider === 'smtp' && (
              <>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
                  <Field label={t('smtp_host')} required><Input dir="ltr" value={f.smtp_host} onChange={e => set('smtp_host', e.target.value)} placeholder="smtp.yourhost.com" /></Field>
                  <Field label={t('smtp_port')}><Input type="number" dir="ltr" min={1} max={65535} value={f.smtp_port} onChange={e => set('smtp_port', e.target.value)} /></Field>
                </div>
                <Switch size="sm" checked={f.smtp_secure} onChange={v => set('smtp_secure', v)} label={t('smtp_secure')} disabled={!canEdit} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('smtp_user')} required><Input dir="ltr" autoComplete="off" value={f.smtp_user} onChange={e => set('smtp_user', e.target.value)} /></Field>
                  <Secret label={t('smtp_pass')} value={f.smtp_pass} onChange={v => set('smtp_pass', v)} />
                </div>
              </>
            )}
            {f.provider === 'sendgrid' && <Secret label={t('api_key')} value={f.sg_key} onChange={v => set('sg_key', v)} hint="SG.…" />}
            {f.provider === 'mailgun' && (
              <>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px]">
                  <Field label={t('mg_domain')} required><Input dir="ltr" value={f.mg_domain} onChange={e => set('mg_domain', e.target.value)} placeholder="mg.yourshop.com" /></Field>
                  <Field label={t('mg_region')}><Select value={f.mg_region} onChange={e => set('mg_region', e.target.value === 'eu' ? 'eu' : 'us')} options={[{ value: 'us', label: t('region_us') }, { value: 'eu', label: t('region_eu') }]} /></Field>
                </div>
                <Secret label={t('api_key')} value={f.mg_key} onChange={v => set('mg_key', v)} />
              </>
            )}
            {f.provider === 'ses' && (
              <>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_160px]">
                  <Field label={t('ses_key')} hint={t('ses_hint')} required><Input dir="ltr" autoComplete="off" value={f.ses_key} onChange={e => set('ses_key', e.target.value)} placeholder="AKIA…" /></Field>
                  <Field label={t('ses_region')}><Input dir="ltr" value={f.ses_region} onChange={e => set('ses_region', e.target.value)} placeholder="eu-west-1" /></Field>
                </div>
                <Secret label={t('ses_secret')} value={f.ses_secret} onChange={v => set('ses_secret', v)} />
              </>
            )}
          </fieldset>
        </Card>

        <Card padding="none">
          <SectionHeader title={t('set_identity')} subtitle={t('set_identity_sub')} icon={BuildingOffice2Icon} tone="violet"
            action={canEdit ? <Button size="sm" loading={saving === 'identity'} disabled={!idDirty || colorBad} onClick={() => save('identity', identityBody(f))}>{t('save')}</Button> : undefined} />
          <fieldset disabled={!canEdit} className="flex flex-col gap-4 p-5 sm:p-6">
            <Field label={t('company_name')} required><Input dir="auto" value={f.company_name} maxLength={120} onChange={e => set('company_name', e.target.value)} /></Field>
            <Field label={t('address')} required><Textarea dir="auto" rows={2} value={f.physical_address} maxLength={400} onChange={e => set('physical_address', e.target.value)} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('brand_color')} error={colorBad ? t('color_invalid') : undefined}>
                <div className="flex items-center gap-2">
                  <input type="color" value={hexColor(f.brand_color) || '#0b8a92'} onChange={e => set('brand_color', e.target.value)} aria-label={t('brand_color')} className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-1" />
                  <Input dir="ltr" value={f.brand_color} maxLength={7} invalid={colorBad} onChange={e => set('brand_color', e.target.value)} className="font-mono" />
                </div>
              </Field>
              <Field label={t('default_language')}>
                <Select value={f.default_language} onChange={e => set('default_language', e.target.value as Lang)} options={LANGS.map(l => ({ value: l, label: t(`lang_${l}` as Key) }))} />
              </Field>
            </div>
          </fieldset>
        </Card>
      </div>

      <div className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-20">
        <Card padding="none">
          <SectionHeader title={t('test_title')} subtitle={t('test_desc')} icon={PaperAirplaneIcon} tone="success" />
          <div className="flex flex-col gap-3 p-5">
            <Field label={t('test_to')}>
              <div className="flex gap-2">
                <Input type="email" dir="ltr" value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="you@company.com" />
                <Button variant="secondary" loading={testing} disabled={!canEdit || !testTo.trim() || !s?.provider_config || provDirty} onClick={test}>{t('test_btn')}</Button>
              </div>
            </Field>
            {s?.last_test_at && (
              <p className={s.last_test_ok ? 'flex items-center gap-1.5 text-xs text-success' : 'flex items-center gap-1.5 text-xs text-warning'}>
                {s.last_test_ok ? <CheckCircleIcon className="h-4 w-4" aria-hidden="true" /> : <ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />}
                {s.last_test_ok ? t('last_test_ok', { when: fmtRelative(s.last_test_at) }) : t('last_test_bad', { when: fmtRelative(s.last_test_at) })}
              </p>
            )}
          </div>
        </Card>

        <Card padding="none">
          <SectionHeader title={t('set_webhooks')} subtitle={t('set_webhooks_sub')} icon={ShieldCheckIcon} tone="warning"
            action={canEdit && hooks ? <Button size="sm" variant="ghost" icon={ArrowPathIcon} onClick={() => setRotateOpen(true)}>{t('rotate')}</Button> : undefined} />
          <div className="flex flex-col gap-4 p-5">
            {f.provider === 'smtp' ? <p className="text-sm text-body">{t('wh_smtp')}</p> : !hooks ? <p className="text-sm text-muted">{t('err_not_configured')}</p> : (
              <>
                <p className="text-sm leading-relaxed text-body">{t(`wh_${f.provider}` as Key)}</p>
                <CopyRow url={hooks[f.provider as 'sendgrid' | 'mailgun' | 'ses']} />
                {(f.provider === 'mailgun' || f.provider === 'sendgrid') && (
                  <>
                  {f.provider === 'mailgun' && providerStored && !keySet && (
                    <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-bg px-3 py-2.5 text-[13px] text-warning">
                      <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('signing_key_missing')}
                    </p>
                  )}
                  <Field label={t('signing_key')} hint={!providerStored ? t('signing_key_first') : keySet ? t('signing_key_set') : f.provider === 'mailgun' ? t('signing_key_mailgun_hint') : t('signing_key_sendgrid_hint')}>
                    <Input type="password" dir="ltr" autoComplete="new-password" disabled={!canEdit || !providerStored} value={f.signing_key} placeholder={keySet ? MASK : ''} onChange={e => set('signing_key', e.target.value)} />
                  </Field>
                  </>
                )}
                {canEdit && providerStored && (f.signing_key.trim() || keySet) && (
                  <div className="flex flex-wrap gap-2">
                    {f.signing_key.trim() && <Button size="sm" loading={saving === 'key'} onClick={() => save('key', { webhook_signing_key: f.signing_key.trim() })}>{t('save')}</Button>}
                    {keySet && <Button size="sm" variant="ghost" loading={saving === 'key' && !f.signing_key.trim()} onClick={() => save('key', { webhook_signing_key: '' }, 'signing_key_removed')}>{t('signing_key_remove')}</Button>}
                  </div>
                )}
              </>
            )}
          </div>
        </Card>
      </div>

      <ConfirmDialog open={rotateOpen} onClose={() => setRotateOpen(false)} onConfirm={rotate} title={t('rotate_title')} description={t('rotate_desc')} confirmLabel={t('rotate')} />
    </div>
  )
}
