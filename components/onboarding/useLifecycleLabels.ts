// Display name of a lifecycle stage: the account's own label (set in CRM
// settings or by an industry template pack), else the default translation.
import { useCallback } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'

/** One object for "nothing yet", so an effect that depends on `labels` does not run on every render. */
const NONE: Record<string, string> = {}

export function useLifecycleLabels(enabled = true) {
  const q = useQuery<{ labels: Record<string, string> }>('crm-lifecycle-labels',
    () => axios.get('/api/crm/lifecycle-labels').then(r => r.data), { enabled, staleTime: 60_000, retry: false })
  const labels = q.data?.labels
  /** `fallback` is the translated default (e.g. tc('stage_lead')). */
  const label = useCallback((stage: string, fallback: string) => labels?.[stage] || fallback, [labels])
  return { labels: labels || NONE, label, loading: q.isLoading }
}
