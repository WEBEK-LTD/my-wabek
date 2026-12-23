import React, { useEffect, useRef } from 'react'
import { useForm } from 'react-hook-form'
import { CloudIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal } from '@/components/ui'
import { CopyField, Notice, rich } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/instances'
import { useProblemText } from './CloudIssues'
import { numberName, problemOf, type Instance } from './instance'

export interface CloudApiValues {
  phone_number: string
  display_name?: string
  phone_number_id: string
  waba_id: string
  access_token: string
}

/** The field a refusal of the server is about. */
const REFUSED_FIELD: Record<string, keyof CloudApiValues> = {
  same_ids: 'waba_id', wrong_waba: 'waba_id', number_not_in_waba: 'waba_id',
  wrong_phone_id: 'phone_number_id', phone_not_found: 'phone_number_id',
  token: 'access_token', no_permission: 'access_token',
}
const DIGITS = /^\s*\d{5,30}\s*$/

/** Manual Cloud API setup, and new details for a number that is connected already (`inst`). */
export function CloudApiForm({ open, inst, onClose, onSubmit, loading, error, errorText, onMeta, metaLoading, webhookUrl }: {
  open: boolean
  inst?: Instance | null
  onClose: () => void
  onSubmit: (values: CloudApiValues, reset: () => void) => void
  loading?: boolean
  /** Refusal of the last attempt; `errorText` when it is not about one of the fields. */
  error?: unknown
  errorText?: string
  onMeta: () => void
  metaLoading?: boolean
  webhookUrl: string
}) {
  const { register, handleSubmit, reset, setError, setFocus, formState: { errors } } = useForm<CloudApiValues>()
  const { t } = useT(messages)
  const problemText = useProblemText()

  // What was typed for a new number survives closing the dialog by mistake.
  const filled = useRef(false)
  useEffect(() => {
    if (!open || (!inst && !filled.current)) return
    filled.current = !!inst
    reset({
      phone_number: inst?.phone_number || '', display_name: inst?.display_name || '', phone_number_id: inst?.phone_number_id || '',
      waba_id: inst?.waba_id || '', access_token: '',
    })
  }, [open, inst, reset])

  const problem = problemOf(error)
  const field = problem ? REFUSED_FIELD[problem.code] : undefined
  useEffect(() => {
    if (!open || !field || !problem) return
    setError(field, { type: 'refused', message: problem.code })
    setFocus(field)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error, open])
  const fieldError = (name: keyof CloudApiValues) => {
    const e = errors[name]
    return !e ? undefined : e.type === 'required' ? t('required') : e.type === 'pattern' ? t('idInvalid') : problemText({ code: String(e.message) })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      icon={CloudIcon}
      title={inst ? t('cloudReconnectTitle', { name: numberName(inst) || t('waNumber') }) : t('cloudFormTitle')}
      description={inst ? t('cloudReconnectDesc') : t('cloudFormDesc')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
          <Button type="submit" form="cloud-api-form" loading={loading}>{inst ? t('reconnect') : t('connectSubmit')}</Button>
        </>
      }
    >
      <form id="cloud-api-form" onSubmit={handleSubmit(d => onSubmit(d, () => reset()))} className="space-y-4" noValidate>
        {inst && (
          <Notice tone="info" title={t('viaMetaTitle')}>
            <p>{t('viaMetaBody')}</p>
            <Button size="sm" variant="secondary" icon={CloudIcon} loading={metaLoading} onClick={onMeta} className="mt-3">{t('connectMeta')}</Button>
          </Notice>
        )}
        {!!error && !field && <Notice tone="danger" title={t('refusedTitle')}>{problem ? problemText(problem) : errorText}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('phoneLabel')} required error={fieldError('phone_number')}>
            <Input {...register('phone_number', { required: true })} placeholder="+905551234567" dir="ltr" />
          </Field>
          <Field label={t('displayName')}>
            <Input {...register('display_name')} placeholder={t('displayNamePlaceholder')} />
          </Field>
          <Field label={t('phoneNumberIdLabel')} hint={t('sameIdHint')} required error={fieldError('phone_number_id')}>
            <Input {...register('phone_number_id', { required: true, pattern: DIGITS })} placeholder="123456789012345" dir="ltr" className="font-mono" />
          </Field>
          {/* Optional on the server too; without it Meta cannot be subscribed
              for incoming messages (the server returns a warning). */}
          <Field label={t('wabaIdLabel')} hint={t('wabaOptionalHint')} error={fieldError('waba_id')}>
            <Input {...register('waba_id', { pattern: DIGITS, validate: (v, f) => !v?.trim() || v.trim() !== f.phone_number_id?.trim() || 'same_ids' })} placeholder="987654321098765" dir="ltr" className="font-mono" />
          </Field>
        </div>
        <Field label={t('tokenLabel')} hint={t('tokenHint')} required error={fieldError('access_token')}>
          <Input {...register('access_token', { required: true })} type="password" placeholder="EAAx…" dir="ltr" className="font-mono" autoComplete="off" />
        </Field>
        <Notice tone="warning" title={t('tokenWarnTitle')}>
          {rich(t('tokenWarnBody'), {
            path: <strong>{t('tokenWarnPath')}</strong>,
            perm1: <code dir="ltr" className="font-mono">whatsapp_business_messaging</code>,
            perm2: <code dir="ltr" className="font-mono">whatsapp_business_management</code>,
          })}
        </Notice>
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-ink">{t('webhookLabel')}</p>
          <CopyField value={webhookUrl} />
        </div>
      </form>
    </Modal>
  )
}
