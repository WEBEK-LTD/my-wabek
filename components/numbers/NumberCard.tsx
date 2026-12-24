import React from 'react'
import {
  CloudIcon, DevicePhoneMobileIcon, EllipsisHorizontalIcon, QrCodeIcon, TrashIcon,
  ClipboardDocumentIcon, StarIcon, WrenchScrewdriverIcon, KeyIcon, SignalSlashIcon,
} from '@heroicons/react/24/outline'
import toast from 'react-hot-toast'
import { Badge, Button, Card, Dropdown, StatusPill, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { CopyField } from '@/components/settings/Shared'
import { copyText } from '@/components/settings/format'
import { numberState } from '@/lib/number-state'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/instances'
import healthTexts from '@/locales/dashboard/number-health/common'
import { CloudIssues } from './CloudIssues'
import { isNeverLinked, isWebInstance, numberName, receiveProblem, type Instance } from './instance'

/** Number state (lib/number-state.ts) → dictionary key (locales/dashboard/instances.ts) + tone. */
export const STATUS_META: Record<string, { label: keyof typeof messages.en; tone: Tone; pulse?: boolean }> = {
  connected:    { label: 'status_connected', tone: 'success' },
  disconnected: { label: 'status_disconnected', tone: 'danger' },
  pending:      { label: 'status_pending', tone: 'warning' },
  qr_pending:   { label: 'status_qr_pending', tone: 'warning', pulse: true },
  initializing: { label: 'status_initializing', tone: 'brand', pulse: true },
  banned:       { label: 'status_banned', tone: 'danger' },
  reconnecting: { label: 'status_reconnecting', tone: 'warning', pulse: true },
  unregistered: { label: 'status_unregistered', tone: 'warning' },
  activating:   { label: 'status_activating', tone: 'warning', pulse: true },
}

export function NumberCard({ inst, onDelete, onReconnect, reconnecting, onSetDefault, onFixWebhook, fixingWebhook, onShowPin }: {
  inst: Instance
  /** Omitted for view-only team members. */
  onDelete?: (inst: Instance) => void
  /** QR numbers: link the phone again. Cloud API: new token or IDs. */
  onReconnect?: (inst: Instance) => void
  reconnecting?: boolean
  /** Make this the account's default sending number. */
  onSetDefault?: (inst: Instance) => void
  /** Cloud API: (re)subscribe the app to the WABA's webhooks. */
  onFixWebhook?: (inst: Instance) => void
  fixingWebhook?: boolean
  /** Cloud API, account owner only: the two-step PIN of the number. */
  onShowPin?: (inst: Instance) => void
}) {
  const { t, fmtDate } = useT(messages)
  const { t: th } = useT(healthTexts)
  const web = isWebInstance(inst)
  const state = numberState(inst)
  const known = STATUS_META[state]
  const meta = known ? { ...known, label: t(known.label) } : { label: state, tone: 'neutral' as Tone, pulse: false }
  const phone = isNeverLinked(inst) ? '' : inst.phone_number
  const title = numberName(inst) || (web ? t('waWeb') : t('waNumber'))
  const TypeIcon = web ? DevicePhoneMobileIcon : CloudIcon
  const canReconnect = !web || ['disconnected', 'reconnecting', 'qr_pending', 'initializing', 'pending'].includes(state)
  const connected = state === 'connected'
  const metaKey = `st_${inst.meta_status}` as keyof typeof healthTexts.en

  const copyId = async () => {
    if (await copyText(inst.id)) toast.success(t('idCopied'))
  }

  return (
    <Card padding="none" interactive id={`number-${inst.id}`} className="group flex flex-col overflow-hidden">
      {/* Top accent: gradient when connected */}
      <div aria-hidden="true" className={cn('h-1 w-full', connected ? 'bg-brand-gradient-x' : meta.tone === 'danger' ? 'bg-danger/60' : 'bg-line')} />
      <div className="flex items-start gap-3.5 p-5">
        <span className={cn(
          'relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl',
          connected ? 'bg-brand-gradient text-[#04282C] shadow-[0_8px_22px_rgba(18,181,190,0.25)]' : 'bg-surface-3 text-muted',
        )}>
          <TypeIcon className="h-6 w-6" aria-hidden="true" />
          {connected && <span className="absolute -bottom-0.5 -end-0.5 h-3.5 w-3.5 rounded-full border-2 border-surface bg-success" aria-hidden="true" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-[15px] font-semibold text-ink" dir="auto">{title}</h3>
            {inst.is_default && <Badge tone="violet" size="sm" icon={StarIcon}>{t('defaultNumber')}</Badge>}
          </div>
          <p className="mt-0.5 truncate text-sm text-muted">{phone ? <span dir="ltr">{phone}</span> : t('notLinkedYet')}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <StatusPill tone={meta.tone} pulse={meta.pulse} size="sm">{meta.label}</StatusPill>
            <Badge tone={web ? 'warning' : 'brand'} size="sm">{web ? 'WhatsApp Web' : 'Cloud API'}</Badge>
            {receiveProblem(inst) && <Badge tone="danger" size="sm" icon={SignalSlashIcon}>{t('noReceive')}</Badge>}
          </div>
        </div>
        <Dropdown
          label={t('numberOptions')}
          triggerClassName="h-9 w-9 justify-center rounded-btn text-muted hover:bg-surface-3 hover:text-ink"
          trigger={<EllipsisHorizontalIcon className="h-5 w-5" />}
          items={[
            { label: t('copyId'), icon: ClipboardDocumentIcon, onClick: copyId },
            ...(!inst.is_default && onSetDefault ? [{ label: t('setDefault'), icon: StarIcon, onClick: () => onSetDefault(inst) }] : []),
            ...(!web && inst.waba_id && onFixWebhook ? [{ label: t('fixWebhook'), icon: WrenchScrewdriverIcon, onClick: () => onFixWebhook(inst) }] : []),
            ...(!web && inst.has_register_pin && onShowPin ? [{ label: t('showPin'), icon: KeyIcon, onClick: () => onShowPin(inst) }] : []),
            ...(canReconnect && onReconnect ? [{ label: state === 'qr_pending' ? t('showQr') : t('reconnect'), icon: web ? QrCodeIcon : KeyIcon, onClick: () => onReconnect(inst) }] : []),
            ...(onDelete ? [{ label: t('deleteNumber'), icon: TrashIcon, danger: true, divider: true, onClick: () => onDelete(inst) }] : []),
          ]}
        />
      </div>

      {!web && <CloudIssues inst={inst} onReconnect={onReconnect} onFixWebhook={onFixWebhook} fixingWebhook={fixingWebhook} />}

      <div className="mt-auto space-y-2 border-t border-line-soft bg-surface-2/50 px-5 py-4">
        <CopyField label={t('numberId')} value={inst.id} />
        {!web && (
          <>
            <CopyField label={t('phoneNumberIdLabel')} value={inst.phone_number_id || ''} copyable={!!inst.phone_number_id} />
            {inst.webhook_url && <CopyField label={t('webhookShort')} value={inst.webhook_url} />}
            {inst.meta_status && (
              <p className="flex items-center justify-between gap-3 px-3 text-xs text-muted">
                {t('metaStatus')}
                <span className="font-medium text-ink">{metaKey in healthTexts.en ? th(metaKey) : inst.meta_status.toLowerCase().replace(/_/g, ' ')}</span>
              </p>
            )}
          </>
        )}
        <div className="flex items-center justify-between gap-3 pt-1">
          <span className="text-xs text-muted">{inst.created_at ? t('addedOn', { date: fmtDate(inst.created_at) }) : ''}</span>
          {web && canReconnect && onReconnect && (
            <Button size="sm" variant={state === 'qr_pending' ? 'primary' : 'secondary'} icon={QrCodeIcon} loading={reconnecting} onClick={() => onReconnect(inst)}>
              {state === 'qr_pending' ? t('showQr') : t('reconnect')}
            </Button>
          )}
        </div>
      </div>
    </Card>
  )
}
