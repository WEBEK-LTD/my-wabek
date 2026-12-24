// Extra filters of the CRM contacts list (crm/insights-b2b): RFM segment,
// churn risk, company and branch. Rendered inside the contacts filter modal;
// each control appears only when the plan has the feature.
import React from 'react'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import { Field, Input, Select, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import type { CrmFilter } from '@/lib/crm/core'
import { RFM_SEGMENTS } from '@/lib/insights/core'
import { EntityPicker } from './EntityPicker'
import dict from '@/locales/dashboard/insights/common'

function usePlan() {
  const q = useQuery('plan-features', () => axios.get('/api/billing/plan-features').then(r => r.data), { staleTime: 60_000, retry: false })
  const f = (q.data?.features || {}) as Record<string, unknown>
  return { rfm: f.allow_rfm === true || f.allow_churn_forecast === true, churn: f.allow_churn_forecast === true, companies: f.allow_companies === true, branches: f.allow_branches === true }
}

interface Option { id: string; name: string }
function useBranches(enabled: boolean) {
  return useQuery<Option[]>(['ib-filter-options', 'branches'], () =>
    axios.get('/api/crm/branches').then(r => (r.data.branches || []).map((x: Option) => ({ id: x.id, name: x.name }))),
  { enabled, staleTime: 60_000, retry: false })
}
const companyKey = (id: string) => ['ib-company-name', id]
/** Name of the company in the filter (a link such as ?company=<id> carries the id only). */
function useCompanyName(id: string | null | undefined) {
  const { t } = useT(dict)
  const q = useQuery<string>(companyKey(id || ''), () => axios.get(`/api/crm/companies/${id}`).then(r => r.data.company.name), { enabled: !!id && id !== 'none', staleTime: Infinity, retry: false })
  return id === 'none' ? t('f_company_none') : q.data || '…'
}

export function InsightsFilterFields({ value, onChange }: { value: CrmFilter; onChange: (f: CrmFilter) => void }) {
  const { t } = useT(dict)
  const plan = usePlan()
  const qc = useQueryClient()
  const companyName = useCompanyName(plan.companies ? value.company : null)
  const branches = useBranches(plan.branches)
  if (!plan.rfm && !plan.companies && !plan.branches) return null
  const rfm = value.rfm || []
  const toggle = (s: string) => onChange({ ...value, rfm: rfm.includes(s) ? rfm.filter(x => x !== s) : [...rfm, s] })
  const chipBtn = (on: boolean) => cn('rounded-full border px-3 py-1.5 text-xs font-medium transition', on ? 'border-transparent bg-brand-gradient text-[#04282C]' : 'border-line bg-surface text-body hover:border-line-strong')
  return (
    <div className="space-y-5">
      {plan.rfm && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('f_rfm')}</legend>
          <div className="flex flex-wrap gap-2">
            {RFM_SEGMENTS.map(s => <button key={s} type="button" aria-pressed={rfm.includes(s)} onClick={() => toggle(s)} className={chipBtn(rfm.includes(s))}>{t(`seg_${s}`)}</button>)}
          </div>
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {plan.churn && (
          <Field label={t('f_churn_min')} hint={t('f_churn_min_hint')}>
            <Input type="number" min={0} max={100} inputMode="numeric" dir="ltr" value={value.churnMin ?? ''} placeholder="60"
              onChange={e => onChange({ ...value, churnMin: e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value))) })} />
          </Field>
        )}
        {plan.companies && (
          <Field label={t('f_company')}>
            <EntityPicker kind="company" value={value.company ? { id: value.company, name: companyName } : null} placeholder={t('f_any')} fixed={[{ id: 'none', name: t('f_company_none') }]}
              onChange={c => { if (c && c.id !== 'none') qc.setQueryData(companyKey(c.id), c.name); onChange({ ...value, company: c?.id || null }) }} />
          </Field>
        )}
        {plan.branches && (
          <Field label={t('f_branch')}>
            <Select value={value.branch || ''} onChange={e => onChange({ ...value, branch: e.target.value || null })}
              options={[{ value: '', label: t('f_any') }, { value: 'none', label: t('f_branch_none') }, ...(branches.data || []).map(b => ({ value: b.id, label: b.name }))]} />
          </Field>
        )}
      </div>
    </div>
  )
}

/** Active-filter chips for the extra filters (same shape as the page's chips). */
export function useInsightsFilterChips(filter: CrmFilter, setFilter: (fn: (f: CrmFilter) => CrmFilter) => void) {
  const { t, fmtNumber } = useT(dict)
  const plan = usePlan()
  const companyName = useCompanyName(plan.companies ? filter.company : null)
  const branches = useBranches(plan.branches && !!filter.branch && filter.branch !== 'none')
  const chips: Array<{ id: string; label: string; clear: () => void }> = []
  if (filter.rfm?.length) chips.push({ id: 'rfm', label: t('chip_rfm', { v: filter.rfm.map(s => t(`seg_${s}` as never)).join(', ') }), clear: () => setFilter(f => ({ ...f, rfm: [] })) })
  if (filter.churnMin !== null && filter.churnMin !== undefined) chips.push({ id: 'churn', label: t('chip_churn', { n: fmtNumber(filter.churnMin) }), clear: () => setFilter(f => ({ ...f, churnMin: null })) })
  if (filter.company) {
    chips.push({ id: 'company', label: t('chip_company', { v: companyName }), clear: () => setFilter(f => ({ ...f, company: null })) })
  }
  if (filter.branch) {
    const name = filter.branch === 'none' ? t('f_branch_none') : branches.data?.find(b => b.id === filter.branch)?.name || '…'
    chips.push({ id: 'branch', label: t('chip_branch', { v: name }), clear: () => setFilter(f => ({ ...f, branch: null })) })
  }
  return chips
}
