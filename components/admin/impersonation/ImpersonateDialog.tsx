import React, { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { useQuery } from 'react-query'
import { ArrowRightOnRectangleIcon, BellAlertIcon, BellSlashIcon, InformationCircleIcon } from '@heroicons/react/24/outline'
import { Button, Field, Modal, Textarea, cn } from '@/components/ui'
import { useAdminT } from '@/components/admin/i18n'
import messages from '@/locales/admin/impersonation'

export interface ImpersonateTarget {
  id: string
  email: string
  name?: string | null
  role?: string | null
  is_active?: boolean | null
  sub_account_of?: string | null
}

/** Why "Log in as user" is unavailable for a row (null = available). The server enforces the same. */
export function impersonateBlockReason(u: ImpersonateTarget, meId: string | undefined): 'disabledAdmin' | 'disabledSelf' | 'disabledSuspended' | null {
  if (u.id === meId) return 'disabledSelf'
  if (u.role === 'admin') return 'disabledAdmin'
  if (u.is_active === false) return 'disabledSuspended'
  return null
}

const ERR_CODES = ['target_admin', 'self', 'target_suspended', 'target_deleted', 'already_impersonating', 'rate_limited', 'not_migrated', 'not_found', 'owner_not_found', 'invalid_reason', 'bad_origin'] as const

/**
 * Confirm dialog of admin "Log in as user": a required reason (free text or a
 * quick pick), then POST /api/admin/impersonate and a full page load of the
 * dashboard (so no in-memory token of the admin session survives).
 */
export function ImpersonateDialog({ target, ticket, onClose }: {
  target: ImpersonateTarget | null
  /** Opened from a support ticket: prefills "Support ticket #…". */
  ticket?: { id: string; number?: string | number | null } | null
  onClose: () => void
}) {
  const { t } = useAdminT(messages)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const open = !!target

  const ticketLabel = ticket ? t('pickTicket', { n: String(ticket.number ?? ticket.id.slice(0, 8)) }) : null
  useEffect(() => {
    if (open) { setReason(ticketLabel || ''); setError(null); setBusy(false) }
  }, [open, ticketLabel])

  const { data: settingsData } = useQuery<{ settings: Record<string, unknown> }>('admin-settings-imp',
    () => axios.get('/api/admin/settings').then(r => r.data), { enabled: open, staleTime: 60_000, retry: false })
  const notifyRaw = settingsData?.settings?.impersonation_notify_user
  const notify = !(notifyRaw === false || notifyRaw === 'false')

  const picks = [t('pickIntegration'), t('pickError'), ticketLabel || t('pickTicketEmpty')]

  const submit = async () => {
    const r = reason.trim()
    if (r.length < 3) { setError(t('reasonRequired')); inputRef.current?.focus(); return }
    if (!target) return
    setBusy(true); setError(null)
    try {
      const { data } = await axios.post('/api/admin/impersonate', { userId: target.id, reason: r, ...(ticket ? { ticket_id: ticket.id } : {}) })
      // Full navigation: the dashboard loads with the support session cookie only.
      window.location.assign(typeof data?.redirect === 'string' && data.redirect.startsWith('/') ? data.redirect : '/dashboard')
    } catch (e: unknown) {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      setError((ERR_CODES as readonly string[]).includes(String(code)) ? t(`err_${code}` as 'err_generic') : t('err_generic'))
      setBusy(false)
    }
  }

  const name = target?.name || target?.email || ''
  return (
    <Modal open={open} onClose={() => { if (!busy) onClose() }} icon={ArrowRightOnRectangleIcon} size="md"
      title={t('dialogTitle', { name })}
      description={t('dialogDesc')}
      initialFocus={inputRef as React.MutableRefObject<HTMLElement | null>}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
        <Button icon={ArrowRightOnRectangleIcon} loading={busy} onClick={submit} data-testid="imp-confirm">{busy ? t('starting') : t('confirm')}</Button>
      </>}
    >
      <div className="space-y-4">
        {target && (
          <div className="rounded-xl border border-line-soft bg-surface-2 px-3 py-2 text-sm">
            <p className="font-medium text-ink">{target.name || '—'}</p>
            <p dir="ltr" className="truncate text-start text-xs text-muted">{target.email}</p>
          </div>
        )}
        {target?.sub_account_of && (
          <p className="flex items-start gap-2 text-xs text-muted"><InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('memberNote')}</p>
        )}
        <Field label={t('reasonLabel')} hint={t('reasonHint')} error={error || undefined} required>
          <Textarea ref={inputRef} rows={3} maxLength={300} showCount value={reason}
            onChange={e => { setReason(e.target.value); if (error) setError(null) }}
            placeholder={t('reasonPlaceholder')} data-testid="imp-reason" />
        </Field>
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">{t('quickPicks')}</p>
          <div className="flex flex-wrap gap-2">
            {picks.map(p => (
              <button key={p} type="button" onClick={() => { setReason(p.endsWith('…') ? p.slice(0, -1) : p); setError(null); inputRef.current?.focus() }}
                className={cn('rounded-full border px-3 py-1 text-xs transition-colors',
                  reason === p ? 'border-brand-teal bg-chip text-chip-ink' : 'border-line text-body hover:border-line-strong hover:text-ink')}>
                {p}
              </button>
            ))}
          </div>
        </div>
        <p className="flex items-start gap-2 text-xs text-muted">
          {notify ? <BellAlertIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> : <BellSlashIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
          {notify ? t('notifyOn') : t('notifyOff')}
        </p>
      </div>
    </Modal>
  )
}
