import React from 'react'
import { DevicePhoneMobileIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import { Button, Select } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { usePermissions } from '@/components/layout/usePermissions'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/inbox'
import type { InboxNumber, ReplySender } from './senders'
import { isolate } from './utils'

/**
 * Line above the composer about the WhatsApp number a reply goes out from: why the
 * conversation's own one cannot send and which others can, the one picked instead,
 * or the number of a thread that has not started yet. Otherwise nothing.
 */
export function SenderNotice({ conv, sender, numbers, onPick }: {
  conv: any
  sender: ReplySender
  numbers: InboxNumber[]
  /** The number to send from; null takes the choice back. */
  onPick: (id: string | null) => void
}) {
  const { t } = useT(messages)
  const { can } = usePermissions()

  if (sender.state === 'own') {
    if (conv.id || numbers.length < 2) return null
    return (
      <label className="mb-2 flex items-center gap-2 text-[13px] text-muted">
        <DevicePhoneMobileIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="shrink-0">{t('send_from_label')}</span>
        <Select size="sm" value={sender.id || ''} onChange={e => onPick(e.target.value)} className="max-w-[240px]"
          options={numbers.map(n => ({ value: n.id, label: isolate(n.name) }))} />
      </label>
    )
  }

  const line = (tone: 'info' | 'warning', title: string, body: string, actions: React.ReactNode) => {
    const Icon = tone === 'info' ? DevicePhoneMobileIcon : ExclamationTriangleIcon
    return (
      <div role="status" className={cn('mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border px-3.5 py-2.5 text-[13px]',
        tone === 'info' ? 'border-line bg-surface-2 text-body' : 'border-warning/25 bg-warning-bg text-warning')}>
        <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
        <p className="min-w-[180px] flex-1 leading-relaxed"><span className="font-semibold">{title}</span> · {body}</p>
        {actions}
      </div>
    )
  }

  if (sender.state === 'picked') {
    return line('info', t('sending_from', { name: isolate(sender.inbox!.name) }), t('sending_from_d'),
      <Button size="xs" variant="secondary" onClick={() => onPick(null)}>{t('sender_undo')}</Button>)
  }

  const own = conv.whatsapp_instances
  const link = (label: string) => can('numbers', 'view') && <Button size="xs" variant="secondary" href="/dashboard/instances">{label}</Button>
  const others = numbers.length === 1
    ? <Button size="xs" variant="secondary" onClick={() => onPick(numbers[0].id)} className="max-w-full"><span className="truncate">{t('send_from', { name: isolate(numbers[0].name) })}</span></Button>
    : numbers.length > 1 && (
      <Select size="sm" aria-label={t('send_from_other')} value="" onChange={e => onPick(e.target.value)} className="max-w-[240px]"
        options={[{ value: '', label: t('send_from_other'), disabled: true }, ...numbers.map(n => ({ value: n.id, label: isolate(n.name) }))]} />
    )
  if (sender.state === 'offline') {
    return line('warning', t('sender_offline', { name: isolate(own?.display_name || own?.phone_number || 'WhatsApp') }), t('sender_offline_d'), <>{link(t('reconnect'))}{others}</>)
  }
  return numbers.length
    ? line('warning', t('sender_removed'), t('sender_removed_d'), others)
    : line('warning', t('no_instance'), t('sender_connect_d'), link(t('connect_number')))
}
