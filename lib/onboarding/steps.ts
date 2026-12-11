// Setup wizard (#47): pure definitions shared by the server and the dashboard.
import { isPackId, type PackId } from './packs/types'
import type { SampleCounts } from './sample'

export const WIZARD_STEPS = ['industry', 'number', 'contacts', 'team', 'template'] as const
export type WizardStep = (typeof WIZARD_STEPS)[number]
export const isWizardStep = (v: unknown): v is WizardStep => typeof v === 'string' && (WIZARD_STEPS as readonly string[]).includes(v)
export type StepMark = 'done' | 'skipped'

export interface OnboardingRow {
  industry: PackId | null
  steps: Partial<Record<WizardStep, StepMark>>
  completed_at: string | null
  dismissed_at: string | null
}

export interface ChecklistItem { id: WizardStep; done: boolean; skipped: boolean }

export interface OnboardingOverview {
  /** false when migration 210 is not applied (the wizard still works from derived data). */
  migrated: boolean
  state: OnboardingRow
  checklist: ChecklistItem[]
  progress: { done: number; total: number }
  sample: SampleCounts
  installed_packs: string[]
  numbers: { id: string; name: string | null; phone: string | null; status: string | null; provider: string | null }[]
}

export const EMPTY_STATE: OnboardingRow = { industry: null, steps: {}, completed_at: null, dismissed_at: null }

/** Pure: checklist from facts + marks (unit-tested). */
export function buildChecklist(facts: Record<WizardStep, boolean>, marks: OnboardingRow['steps']): ChecklistItem[] {
  return WIZARD_STEPS.map(id => ({ id, done: facts[id], skipped: !facts[id] && marks[id] === 'skipped' }))
}

export function sanitizeState(raw: unknown): OnboardingRow {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const steps: OnboardingRow['steps'] = {}
  const src = (r.steps && typeof r.steps === 'object' ? r.steps : {}) as Record<string, unknown>
  for (const s of WIZARD_STEPS) if (src[s] === 'done' || src[s] === 'skipped') steps[s] = src[s] as StepMark
  return {
    industry: isPackId(r.industry) ? r.industry : null,
    steps,
    completed_at: typeof r.completed_at === 'string' ? r.completed_at : null,
    dismissed_at: typeof r.dismissed_at === 'string' ? r.dismissed_at : null,
  }
}

