// Contact page → Contracts tab: this customer's contracts + send a new one.
import { useState } from 'react'
import axios from 'axios'
import { useQuery, useQueryClient } from 'react-query'
import { DocumentTextIcon, PlusIcon } from '@heroicons/react/24/outline'
import { Button, EmptyState, Skeleton } from '@/components/ui'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/contracts'
import type { ContactPanelProps } from '../ContactCrmSection'
import ContractDetailModal from './ContractDetailModal'
import NewContractModal from './NewContractModal'
import SentLinkModal from './SentLinkModal'
import TemplateEditorModal from './TemplateEditorModal'
import { ContractStatusBadge, lastActivity, type ContractSummary, type ContractTemplate, type SendResult } from './shared'

export default function ContactContractsPanel({ contactId, contactName, contactPhone, canEdit }: ContactPanelProps) {
  const { t, fmtRelative, fmtNumber } = useT(messages)
  const qc = useQueryClient()
  const [openId, setOpenId] = useState<string | null>(null)
  const [composer, setComposer] = useState(false)
  const [newTemplate, setNewTemplate] = useState(false)
  const [sent, setSent] = useState<SendResult | null>(null)
  const list = useQuery(['contracts', 'contact', contactId], () => axios.get('/api/crm/contracts', { params: { contact_id: contactId, limit: 20 } }).then(r => r.data as { contracts: ContractSummary[]; total: number }), { retry: false })
  const templates = useQuery('contract-templates', () => axios.get('/api/crm/contracts/templates').then(r => r.data.templates as ContractTemplate[]), { retry: false, enabled: canEdit })
  const refresh = () => qc.invalidateQueries('contracts')

  if (list.error) return <CrmErrorState error={list.error} onRetry={() => list.refetch()} size="sm" />
  if (list.isLoading) return <div className="px-5 py-5 sm:px-6"><Skeleton lines={3} /></div>
  const rows = list.data?.contracts || [], total = list.data?.total || 0

  return (
    <div className="pb-2">
      {rows.length === 0 ? (
        <EmptyState size="sm" icon={DocumentTextIcon} title={t('panel_empty')}
          action={canEdit ? <Button size="sm" icon={PlusIcon} onClick={() => setComposer(true)}>{t('panel_new')}</Button> : undefined} />
      ) : (
        <>
          {canEdit && (
            <div className="flex justify-end px-5 pt-3 sm:px-6">
              <Button size="xs" variant="secondary" icon={PlusIcon} onClick={() => setComposer(true)}>{t('panel_new')}</Button>
            </div>
          )}
          <ul className="mt-2 divide-y divide-line-soft border-t border-line-soft">
            {rows.map(c => (
              <li key={c.id}>
                <button type="button" onClick={() => setOpenId(c.id)} className="flex w-full items-center gap-3 px-5 py-3 text-start transition hover:bg-surface-2 sm:px-6">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><DocumentTextIcon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink" dir="auto">{c.title}</span>
                    <span className="block text-xs text-muted">{fmtRelative(lastActivity(c))}</span>
                  </span>
                  <ContractStatusBadge status={c.status} />
                </button>
              </li>
            ))}
          </ul>
          {total > rows.length && (
            <div className="border-t border-line-soft px-5 py-3 sm:px-6"><Button size="sm" variant="secondary" href={`/dashboard/contracts?contact=${contactId}`}>{t('view_all', { n: fmtNumber(total) })}</Button></div>
          )}
        </>
      )}
      {canEdit && (
        <>
          <NewContractModal open={composer} onClose={() => setComposer(false)} templates={templates.data || []}
            presetContact={{ id: contactId, name: contactName || null, phone: contactPhone || '' }}
            onCreateTemplate={() => { setComposer(false); setNewTemplate(true) }}
            onDone={r => { setComposer(false); refresh(); if (r.sent) setSent(r); else setOpenId(r.contract.id) }} />
          <TemplateEditorModal open={newTemplate} template={null} onClose={() => setNewTemplate(false)}
            onSaved={() => { setNewTemplate(false); qc.invalidateQueries('contract-templates'); setComposer(true) }} />
          <SentLinkModal result={sent} onClose={() => setSent(null)} />
        </>
      )}
      <ContractDetailModal id={openId} canEdit={canEdit} onClose={() => setOpenId(null)} onChanged={refresh} onSent={r => setSent(r)} />
    </div>
  )
}
