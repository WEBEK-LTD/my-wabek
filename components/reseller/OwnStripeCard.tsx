// "Payments — your Stripe account": the reseller's OWN Stripe API keys
// (API: /api/reseller/own-stripe, server logic: lib/reseller-stripe.ts).
// Secrets are write-only: the API only reports whether they are set.
import React, { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BoltIcon, CheckCircleIcon, KeyIcon, LinkIcon, SignalIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, Field, Input, Skeleton, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { CopyButton, Notice, SectionTitle, apiError } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/reseller-stripe'

type Status = 'not_set' | 'keys_saved' | 'active' | 'webhook_verified'
type Reason = 'migration_required' | 'payment_method' | 'no_secret_key' | 'not_verified' | 'no_webhook_secret' | 'test_mode' | 'decrypt_failed'

export interface OwnStripeResponse {
  status: Status
  active: boolean
  reason: Reason | null
  has_secret_key: boolean
  has_webhook_secret: boolean
  has_publishable_key: boolean
  publishable_key_last4: string | null
  secret_key_mode: 'live' | 'test' | null
  account: { id: string | null; name: string | null; country: string | null; livemode: boolean | null } | null
  verified_at: string | null
  webhook_verified_at: string | null
  migration_required: boolean
  webhook_url: string | null
  webhook_events: string[]
  live_subscriptions?: number
  test?: { ok: boolean; code?: string; account?: { name: string | null } } | null
}

const STATUS_TONE: Record<Status, Tone> = { not_set: 'neutral', keys_saved: 'warning', active: 'brand', webhook_verified: 'success' }

const SK_RE = /^(sk|rk)_(live|test)_[A-Za-z0-9]{10,255}$/
const PK_RE = /^pk_(live|test)_[A-Za-z0-9]{10,255}$/
const WH_RE = /^whsec_[A-Za-z0-9+/=]{10,255}$/

export const OWN_STRIPE_QUERY = 'reseller-own-stripe'

/** Keys are Latin / monospace; a translated "saved" placeholder keeps the UI direction. */
const ltrInput = (value: string, saved: boolean) => (value || !saved ? { dir: 'ltr' as const, className: 'font-mono' } : {})

export default function OwnStripeCard({ paymentMethod, hasProfile, connectConnected }: {
  /** The payment method selected in the form ('stripe_own' / 'both' are sent with the keys). */
  paymentMethod?: string | null
  hasProfile: boolean
  connectConnected?: boolean
}) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  const qc = useQueryClient()
  const [form, setForm] = useState({ secret_key: '', publishable_key: '', webhook_secret: '' })
  const [touched, setTouched] = useState(false)
  const [confirm, setConfirm] = useState<null | 'remove' | 'force'>(null)

  const { data, isLoading } = useQuery<OwnStripeResponse>(OWN_STRIPE_QUERY, () => axios.get('/api/reseller/own-stripe').then(r => r.data), { enabled: hasProfile })

  const refresh = (d: OwnStripeResponse) => {
    qc.setQueryData(OWN_STRIPE_QUERY, d)
    qc.invalidateQueries('reseller-profile')
    qc.invalidateQueries('reseller-invites') // whether links can carry a discount
  }

  const save = useMutation(
    () => axios.post('/api/reseller/own-stripe', {
      action: 'save',
      ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)),
      ...(paymentMethod === 'stripe_own' || paymentMethod === 'both' ? { payment_method: paymentMethod } : {}),
    }).then(r => r.data as OwnStripeResponse),
    {
      onSuccess: d => {
        refresh(d)
        setForm({ secret_key: '', publishable_key: '', webhook_secret: '' })
        setTouched(false)
        toast.success(d.test?.ok ? (d.test.account?.name ? t('testOk', { name: d.test.account.name }) : t('keysSaved')) : t('keysSaved'))
      },
      onError: e => { toast.error(apiError(e, t('saveError'))) },
    }
  )
  const test = useMutation(
    () => axios.post('/api/reseller/own-stripe', { action: 'test' }).then(r => r.data as OwnStripeResponse),
    {
      onSuccess: d => {
        refresh(d)
        toast.success(d.test?.account?.name ? t('testOk', { name: d.test.account.name }) : t('testOkNoName'))
      },
      onError: (e: any) => {
        if (e?.response?.data?.status) refresh(e.response.data)
        toast.error(apiError(e, t('testError')))
      },
    }
  )
  const remove = useMutation(
    (force: boolean) => axios.delete('/api/reseller/own-stripe', { data: { force } }).then(r => r.data as OwnStripeResponse),
    {
      onSuccess: d => { refresh(d); setConfirm(null); toast.success(t('keysRemoved')) },
      onError: (e: any) => {
        if (e?.response?.data?.code === 'own_stripe_has_subscriptions') { setConfirm('force'); return }
        setConfirm(null)
        toast.error(apiError(e, t('saveError')))
      },
    }
  )

  if (!hasProfile) {
    return (
      <Card>
        <SectionTitle icon={KeyIcon} title={t('title')} subtitle={t('subtitle')} />
        <Notice tone="info">{t('profileFirst')}</Notice>
      </Card>
    )
  }
  if (isLoading || !data) {
    return <Card><Skeleton className="h-72 w-full rounded-card" /></Card>
  }

  const errSk = form.secret_key.trim() && !SK_RE.test(form.secret_key.trim()) ? t('invalidSecret') : undefined
  const errPk = form.publishable_key.trim() && !PK_RE.test(form.publishable_key.trim()) ? t('invalidPk') : undefined
  const errWh = form.webhook_secret.trim() && !WH_RE.test(form.webhook_secret.trim()) ? t('invalidWebhook') : undefined
  const hasInput = !!(form.secret_key.trim() || form.publishable_key.trim() || form.webhook_secret.trim())
  const disabled = data.migration_required
  const anySaved = data.has_secret_key || data.has_webhook_secret || data.has_publishable_key
  const acct = data.account

  return (
    <Card>
      <SectionTitle icon={KeyIcon} title={t('title')} subtitle={t('subtitle')}
        action={<Badge tone={STATUS_TONE[data.status]} dot>{t(`st_${data.status}`)}</Badge>} />

      <p className="text-sm leading-relaxed text-body">{t('intro')}</p>

      <div className="mt-4 space-y-3">
        {data.reason && data.status !== 'not_set' && (
          <Notice tone={data.reason === 'migration_required' || data.reason === 'decrypt_failed' ? 'danger' : 'warning'}>{t(`reason_${data.reason}`)}</Notice>
        )}
        {data.reason === 'migration_required' && data.status === 'not_set' && (
          <Notice tone="warning">{t('reason_migration_required')}</Notice>
        )}
        {data.status === 'active' && <Notice tone="info" icon={SignalIcon} title={t('activeNote')}>{t('waitingWebhook')}</Notice>}
        {data.status === 'webhook_verified' && <Notice tone="success" icon={CheckCircleIcon}>{t('activeNote')}</Notice>}
        {data.active && connectConnected && <Notice tone="info" icon={LinkIcon}>{t('connectNotUsed')}</Notice>}

        {acct && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-card border border-line-soft bg-surface-2/60 px-4 py-3 text-sm">
            <span className="font-medium text-ink">{t('account')}</span>
            <span className="text-body" dir="auto">{acct.name || '—'}{acct.country ? ` · ${acct.country}` : ''}</span>
            {acct.id && <span dir="ltr" className="font-mono text-xs text-muted">{acct.id.replace(/^(acct_).*(.{4})$/, '$1••••$2')}</span>}
            {acct.livemode !== null && <Badge size="sm" tone={acct.livemode ? 'success' : 'warning'}>{acct.livemode ? t('liveMode') : t('testMode')}</Badge>}
            {data.verified_at && <span className="text-xs text-muted">{t('verifiedOn', { date: fmtDate(data.verified_at) })}</span>}
            {data.webhook_verified_at && <span className="text-xs text-muted">{t('webhookVerifiedOn', { date: fmtDate(data.webhook_verified_at) })}</span>}
            {!!data.live_subscriptions && <span className="text-xs text-muted">{t('liveSubs', { n: fmtNumber(data.live_subscriptions) })}</span>}
          </div>
        )}
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field label={t('secretKey')} hint={t('secretKeyHint')} error={touched ? errSk : undefined} className="sm:col-span-2">
          <Input type="password" autoComplete="off" spellCheck={false} {...ltrInput(form.secret_key, data.has_secret_key)} disabled={disabled}
            value={form.secret_key} onBlur={() => setTouched(true)}
            onChange={e => setForm(f => ({ ...f, secret_key: e.target.value }))}
            placeholder={data.has_secret_key ? t('savedPlaceholder') : 'sk_live_…'}
            endAdornment={data.has_secret_key ? <CheckCircleIcon className="h-4 w-4 text-success" aria-hidden="true" /> : undefined} />
        </Field>
        <Field label={t('publishableKey')} hint={t('publishableKeyHint')} error={touched ? errPk : undefined}>
          <Input autoComplete="off" spellCheck={false} {...ltrInput(form.publishable_key, !!data.publishable_key_last4)} disabled={disabled}
            value={form.publishable_key} onBlur={() => setTouched(true)}
            onChange={e => setForm(f => ({ ...f, publishable_key: e.target.value }))}
            placeholder={data.publishable_key_last4 ? t('savedPk', { last4: data.publishable_key_last4 }) : 'pk_live_…'} />
        </Field>
        <Field label={t('webhookSecret')} hint={t('webhookSecretHint')} error={touched ? errWh : undefined}>
          <Input type="password" autoComplete="off" spellCheck={false} {...ltrInput(form.webhook_secret, data.has_webhook_secret)} disabled={disabled}
            value={form.webhook_secret} onBlur={() => setTouched(true)}
            onChange={e => setForm(f => ({ ...f, webhook_secret: e.target.value }))}
            placeholder={data.has_webhook_secret ? t('savedPlaceholder') : 'whsec_…'}
            endAdornment={data.has_webhook_secret ? <CheckCircleIcon className="h-4 w-4 text-success" aria-hidden="true" /> : undefined} />
        </Field>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon={KeyIcon} loading={save.isLoading} disabled={disabled || !hasInput || !!(errSk || errPk || errWh)}
          onClick={() => { setTouched(true); if (!hasInput) { toast.error(t('nothingToSave')); return } save.mutate() }}>
          {t('saveKeys')}
        </Button>
        <Button variant="secondary" icon={BoltIcon} loading={test.isLoading} disabled={disabled || !data.has_secret_key} onClick={() => test.mutate()}>
          {t('testConnection')}
        </Button>
        {anySaved && (
          <Button variant="danger-soft" icon={TrashIcon} className="ms-auto" disabled={disabled} onClick={() => setConfirm('remove')}>{t('removeKeys')}</Button>
        )}
      </div>

      {/* Webhook setup in the reseller's Stripe dashboard */}
      <div className="mt-6 rounded-card border border-line-soft bg-surface-2/60 p-4">
        <p className="text-sm font-semibold text-ink">{t('setupTitle')}</p>
        <p className="mt-0.5 text-xs text-muted">{t('setupSub')}</p>
        <ol className="mt-3 space-y-3 text-sm text-body">
          <Step n={1}>{t('step1')}</Step>
          <Step n={2}>
            {data.webhook_url ? (
              <>
                <span>{t('step2')}</span>
                {/* The full URL, wrapped (it must be copied exactly). */}
                <div className="mt-1.5 flex items-start gap-2 rounded-field border border-line bg-surface py-1.5 pe-1.5 ps-3">
                  <code dir="ltr" aria-label={t('webhookUrl')} className="min-w-0 flex-1 select-all break-all py-1 text-start font-mono text-xs text-ink">{data.webhook_url}</code>
                  <CopyButton text={data.webhook_url} />
                </div>
              </>
            ) : <span className="text-muted">{t('step2Pending')}</span>}
          </Step>
          <Step n={3}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{t('step3')}</span>
              <CopyButton size="xs" text={data.webhook_events.join('\n')} label={t('copyEvents')} />
            </div>
            <ul className="mt-1.5 flex flex-wrap gap-1.5" dir="ltr">
              {data.webhook_events.map(ev => (
                <li key={ev}><code className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-xs text-ink">{ev}</code></li>
              ))}
            </ul>
          </Step>
          <Step n={4}>{t('step4')}</Step>
          <Step n={5}><span className="text-muted">{t('step5')}</span></Step>
        </ol>
      </div>

      <ConfirmDialog cancelLabel={t('cancel')} destructive open={confirm !== null} onClose={() => setConfirm(null)}
        loading={remove.isLoading}
        title={confirm === 'force' ? t('removeForceTitle') : t('removeTitle')}
        description={confirm === 'force' ? t('removeForceDesc', { n: fmtNumber(data.live_subscriptions || 0) }) : t('removeDesc')}
        confirmLabel={confirm === 'force' ? t('removeAnyway') : t('removeKeys')}
        onConfirm={() => remove.mutate(confirm === 'force')} />
    </Card>
  )
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chip text-xs font-semibold text-brand-ink')} aria-hidden="true">{n}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  )
}
