// One contract: signer, status, text, audit trail and actions.
import { useState } from 'react'
import Link from 'next/link'
import axios from 'axios'
import { useQuery } from 'react-query'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ArrowPathIcon, CheckBadgeIcon, DocumentTextIcon, EyeIcon, FingerPrintIcon, KeyIcon, NoSymbolIcon,
  PaperAirplaneIcon, PencilSquareIcon, ShieldCheckIcon, TrashIcon, UserIcon, XCircleIcon, ClockIcon,
} from '@heroicons/react/24/outline'
import { Button, ConfirmDialog, Modal, Skeleton, cn } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/contracts'
import common from '@/locales/dashboard/common-a'
import { ContractStatusBadge, displayPhone, type ContractSummary, type SendResult } from './shared'

interface ContractEvent { id: string; type: string; ip: string | null; user_agent: string | null; data: Record<string, unknown> | null; created_at: string }

const EVENT_ICON: Record<string, React.ElementType> = {
  created: PencilSquareIcon, sent: PaperAirplaneIcon, viewed: EyeIcon, otp_sent: KeyIcon, otp_failed: XCircleIcon, otp_verified: ShieldCheckIcon,
  signed: CheckBadgeIcon, declined: XCircleIcon, voided: NoSymbolIcon, expired: ClockIcon, downloaded: ArrowDownTrayIcon,
}
const EVENT_TONE: Record<string, string> = {
  signed: 'bg-success-bg text-success', otp_verified: 'bg-success-bg text-success', declined: 'bg-danger-bg text-danger', otp_failed: 'bg-danger-bg text-danger',
  voided: 'bg-surface-3 text-muted', expired: 'bg-warning-bg text-warning',
}

/** Short device label from a user agent. */
function device(ua: string | null): string | null {
  if (!ua) return null
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null
  const br = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : null
  return [br, os].filter(Boolean).join(' · ') || ua.slice(0, 40)
}

