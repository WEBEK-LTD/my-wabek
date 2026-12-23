// Shared by the dashboard rules API and the public API: reference checks
// (stages, pipelines, sequences of THIS account), people who left and webhook secrets.
import { randomBytes } from 'node:crypto'
import { isUuid, type FieldError, type RuleAction, type RuleInput } from './logic'
import type { DB } from './server'

const SECRET_RE = /^whsec_[a-f0-9]{32}$/

/** Webhook actions keep their signing secret (posted back, or the previous one for the same URL); new ones get one. */
export function withWebhookSecrets(raw: unknown, actions: RuleAction[], previous: RuleAction[] = []): Array<RuleAction & { secret?: string }> {
  const rawList = Array.isArray(raw) ? raw : []
  return actions.map((a, i) => {
    if (a.type !== 'webhook') return a
    const posted = (rawList[i] && typeof rawList[i] === 'object' ? (rawList[i] as Record<string, unknown>).secret : undefined)
    const prev = (previous.find(p => p.type === 'webhook' && p.url === a.url) as (RuleAction & { secret?: string }) | undefined)?.secret
    const secret = typeof posted === 'string' && SECRET_RE.test(posted) ? posted : prev && SECRET_RE.test(prev) ? prev : `whsec_${randomBytes(16).toString('hex')}`
    return { ...a, secret }
  })
}

/**
 * An action or a sequence step aimed at someone who is no longer in the team
 * goes to the account owner when it runs, so it is shown and saved that way.
 */
export function withActivePerson<T extends object>(item: T, ownerId: string, people: Set<string>): T {
  const { assignee, mode } = item as { assignee?: unknown; mode?: unknown }
  const left = (v: unknown) => isUuid(v) && !people.has(v)
  return { ...item, ...(left(assignee) ? { assignee: 'account_owner' } : {}), ...(left(mode) ? { mode: ownerId } : {}) }
}

/** Every id a rule points at must belong to the account. */
export async function checkRuleRefs(db: DB, ownerId: string, r: Partial<RuleInput>): Promise<FieldError[]> {
  const errors: FieldError[] = []
  const stageIds = new Set<string>()
  const pipelineIds = new Set<string>()
  const seqIds = new Set<string>()
  if (r.trigger_config?.stage_id) stageIds.add(r.trigger_config.stage_id)
  if (r.trigger_config?.pipeline_id) pipelineIds.add(r.trigger_config.pipeline_id)
  for (const a of r.actions || []) {
    if (a.type === 'move_stage' && a.stage_id) stageIds.add(a.stage_id)
    if (a.type === 'enroll_sequence' && a.sequence_id) seqIds.add(a.sequence_id)
  }
  if (stageIds.size) {
    const { data } = await db.from('crm_stages').select('id').eq('user_id', ownerId).in('id', Array.from(stageIds))
    if ((data || []).length !== stageIds.size) errors.push({ field: 'stage_id', code: 'not_found' })
  }
  if (pipelineIds.size) {
    const { data } = await db.from('crm_pipelines').select('id').eq('user_id', ownerId).in('id', Array.from(pipelineIds))
    if ((data || []).length !== pipelineIds.size) errors.push({ field: 'pipeline_id', code: 'not_found' })
  }
  if (seqIds.size) {
    const { data } = await db.from('crm_sequences').select('id').eq('user_id', ownerId).in('id', Array.from(seqIds))
    if ((data || []).length !== seqIds.size) errors.push({ field: 'sequence_id', code: 'not_found' })
  }
  return errors
}
