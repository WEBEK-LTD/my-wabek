// Sign-in page extras (#101): "Sign in with SSO" and the IP allow-list
// recovery link for account owners. Self-contained; the password form is unchanged.
import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { BuildingOffice2Icon, EnvelopeIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/auth/governance'

export function LoginSso({ redirect, ipBlocked }: { redirect: string; ipBlocked?: boolean }) {
  const { t } = useT(messages)
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [recovery, setRecovery] = useState(false)
  const [sent, setSent] = useState(false)
  const done = router.query.notice === 'ip_recovery_done'
  const showRecovery = ipBlocked || router.query.error === 'ip_not_allowed'
  useEffect(() => { if (!open) { setErr(null); setBusy(false) } }, [open])

  const start = async () => {
    setBusy(true); setErr(null)
    try {
      const { data } = await axios.post('/api/auth/sso/start', { email, redirect })
      window.location.href = data.url
    } catch (e) {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      setErr(code === 'sso_not_configured' ? t('sso_not_set') : t('sso_down'))
      setBusy(false)
    }
  }
  const sendRecovery = async () => {
    setBusy(true)
    try { await axios.post('/api/governance/security/ip-recovery', { email }) } catch { /* same answer either way */ }
    setSent(true); setBusy(false)
  }
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  return (
    <div className="mt-4 flex flex-col items-center gap-2">
      {done && <p role="status" className="w-full rounded-xl bg-success-bg px-4 py-3 text-sm text-success">{t('recovery_done')}</p>}
      <Button variant="secondary" size="lg" fullWidth icon={BuildingOffice2Icon} onClick={() => setOpen(true)}>{t('sso_button')}</Button>
      {showRecovery && !done && (
        <button type="button" className="text-sm font-medium text-link hover:text-link-hover" onClick={() => { setRecovery(true); setSent(false) }}>{t('locked')}</button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t('sso_title')} description={t('sso_desc')} icon={BuildingOffice2Icon} size="sm"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button loading={busy} disabled={!validEmail} onClick={start}>{t('continue')}</Button></>}>
        <form onSubmit={e => { e.preventDefault(); if (validEmail) void start() }}>
          <Field label={t('email')} error={err || undefined}>
            <Input type="email" dir="ltr" autoComplete="email" icon={EnvelopeIcon} value={email} onChange={e => { setEmail(e.target.value); setErr(null) }} autoFocus />
          </Field>
        </form>
      </Modal>
      <Modal open={recovery} onClose={() => setRecovery(false)} title={t('recovery_title')} description={sent ? undefined : t('recovery_desc')} size="sm"
        footer={sent ? <Button onClick={() => setRecovery(false)}>{t('cancel')}</Button> : <><Button variant="secondary" onClick={() => setRecovery(false)}>{t('cancel')}</Button><Button loading={busy} disabled={!validEmail} onClick={sendRecovery}>{t('recovery_send')}</Button></>}>
        {sent ? <p className="text-sm text-body">{t('recovery_sent')}</p> : (
          <Field label={t('email')}><Input type="email" dir="ltr" icon={EnvelopeIcon} value={email} onChange={e => setEmail(e.target.value)} autoFocus /></Field>
        )}
      </Modal>
    </div>
  )
}
