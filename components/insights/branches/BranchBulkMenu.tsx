// "Set branch" bulk action of the CRM contacts list (crm/insights-b2b).
// Shown only when the plan has branches and the account has some.
import React from 'react'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { MapPinIcon } from '@heroicons/react/24/outline'
import { Dropdown } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { insErrorText, useInsT } from '../shared'
import dict from '@/locales/dashboard/insights/branches'

export function BranchBulkMenu({ ids, disabled, onDone }: { ids: string[]; disabled?: boolean; onDone?: () => void }) {
  const { t } = useT(dict)
  const { t: ti } = useInsT()
  const qc = useQueryClient()
  const plan = useQuery('plan-features', () => axios.get('/api/billing/plan-features').then(r => r.data), { staleTime: 60_000, retry: false })
  const on = (plan.data?.features as Record<string, unknown> | undefined)?.allow_branches === true
  const q = useQuery<{ branches: Array<{ id: string; name: string }> }>('crm-branches', () => axios.get('/api/crm/branches').then(r => r.data), { enabled: on, retry: false, staleTime: 60_000 })
  const list = q.data?.branches || []
  if (!on || !list.length) return null
  const assign = async (branchId: string | null) => {
    try {
      const r = await axios.post('/api/crm/branches/assign', { entity: 'contacts', ids, branch_id: branchId })
      toast.success(t('assigned', { n: r.data.changed }))
      qc.invalidateQueries('crm-contacts')
      onDone?.()
    } catch (e) { toast.error(insErrorText(e, ti)) }
  }
  return (
    <Dropdown label={ti('f_branch')} align="start"
      trigger={<span className="inline-flex h-9 items-center gap-1.5 rounded-btn border border-line px-3 text-[13px] font-medium text-ink hover:border-line-strong"><MapPinIcon className="h-4 w-4" aria-hidden="true" />{ti('f_branch')}</span>}
      items={[...list.map(b => ({ label: b.name, onClick: () => assign(b.id), disabled: disabled || !ids.length })), { label: t('no_branch'), onClick: () => assign(null), disabled: disabled || !ids.length }]} />
  )
}
