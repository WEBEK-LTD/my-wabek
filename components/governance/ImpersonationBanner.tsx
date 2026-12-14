import React, { useEffect, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowUturnLeftIcon, ClockIcon, EyeIcon } from '@heroicons/react/24/outline'
import { Button, cn } from '@/components/ui'
import { useAuthStore } from '@/lib/store'
import { useT } from '@/lib/i18n-local'
import { leaveSupportSession } from '@/lib/impersonation/client'
import messages from '@/locales/dashboard/impersonation'

export interface ImpersonationInfo {
  id: string
  reason: string
  admin_email?: string | null
  started_at: string
  expires_at: string
  hard_expires_at: string
  can_extend: boolean
}

const EXTEND_WINDOW_MS = 15 * 60_000

/**
 * Sticky banner on every dashboard page while a WABEK admin is inside this
 * account ("Log in as user"): whose account, why, time left, extend (in the
 * last 15 minutes, up to the 4 h cap) and "Return to admin". At expiry the
 * admin is returned automatically.
 */
export function ImpersonationBanner({ info, account }: { info: ImpersonationInfo; account: string }) {
  const { t } = useT(messages)
  const [expiresAt, setExpiresAt] = useState(() => new Date(info.expires_at).getTime())
  const [canExtend, setCanExtend] = useState(info.can_extend)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState<'extend' | 'return' | null>(null)
  useEffect(() => { setExpiresAt(new Date(info.expires_at).getTime()); setCanExtend(info.can_extend) }, [info.expires_at, info.can_extend])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  const left = Math.max(0, expiresAt - now)
  useEffect(() => {
    if (left > 0 || busy === 'return') return
    setBusy('return')
    toast(t('expired'), { id: 'imp-expired' })
    leaveSupportSession()
  }, [left, busy, t])

  // A clear message for anything the support session may not do.
  useEffect(() => {
    const id = axios.interceptors.response.use(r => r, err => {
      if (err?.response?.data?.code === 'impersonation_blocked') toast.error(err.response.data.error || t('blocked'), { id: 'imp-blocked' })
      return Promise.reject(err)
    })
    return () => axios.interceptors.response.eject(id)
  }, [t])

  const extend = async () => {
    setBusy('extend')
    try {
      const { data } = await axios.post('/api/admin/impersonate/extend')
      setExpiresAt(new Date(data.expires_at).getTime())
      setCanExtend(!!data.can_extend)
      toast.success(t('extended'))
    } catch (e: unknown) {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      toast.error(code === 'cap_reached' ? t('cap_reached') : t('extend_failed'))
      if (code === 'cap_reached' || code === 'expired') setCanExtend(false)
    } finally {
      setBusy(b => (b === 'extend' ? null : b))
    }
  }

  const mins = Math.ceil(left / 60_000)
  const timeLeft = left >= 60_000 ? t('left_min', { n: mins }) : t('left_sec', { n: Math.ceil(left / 1000) })
  const urgent = left <= 5 * 60_000
  const showExtend = canExtend && left <= EXTEND_WINDOW_MS && left > 0

  return (
    <div role="region" aria-label={t('region')} data-testid="imp-banner"
      className="relative shrink-0 border-b border-warning/30 bg-warning-bg text-warning">
      <div className="flex flex-col gap-2 px-4 py-2 sm:flex-row sm:items-center sm:gap-3 sm:px-6 lg:px-9">
        <div className="flex min-w-0 flex-1 items-start gap-2 text-sm">
          <EyeIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 leading-snug">
            <span className="font-semibold">{t('viewing', { account: '⁨' + account + '⁩' })}</span>
            <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
            <span className="break-words" dir="auto">{t('reason', { reason: info.reason })}</span>
            <span className="mx-1.5 opacity-60" aria-hidden="true">·</span>
            <span className={cn('inline-flex items-center gap-1 whitespace-nowrap tabular', urgent && 'font-semibold')} aria-live={urgent ? 'polite' : 'off'}>
              <ClockIcon className="h-4 w-4" aria-hidden="true" />{timeLeft}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {showExtend && (
            <Button size="sm" variant="secondary" loading={busy === 'extend'} disabled={!!busy} onClick={extend} data-testid="imp-extend">{t('extend')}</Button>
          )}
          <Button size="sm" variant="dark" icon={ArrowUturnLeftIcon} className="rtl:[&_svg]:-scale-x-100" loading={busy === 'return'} disabled={busy === 'return'}
            onClick={() => { setBusy('return'); leaveSupportSession() }} data-testid="imp-return">
            {busy === 'return' ? t('returning') : t('return')}
          </Button>
        </div>
      </div>
    </div>
  )
}

/** The banner for the signed-in session, when it is a support session. */
export function ImpersonationBannerSlot() {
  const user = useAuthStore(s => s.user)
  const info = (user as { impersonation?: ImpersonationInfo | null } | null)?.impersonation
  if (!user || !info) return null
  return <ImpersonationBanner info={info} account={user.name ? `${user.name} (${user.email})` : user.email} />
}
