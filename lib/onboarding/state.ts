// Setup wizard (#47): stored progress + the checklist derived from real
// account data (a step is done when the thing exists, not when it was clicked).
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { sampleCounts } from './sample'
import { buildChecklist, sanitizeState, type OnboardingOverview, type OnboardingRow, type WizardStep } from './steps'
export * from './steps'

type DB = ReturnType<typeof supabaseAdmin>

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
