// Contact page → Warranties tab: the customer's warranties and maintenance plans (#80).
import { useQuery } from 'react-query'
import axios from 'axios'
import { PlusIcon, ShieldCheckIcon, WrenchScrewdriverIcon } from '@heroicons/react/24/outline'
import { Button, EmptyState, Skeleton } from '@/components/ui'
import { CrmErrorState } from '../StateViews'
import type { ContactPanelProps } from '../ContactCrmSection'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/warranties'
import { todayIn } from '@/lib/crm-support/warranty-dates'
import { MaintenanceRow, WarrantyRow, useMaintenanceEditor, useWarrantyEditor } from './lists'
import type { MaintenancePlan, Warranty } from './shared'

export default function ContactWarrantiesPanel({ contactId, contactName, contactPhone, canEdit }: ContactPanelProps) {
  const { t } = useT(messages)
  const wKey = ['crm-warranties', contactId]
  const mKey = ['crm-maintenance', contactId]
  const ws = useQuery<{ warranties: Warranty[]; today: string }>(wKey, () => axios.get('/api/crm/warranties', { params: { contact_id: contactId } }).then(r => r.data), { retry: false })
  const ms = useQuery<{ plans: MaintenancePlan[]; today: string }>(mKey, () => axios.get('/api/crm/warranties/maintenance', { params: { contact_id: contactId } }).then(r => r.data), { retry: false, enabled: ws.isSuccess })
  const today = ws.data?.today || todayIn()
  const fixedContact = { id: contactId, name: contactName || null, phone: contactPhone || '' }
  const invalidate = ['crm-warranties', 'crm-maintenance']
  const wEd = useWarrantyEditor({ today, fixedContact, invalidate })
  const mEd = useMaintenanceEditor({ today, fixedContact, warranties: ws.data?.warranties, invalidate })

  if (ws.isError) return <div className="border-t border-line-soft"><CrmErrorState error={ws.error} onRetry={() => ws.refetch()} size="sm" /></div>
  const loading = ws.isLoading || ms.isLoading
  const warranties = ws.data?.warranties || []
  const plans = ms.data?.plans || []

  return (
    <div className="flex flex-col pb-2 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-2 sm:px-6">
        <Button size="xs" variant="ghost" href="/dashboard/warranties">{t('manage_all')}</Button>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={WrenchScrewdriverIcon} onClick={mEd.openNew}>{t('add_plan')}</Button>
            <Button size="sm" icon={PlusIcon} onClick={wEd.openNew}>{t('add_warranty')}</Button>
          </div>
        )}
      </div>
      {loading ? (
        <div className="flex flex-col gap-3 px-5 py-3 sm:px-6"><Skeleton lines={2} /><Skeleton lines={2} /></div>
      ) : !warranties.length && !plans.length ? (
        <EmptyState size="sm" icon={ShieldCheckIcon} title={t('contact_empty')} />
      ) : (
        <>
          {warranties.length > 0 && (
            <section aria-label={t('contact_w_title')}>
              <h3 className="px-5 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted sm:px-6">{t('contact_w_title')}</h3>
              <ul className="divide-y divide-line-soft border-y border-line-soft">
                {warranties.map(w => <WarrantyRow key={w.id} w={w} today={today} canEdit={canEdit} showContact={false} onEdit={() => wEd.openEdit(w)} onDelete={() => wEd.openDelete(w)} onRemind={() => wEd.remind(w)} />)}
              </ul>
            </section>
          )}
          {plans.length > 0 && (
            <section aria-label={t('contact_m_title')}>
              <h3 className="px-5 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-muted sm:px-6">{t('contact_m_title')}</h3>
              <ul className="divide-y divide-line-soft border-y border-line-soft">
                {plans.map(p => <MaintenanceRow key={p.id} p={p} canEdit={canEdit} showContact={false} onEdit={() => mEd.openEdit(p)} onDelete={() => mEd.openDelete(p)} onRemind={() => mEd.remind(p)} onDone={() => mEd.markDone(p)} doneLoading={mEd.doneId === p.id} />)}
              </ul>
            </section>
          )}
        </>
      )}
      {wEd.ui}
      {mEd.ui}
    </div>
  )
}
