// Setup wizard (#47): stored progress + the checklist derived from real
// account data (a step is done when the thing exists, not when it was clicked).
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { isPackId, type PackId } from './packs/types'
import { sampleCounts, type SampleCounts } from './sample'

type DB = ReturnType<typeof supabaseAdmin>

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

const count = async (q: PromiseLike<{ count: number | null; error: unknown }>) => {
  const r = await q
  if (r.error) { if (isMissingDbObject(r.error)) return 0; throw r.error }
  return r.count || 0
}

export async function loadOverview(ownerId: string): Promise<OnboardingOverview> {
  const db = supabaseAdmin()
  const stRes = await db.from('onboarding_state').select('*').eq('user_id', ownerId).maybeSingle()
  const migrated = !(stRes.error && isMissingDbObject(stRes.error))
  if (stRes.error && migrated) throw stRes.error
  const state = sanitizeState(stRes.data)

  const [numbersRes, contacts, team, packsRes, sample] = await Promise.all([
    db.from('whatsapp_instances').select('*').eq('user_id', ownerId).order('created_at'),
    // Real contacts only (sample rows do not count as "imported").
    migrated
      ? count(db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('is_sample', false))
      : count(db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)),
    count(db.from('team_members').select('id', { count: 'exact', head: true }).eq('owner_id', ownerId)),
    migrated ? db.from('template_pack_installs').select('pack_id').eq('user_id', ownerId).eq('status', 'installed') : Promise.resolve({ data: [], error: null }),
    migrated ? sampleCounts(db, ownerId) : Promise.resolve({ contacts: 0, deals: 0 }),
  ])
  const numbers = ((numbersRes.data || []) as Record<string, unknown>[]).map(n => ({
    id: String(n.id), name: (n.display_name as string) || (n.name as string) || null, phone: (n.phone_number as string) || null,
    status: (n.status as string) || null, provider: (n.provider as string) || (n.type as string) || null,
  }))
  const installed = ((packsRes.data || []) as { pack_id: string }[]).map(p => p.pack_id)
  const facts: Record<WizardStep, boolean> = {
    industry: !!state.industry,
    number: numbers.some(n => n.status === 'connected'),
    contacts: contacts > 0,
    team: team > 0,
    template: installed.length > 0,
  }
  const checklist = buildChecklist(facts, state.steps)
  const done = checklist.filter(c => c.done || c.skipped).length
  return { migrated, state, checklist, progress: { done, total: checklist.length }, sample, installed_packs: installed, numbers }
}

export async function saveState(db: DB, ownerId: string, patch: Partial<OnboardingRow>): Promise<void> {
  const cur = await db.from('onboarding_state').select('*').eq('user_id', ownerId).maybeSingle()
  if (cur.error) throw cur.error
  const base = sanitizeState(cur.data)
  const next = { ...base, ...patch, steps: { ...base.steps, ...(patch.steps || {}) } }
  const r = await db.from('onboarding_state').upsert({ user_id: ownerId, ...next, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (r.error) throw r.error
}