export default function ContractDetailModal({ id, canEdit, onClose, onChanged, onSent }: {
  id: string | null; canEdit: boolean; onClose: () => void; onChanged: () => void; onSent: (r: SendResult) => void
}) {
  const { t, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'void' | 'delete' | null>(null)
  const { data, isLoading, error, refetch } = useQuery(['contract', id], () => axios.get(`/api/crm/contracts/${id}`).then(r => r.data), { enabled: !!id, retry: false })
  const c: (ContractSummary & { body: string }) | undefined = data?.contract
  const events: ContractEvent[] = data?.events || []

  const act = async (action: 'send' | 'resend' | 'void' | 'delete' | 'download') => {
    if (!c) return
    setBusy(action)
    try {
      if (action === 'download') {
        const r = await axios.get(`/api/crm/contracts/${c.id}/download`)
        window.open(r.data.url, '_blank', 'noopener')
        refetch()
      } else if (action === 'delete') {
        await axios.delete(`/api/crm/contracts/${c.id}`)
        toast.success(t('deleted')); onChanged(); onClose()
      } else if (action === 'void') {
        await axios.patch(`/api/crm/contracts/${c.id}`, { action: 'void' })
        toast.success(t('voided')); onChanged(); refetch()
      } else {
        const r = await axios.patch(`/api/crm/contracts/${c.id}`, { action })
        if (action === 'resend' && r.data.delivered) toast.success(t('resent'))
        onChanged(); refetch(); onSent(r.data)
      }
    } catch (e) {
      toast.error(apiError(e, t('action_failed')))
    } finally { setBusy(null); setConfirm(null) }
  }

  const evLabel = (e: ContractEvent) => e.type === 'sent' && e.data && e.data.delivered === false ? t('ev_sent_failed') : t(`ev_${e.type}` as 'ev_sent')
  const dir = c?.language === 'ar' ? 'rtl' : 'ltr'
  const canSend = c && ['draft', 'sent', 'viewed', 'expired'].includes(c.status)

  return (
    <>
      <Modal open={!!id} onClose={onClose} size="xl" icon={DocumentTextIcon} title={c?.title || t('page_title')}
        footer={c && canEdit ? <div className="flex w-full flex-wrap items-center gap-2">
          {c.status === 'draft' && <Button variant="danger-soft" icon={TrashIcon} onClick={() => setConfirm('delete')}>{t('d_delete')}</Button>}
          {!['signed', 'void', 'draft'].includes(c.status) && <Button variant="ghost" icon={NoSymbolIcon} onClick={() => setConfirm('void')}>{t('d_void')}</Button>}
          <span className="flex-1" />
          {c.status === 'signed' && <Button icon={ArrowDownTrayIcon} loading={busy === 'download'} onClick={() => act('download')}>{t('d_download')}</Button>}
          {canSend && <Button icon={c.status === 'draft' ? PaperAirplaneIcon : ArrowPathIcon} variant={c.status === 'draft' ? 'primary' : 'secondary'} loading={busy === 'send' || busy === 'resend'}
            onClick={() => act(c.status === 'draft' ? 'send' : 'resend')}>{c.status === 'draft' ? t('d_send') : t('d_resend')}</Button>}
        </div> : c?.status === 'signed' ? <Button icon={ArrowDownTrayIcon} loading={busy === 'download'} onClick={() => act('download')}>{t('d_download')}</Button> : undefined}>
        {error ? <CrmErrorState error={error} onRetry={() => refetch()} size="sm" />
          : isLoading || !c ? <Skeleton lines={8} />
          : (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
              <div className="flex min-w-0 flex-col gap-4">
                <div className="grid grid-cols-2 gap-3 rounded-card border border-line bg-surface-2 p-4 text-sm">
                  <div className="col-span-2 flex flex-wrap items-center justify-between gap-2">
                    <ContractStatusBadge status={c.status} size="md" />
                    {data?.contact && (
                      <Link href={`/dashboard/contacts/${data.contact.id}`} className="inline-flex items-center gap-1 text-xs text-link hover:text-link-hover">
                        <UserIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('d_view_contact')}
                      </Link>
                    )}
                  </div>
                  <Info label={t('d_signer')} value={c.signer_name || '—'} />
                  <Info label={t('d_phone')} value={<span dir="ltr">{displayPhone(c.signer_phone)}</span>} />
                  {c.status === 'signed'
                    ? <><Info label={t('d_signed_at')} value={fmtDateTime(c.signed_at)} /><Info label={t('d_method')} value={c.signature_method === 'type' ? t('d_method_type') : t('d_method_draw')} /></>
                    : c.expires_at ? <Info label={t('d_expires')} value={fmtDateTime(c.expires_at)} /> : null}
                  {c.status === 'draft' && <Info label={t('nc_expires')} value={t('nc_days', { n: String(c.send_days || 14) })} />}
                  {c.status === 'draft' && c.send_message && <div className="col-span-2 min-w-0"><p className="text-[11px] text-muted">{t('d_message')}</p><p className="whitespace-pre-wrap break-words text-sm text-ink" dir="auto">{c.send_message}</p></div>}
                  {c.declined_reason && <div className="col-span-2"><Info label={t('d_declined_reason')} value={c.declined_reason} /></div>}
                </div>
                <div>
                  <p className="mb-2 text-sm font-medium text-ink">{t('d_text')}</p>
                  <div dir={dir} className="max-h-[360px] overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-line bg-surface p-4 text-[13.5px] leading-7 text-body">{c.body}</div>
                </div>
                <div className="flex flex-col gap-2 text-xs">
                  {c.body_hash && <Hash label={t('d_hash')} value={c.body_hash} />}
                  {c.signed_pdf_hash && <Hash label={t('d_pdf_hash')} value={c.signed_pdf_hash} />}
                </div>
              </div>
              <div className="min-w-0">
                <p className="mb-3 text-sm font-medium text-ink">{t('d_timeline')}</p>
                <ol className="relative flex flex-col gap-4 before:absolute before:inset-y-2 before:start-[15px] before:w-px before:bg-line">
                  {events.map(e => {
                    const Icon = EVENT_ICON[e.type] || ClockIcon
                    return (
                      <li key={e.id} className="relative flex gap-3">
                        <span className={cn('relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ring-4 ring-surface', EVENT_TONE[e.type] || 'bg-chip text-chip-ink')}>
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 pt-0.5">
                          <p className="text-sm font-medium text-ink">{evLabel(e)}</p>
                          <p className="text-xs text-muted tabular">{fmtDateTime(e.created_at)}</p>
                          {(e.ip || e.user_agent) && <p className="mt-0.5 text-[11px] text-muted" dir="ltr">{[e.ip, device(e.user_agent)].filter(Boolean).join(' · ')}</p>}
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </div>
            </div>
          )}
      </Modal>
      <ConfirmDialog destructive open={!!confirm} onClose={() => setConfirm(null)} loading={busy === 'void' || busy === 'delete'}
        onConfirm={() => { if (confirm) void act(confirm) }} title={confirm === 'delete' ? t('d_delete') : t('void_title')}
        description={confirm === 'delete' ? undefined : t('void_desc')} confirmLabel={confirm === 'delete' ? tc('delete') : t('d_void')} cancelLabel={tc('cancel')} />
    </>
  )
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-muted">{label}</p>
      <p className="truncate text-sm font-medium text-ink">{value}</p>
    </div>
  )
}

function Hash({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start gap-2 rounded-[10px] bg-surface-2 px-3 py-2">
      <FingerPrintIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-muted">{label}</p>
        <p className="break-all font-mono text-[11px] text-body" dir="ltr">{value}</p>
      </div>
    </div>
  )
}
