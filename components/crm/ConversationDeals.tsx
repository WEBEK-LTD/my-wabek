// "Deals" section of the inbox customer panel: the contact's deals and a
// "New deal" button prefilled from the conversation. Hidden when the CRM is
// not available to this person (plan off, no CRM permission, not migrated).
import React, { useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import Link from 'next/link'
import { PlusIcon, BriefcaseIcon, ArrowTopRightOnSquareIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Skeleton, cn } from '@/components/ui'
import { usePermissions } from '@/components/layout/usePermissions'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import type { CrmContactRef, CrmDeal } from '@/lib/crm/types'
import { useContactDeals, useCrmMeta, usePipelines } from './hooks'
import { DealFormModal, type DealFormValues } from './DealFormModal'
import { useCrmErrorText } from './errors'
import { useMoney } from './format'
import { contactLabel } from '@/lib/channels/phone-display'

export function ConversationDeals({ contact, conversationId }: { contact: CrmContactRef | null; conversationId: string | null }) {
  const { t } = useT(messages)
  const { can, me } = usePermissions()
  const canView = can('crm', 'view')
  const canEdit = can('crm', 'edit')
  const { money } = useMoney()
  const errText = useCrmErrorText()
  const qc = useQueryClient()
  const [creating, setCreating] = useState(false)
  const dealsQ = useContactDeals(contact?.id, canView)
  const [error, setError] = useState<string | null>(null)
  const pipelinesQ = usePipelines({ enabled: canView && !!contact?.id && !dealsQ.isError })
  const meta = useCrmMeta(canEdit && creating)
  const stageNames = new Map((pipelinesQ.data || []).flatMap(p => p.stages.map(s => [s.id, s] as const)))

  const create = useMutation((v: DealFormValues) => axios.post('/api/crm/deals', { ...v, source: 'inbox' }).then(r => r.data.deal as CrmDeal), {
    onSuccess: () => { setCreating(false); qc.invalidateQueries(['crm']); toast.success(t('created')) },
    onError: (e: unknown) => setError(errText(e, t('save_failed'))),
  })

  // Not available (plan, permission, not migrated): no section at all.
  if (!canView || !contact?.id || dealsQ.isError) return null
  const deals = dealsQ.data?.deals || []
  const open = deals.filter(d => d.status === 'open')

  return (
    <section className="flex flex-col gap-3 border-b border-line-soft px-5 py-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">
          {t('inbox_deals')}{open.length > 0 && <span className="tabular ms-1.5 rounded-full bg-chip px-1.5 py-0.5 text-[10.5px] text-chip-ink">{open.length}</span>}
        </h3>
        {canEdit && <Button size="xs" variant="ghost" icon={PlusIcon} onClick={() => { setError(null); setCreating(true) }}>{t('inbox_new')}</Button>}
      </div>
      {dealsQ.isLoading ? <Skeleton lines={2} /> : deals.length === 0 ? (
        <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-line px-3 py-3 text-xs text-muted">
          <BriefcaseIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('inbox_none')}
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {deals.slice(0, 5).map(d => (
            <li key={d.id}>
              <Link href={`/dashboard/crm/deals?pipeline=${d.pipeline_id}&deal=${d.id}`}
                className={cn('block rounded-xl border border-line-soft bg-surface px-3 py-2.5 transition hover:border-line-strong hover:bg-surface-2', d.status !== 'open' && 'opacity-80')}>
                <span className="flex items-start gap-2">
                  <span className="line-clamp-2 min-w-0 flex-1 text-[13px] font-semibold text-ink" dir="auto">{d.title}</span>
                  {d.status === 'won' && <Badge tone="success" size="sm">{t('status_won')}</Badge>}
                  {d.status === 'lost' && <Badge tone="danger" size="sm">{t('status_lost')}</Badge>}
                </span>
                <span className="mt-1 flex items-center justify-between gap-2 text-xs">
                  <span className="tabular font-semibold text-body"><bdi>{money(d.value, d.currency)}</bdi></span>
                  {d.status === 'open' && stageNames.get(d.stage_id) && (
                    <span className="inline-flex items-center gap-1.5 truncate text-muted">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: stageNames.get(d.stage_id)?.color }} aria-hidden="true" />{stageNames.get(d.stage_id)?.name}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {deals.length > 0 && (
        <Link href="/dashboard/crm/deals?view=list" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline">
          {t('inbox_view_all')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
        </Link>
      )}
      {canEdit && creating && pipelinesQ.data && (
        <DealFormModal open={creating} onClose={() => setCreating(false)} saving={create.isLoading} error={error}
          pipelines={pipelinesQ.data} members={meta.data?.members || []} onSubmit={v => create.mutate(v)}
          initial={{ title: contactLabel(contact), contact, conversation_id: conversationId, owner_member_id: (me as { id?: string } | null)?.id || null }} />
      )}
    </section>
  )
}
