// Data hooks for the CRM pages (react-query + axios, same as the other dashboard pages).
import { useQuery } from 'react-query'
import axios from 'axios'
import type { DealSum } from '@/lib/crm/logic'
import type { CrmDeal, CrmDealActivity, CrmLimits, CrmPersonRef, CrmPipeline, CrmStage, CrmUsage } from '@/lib/crm/types'

export type StageWithCount = CrmStage & { deal_count?: number }
/** With counts, for people who may change pipelines: deals hidden from them, and the days deleted deals can be restored (null = never). */
export type PipelineWithStages = Omit<CrmPipeline, 'stages'> & { stages: StageWithCount[]; hidden_deals?: number; bin_days?: number | null }

export interface CrmMeta { limits: CrmLimits; usage: CrmUsage; members: CrmPersonRef[] }

export const crmKeys = {
  meta: ['crm', 'meta'] as const,
  pipelines: (counts = false) => ['crm', 'pipelines', counts ? 'counts' : 'plain'] as const,
  deals: (params: Record<string, string>) => ['crm', 'deals', params] as const,
  deal: (id: string) => ['crm', 'deal', id] as const,
  contactDeals: (contactId: string) => ['crm', 'contact-deals', contactId] as const,
}

const noRetryOn4xx = (count: number, err: unknown) => {
  const s = (err as { response?: { status?: number } })?.response?.status
  return !(s && s >= 400 && s < 500) && count < 2
}

export function useCrmMeta(enabled = true) {
  return useQuery<CrmMeta>(crmKeys.meta, () => axios.get('/api/crm/meta').then(r => r.data), { staleTime: 30_000, retry: noRetryOn4xx, enabled })
}

export function usePipelines(opts: { counts?: boolean; enabled?: boolean } = {}) {
  return useQuery<PipelineWithStages[]>(
    crmKeys.pipelines(!!opts.counts),
    () => axios.get(`/api/crm/pipelines${opts.counts ? '?counts=1' : ''}`).then(r => r.data.pipelines),
    { staleTime: 30_000, retry: noRetryOn4xx, enabled: opts.enabled !== false },
  )
}

/** `sums` and `no_deals` only when asked for with sums=1. */
export interface DealsData { deals: CrmDeal[]; total: number; sums?: DealSum[]; no_deals?: boolean }

export function useDeals(params: Record<string, string>, enabled = true) {
  return useQuery<DealsData>(
    crmKeys.deals(params),
    () => axios.get('/api/crm/deals', { params }).then(r => r.data),
    { keepPreviousData: true, retry: noRetryOn4xx, enabled },
  )
}

export function useDeal(id: string | null) {
  return useQuery<{ deal: CrmDeal; activities: CrmDealActivity[] }>(
    crmKeys.deal(id || ''),
    () => axios.get(`/api/crm/deals/${id}`).then(r => r.data),
    { enabled: !!id, retry: noRetryOn4xx },
  )
}

export function useContactDeals(contactId: string | null | undefined, enabled = true) {
  return useQuery<{ deals: CrmDeal[]; total: number }>(
    crmKeys.contactDeals(contactId || ''),
    () => axios.get('/api/crm/deals', { params: { contact_id: contactId, status: 'all', sort: 'updated_at', limit: '20' } }).then(r => r.data),
    { enabled: !!contactId && enabled, retry: false, staleTime: 15_000 },
  )
}

export const httpStatus = (err: unknown): number | undefined => (err as { response?: { status?: number } })?.response?.status
export const errCode = (err: unknown): string | undefined => (err as { response?: { data?: { code?: string } } })?.response?.data?.code
export const errData = (err: unknown): Record<string, unknown> => (err as { response?: { data?: Record<string, unknown> } })?.response?.data || {}
