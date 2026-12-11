// Shared by the dashboard rules API and the public API: reference checks
// (stages, pipelines, sequences, people of THIS account) and webhook secrets.
import { randomBytes } from 'node:crypto'
import type { FieldError, RuleAction, RuleInput } from './logic'
import { peopleIds, type DB } from './server'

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

/** Every id a rule points at must belong to the account. */
export async function checkRuleRefs(db: DB, ownerId: string, r: Partial<RuleInput>): Promise<FieldError[]> {
  const errors: FieldError[] = []
  const stageIds = new Set<string>()
  const pipelineIds = new Set<string>()
  const seqIds = new Set<string>()
  const personIds = new Set<string>()
  if (r.trigger_config?.stage_id) stageIds.add(r.trigger_config.stage_id)
  if (r.trigger_config?.pipeline_id) pipelineIds.add(r.trigger_config.pipeline_id)
  for (const a of r.actions || []) {
    if (a.type === 'move_stage' && a.stage_id) stageIds.add(a.stage_id)
    if (a.type === 'enroll_sequence' && a.sequence_id) seqIds.add(a.sequence_id)
    for (const v of [a.assignee, a.mode]) if (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v)) personIds.add(v)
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
  if (personIds.size) {
    const ids = new Set(await peopleIds(db, ownerId))
    if (Array.from(personIds).some(id => !ids.has(id))) errors.push({ field: 'assignee', code: 'not_found' })
  }
  return errors
}
