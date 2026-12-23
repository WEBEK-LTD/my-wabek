// What keeps a Cloud API number from working and the next step for its owner:
// registration at Meta, incoming messages, a token Meta no longer accepts.
import React, { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, BoltIcon, KeyIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, Input, Modal, Spinner } from '@/components/ui'
import { CopyField, Notice, apiError, apiStatus, rich } from '@/components/settings/Shared'
import { numberState } from '@/lib/number-state'
import { toLatinDigits } from '@/lib/bot-text'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/instances'
import { numberName, problemOf, receiveProblem, type Instance, type Problem } from './instance'

/** Text of a problem Meta reported (codes: lib/cloud-number.ts). */
export function useProblemText() {
  const { t } = useT(messages)
  return (p: Problem): React.ReactNode => {
    const key = `cp_${p.code}` as keyof typeof messages.en
    return rich(t(key in messages.en ? key : 'cp_other'), {
      perm1: <code dir="ltr" className="break-all font-mono text-[0.92em]">whatsapp_business_management</code>,
      perm2: <code dir="ltr" className="break-all font-mono text-[0.92em]">whatsapp_business_messaging</code>,
      reason: p.message ? <span dir="auto">{p.message}</span> : null,
    })
  }
}

/** Only new details (token, IDs) help. */
const NEEDS_DETAILS = ['token', 'no_permission', 'phone_not_found', 'wrong_phone_id', 'no_waba', 'wrong_waba', 'number_not_in_waba', 'waba_not_found']
/** Meta may say something else after a change over there. */
const CAN_CHANGE = ['no_permission', 'phone_not_found', 'waba_not_found', 'not_subscribed', 'other']

export function CloudIssues({ inst, onReconnect, onFixWebhook, fixingWebhook }: {
  inst: Instance
  /** Omitted for view-only team members, like onFixWebhook. */
  onReconnect?: (inst: Instance) => void
  onFixWebhook?: (inst: Instance) => void
  fixingWebhook?: boolean
}) {
  const { t } = useT(messages)
  const problemText = useProblemText()
  const qc = useQueryClient()
  const [pin, setPin] = useState('')
  const state = numberState(inst)
  const registration = state === 'unregistered' ? inst.registration_error || null : null
  const receive = receiveProblem(inst)

  const activate = useMutation((code: string) => axios.post(`/api/whatsapp/instances/${inst.id}/register`, code ? { pin: code } : {}), {
    onSuccess: res => {
      setPin('')
      toast.success(numberState(res.data.instance) === 'connected' ? t('activatedOk') : t('activatingBody'), { duration: 6000 })
    },
    onError: e => {
      const p = problemOf(e)
      toast.error(p ? <span>{problemText(p)}</span> : apiStatus(e) === 500 ? t('activationFailed') : apiError(e, t('activationFailed')), { duration: 9000 })
    },
    onSettled: () => { qc.invalidateQueries('instances') },
  })
  const asksPin = registration?.code === 'pin_mismatch' || registration?.code === 'pin_locked'
  const pinDigits = toLatinDigits(pin).replace(/\D/g, '')
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (asksPin && pinDigits.length !== 6) { toast.error(t('pinInvalid')); return }
    activate.mutate(asksPin ? pinDigits : '')
  }
  const reconnectButton = onReconnect && <Button size="sm" icon={KeyIcon} onClick={() => onReconnect(inst)}>{t('reconnect')}</Button>

  return (
    <div className="space-y-3 px-5 pb-5 empty:hidden">
      {state === 'unregistered' && (
        <Notice tone="warning" title={t('regTitle')}>
          <p>{registration ? problemText(registration) : t('regBody')}</p>
          {onReconnect && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {registration && NEEDS_DETAILS.includes(registration.code) ? (
                <>
                  {reconnectButton}
                  <Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={activate.isLoading} onClick={() => activate.mutate('')}>{t('checkAgain')}</Button>
                </>
              ) : (
                <form onSubmit={submit} className="flex flex-wrap items-center gap-2" noValidate>
                  {asksPin && (
                    <Input size="sm" value={pin} onChange={e => setPin(e.target.value)} aria-label={t('pinLabel')} placeholder="123456"
                      inputMode="numeric" autoComplete="off" maxLength={6} dir="ltr" className="w-28 font-mono tracking-widest" />
                  )}
                  <Button type="submit" size="sm" icon={BoltIcon} loading={activate.isLoading}>{t('activate')}</Button>
                </form>
              )}
            </div>
          )}
        </Notice>
      )}

      {state === 'activating' && (
        <Notice tone="info" action={onReconnect && <Button size="sm" variant="ghost" icon={ArrowPathIcon} loading={activate.isLoading} onClick={() => activate.mutate('')}>{t('checkAgain')}</Button>}>
          {t('activatingBody')}
        </Notice>
      )}

      {state === 'disconnected' && (
        <Notice tone="danger">
          <p>{t('cloudLost')}</p>
          {reconnectButton && <div className="mt-3">{reconnectButton}</div>}
        </Notice>
      )}

      {receive && state !== 'disconnected' && receive.code !== registration?.code && (
        <Notice tone="warning" title={t('noReceive')}>
          <p>{problemText(receive)}</p>
          {onReconnect && onFixWebhook && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {NEEDS_DETAILS.includes(receive.code) && reconnectButton}
              {CAN_CHANGE.includes(receive.code) && (
                <Button size="sm" variant={NEEDS_DETAILS.includes(receive.code) ? 'secondary' : 'primary'} icon={WrenchScrewdriverIcon} loading={fixingWebhook} onClick={() => onFixWebhook(inst)}>
                  {NEEDS_DETAILS.includes(receive.code) ? t('checkAgain') : t('fixWebhook')}
                </Button>
              )}
            </div>
          )}
        </Notice>
      )}
    </div>
  )
}

/** The two-step PIN WABEK registered a number with, loaded when its owner asks for it. */
export function RegisterPinDialog({ inst, onClose }: { inst: Instance | null; onClose: () => void }) {
  const { t } = useT(messages)
  const { data, isLoading, error } = useQuery(['register-pin', inst?.id], () => axios.get(`/api/whatsapp/instances/${inst!.id}/register`).then(r => r.data), { enabled: !!inst, retry: false, cacheTime: 0 })
  return (
    <Modal open={!!inst} onClose={onClose} size="sm" icon={KeyIcon} title={t('pinTitle')} description={inst && t('pinDesc', { name: numberName(inst) || t('waNumber') })}>
      {isLoading ? <div className="flex justify-center py-4"><Spinner className="h-6 w-6" /></div>
        : data?.pin ? <CopyField value={data.pin} secret />
          : <p role="alert" className="text-sm text-danger">{error ? apiError(error, t('pinError')) : t('pinError')}</p>}
    </Modal>
  )
}
