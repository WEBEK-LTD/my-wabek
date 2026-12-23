import React from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { CheckIcon, ExclamationTriangleIcon, NoSymbolIcon } from '@heroicons/react/24/outline'
import { Button, Modal, Skeleton, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/instances'
import type { NumberImpact } from '@/lib/number-removal'
import { isNeverLinked, numberName, type Instance } from './instance'

function List({ title, items, stops }: { title: string; items: React.ReactNode[]; stops?: boolean }) {
  const Icon = stops ? NoSymbolIcon : CheckIcon
  return (
    <section>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <ul className="mt-2 space-y-1.5">
        {items.map((item, i) => (
          <li key={i} className="flex items-start gap-2 text-sm leading-relaxed text-body">
            <Icon className={cn('mt-1 h-4 w-4 shrink-0', stops ? 'text-danger' : 'text-success')} aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Deleting a number stops what runs on it and keeps what was done with it: both are said before it is confirmed. */
export function DeleteNumberDialog({ inst, onClose, onConfirm, loading }: {
  inst: Instance | null
  onClose: () => void
  onConfirm: (inst: Instance) => void
  loading?: boolean
}) {
  const { t, fmtNumber } = useT(messages)
  const linked = !!inst && !isNeverLinked(inst)
  const { data, isLoading } = useQuery(['number-impact', inst?.id],
    () => axios.get(`/api/whatsapp/instances/${inst!.id}?impact=1`).then(r => r.data.impact as NumberImpact),
    { enabled: linked, retry: 1, cacheTime: 0 })
  const counted = (key: keyof typeof messages.en, n: number | undefined) => (n ? [t(key, { n: fmtNumber(n) })] : [])
  const name = inst && numberName(inst)

  return (
    <Modal
      open={!!inst}
      onClose={onClose}
      size="md"
      sheetOnMobile={false}
      icon={ExclamationTriangleIcon}
      title={t('deleteTitle')}
      description={name ? <bdi>{name}</bdi> : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={loading}>{t('cancel')}</Button>
          <Button variant="danger" onClick={() => inst && onConfirm(inst)} loading={loading} disabled={linked && isLoading}>{t('deleteConfirm')}</Button>
        </>
      }
    >
      {!linked ? (
        <p className="text-sm leading-relaxed text-body">{t('deleteNeverLinked')}</p>
      ) : isLoading ? (
        <div className="space-y-2" aria-busy="true"><Skeleton className="h-5 w-40" /><Skeleton className="h-20 w-full" /></div>
      ) : (
        <div className="space-y-5">
          <List stops title={t('delStops')} items={[
            t('delStops_send'),
            ...counted('delStops_running', data?.campaigns_running),
            ...counted('delStops_scheduled', data?.campaigns_scheduled),
            ...counted('delStops_automations', data?.automations),
            ...counted('delStops_chatbots', data?.chatbots),
            ...(data?.ai_replies ? [t('delStops_ai')] : []),
          ]} />
          <List title={t('delKeeps')} items={[
            t('delKeeps_history', { n: data ? fmtNumber(data.conversations) : '…' }),
            t('delKeeps_work'),
            t('delKeeps_back'),
          ]} />
        </div>
      )}
    </Modal>
  )
}
