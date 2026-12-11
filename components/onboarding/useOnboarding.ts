// Setup-guide data (GET /api/onboarding) + its mutations, shared by the wizard and the home widget.
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import type { OnboardingOverview, WizardStep } from '@/lib/onboarding/steps'
import type { PackId } from '@/lib/onboarding/packs/types'

export function useOnboarding(enabled = true) {
  const qc = useQueryClient()
  const q = useQuery<OnboardingOverview>('onboarding', () => axios.get('/api/onboarding').then(r => r.data), { enabled, retry: false, staleTime: 15_000 })
  const patch = async (body: { industry?: PackId | null; step?: { id: WizardStep; status: 'done' | 'skipped' | null }; dismissed?: boolean; completed?: boolean }) => {
    const r = await axios.patch<OnboardingOverview>('/api/onboarding', body)
    qc.setQueryData('onboarding', r.data)
    return r.data
  }
  const sample = async (action: 'add' | 'remove', lang?: string) => {
    if (action === 'add') await axios.post('/api/onboarding/sample', { lang })
    else await axios.delete('/api/onboarding/sample')
    await qc.invalidateQueries('onboarding')
    qc.invalidateQueries()
  }
  return { ...q, patch, sample }
}
