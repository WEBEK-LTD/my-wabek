import React, { useEffect, useState } from 'react'
import axios from 'axios'
import { CheckCircleIcon, EnvelopeIcon } from '@heroicons/react/24/outline'
import { Button, Card, CardHeader, Field, Input } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/wix-email'

type Key = keyof typeof messages.en
const api = '/api/settings/contact-email'

/**
 * Where e-mails go for an account made by the Wix app, whose sign-in address receives
 * nothing. Shows nothing for other accounts. `headers`: the signed Wix instance, in the Wix app.
 */
export default function ContactEmail({ headers, className }: { headers?: Record<string, string>; className?: string }) {
  const { t } = useT(messages)
  const [needed, setNeeded] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'shown' | 'email' | 'code'>('email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let gone = false
    axios.get(api, { headers }).then(({ data }) => {
      if (gone) return
      setNeeded(!!data.needed)
      setSaved(data.email)
      setStep(data.email ? 'shown' : 'email')
    }).catch(() => { /* an extra: the page works without it */ })
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const post = async (body: Record<string, string>, done: () => void) => {
    setBusy(true)
    setError('')
    try {
      await axios.post(api, body, { headers })
      done()
    } catch (e) {
      const key = `err_${(e as { response?: { data?: { code?: string } } })?.response?.data?.code || ''}`
      setError(t((key in messages.en ? key : 'err_other') as Key))
    }
    setBusy(false)
  }
  const send = () => post({ email }, () => { setCode(''); setStep('code') })
  const confirm = () => post({ email, code }, () => { setSaved(email.trim().toLowerCase()); setStep('shown') })

  if (!needed) return null
  return (
    <Card className={className}>
      <CardHeader icon={EnvelopeIcon} title={t('title')} subtitle={t('desc')} />
      {step === 'shown' ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
          <CheckCircleIcon className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
          <bdi className="min-w-0 flex-1 truncate font-medium text-ink">{saved}</bdi>
          <Button size="sm" variant="secondary" onClick={() => { setEmail(saved || ''); setStep('email') }}>{t('change')}</Button>
        </div>
      ) : step === 'email' ? (
        <form className="mt-4 space-y-3" onSubmit={e => { e.preventDefault(); send() }}>
          <Field label={t('email')} error={error || undefined} required>
            <Input type="email" dir="ltr" autoComplete="email" value={email} onChange={e => { setEmail(e.target.value); setError('') }} placeholder="name@example.com" />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy} disabled={!email.trim()}>{t('send')}</Button>
            {saved && <Button variant="ghost" onClick={() => { setError(''); setStep('shown') }}>{t('cancel')}</Button>}
          </div>
        </form>
      ) : (
        <form className="mt-4 space-y-3" onSubmit={e => { e.preventDefault(); confirm() }}>
          <Field label={t('code')} hint={t('codeHint', { email: `\u2068${email.trim()}\u2069` })} error={error || undefined} required>
            <Input dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={e => { setCode(e.target.value); setError('') }} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={busy} disabled={!code.trim()}>{t('confirm')}</Button>
            <Button variant="ghost" disabled={busy} onClick={send}>{t('again')}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => { setError(''); setStep('email') }}>{t('other')}</Button>
          </div>
        </form>
      )}
    </Card>
  )
}
