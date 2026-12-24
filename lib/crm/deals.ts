// CRM server lib: pipelines, stages, deals and the deal activity log.
// Server-side only (supabaseAdmin). Every function takes the account owner's
// id (`ownerId` = JWTPayload.userId / ApiKeyAuth.userId) and only ever touches
// that owner's rows; `actorId` is who did it (a team member's own id, or the
// owner's) and is stored on activity rows.
//
// Errors are thrown as CrmError { status, code, message, field? } — API routes
// answer them with sendCrmError(). Plan limits: lib/crm/plan.ts.
// Pure rules (validation, ordering, totals, diffs): lib/crm/logic.ts.
import { applyBranch } from '@/lib/crm-branches/scope'
import type { NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { isValidAssignee } from '@/lib/inbox-access'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import {
  validateDealInput, positionBetween, needsRenumber, diffDealActivities, statusChange, limitAllows,
  defaultPipelineTemplate, cleanText, parseCurrency, parseColor, parseProbability, isUuid, dealSums, type DealSum, type FieldError,
} from './logic'
import { getCrmLimits, getCrmUsage, crmApiAllowed } from './plan'
import { recycleBinDays } from '@/lib/governance/audit'
import { runLimited, totalPastEnd } from '@/lib/contacts-query'
import { accountTz, selectAll } from '@/lib/reports/server'
import { addDays, isDay, startOfDayUtc } from '@/lib/reports/core/dates'
import { FULL_ACCESS, applyAccess, recordVisible, type RecordAccess } from '@/lib/governance/scope'
import {
  MAX_STAGES_PER_PIPELINE, DEAL_STATUSES,
  type CrmDeal, type CrmPipeline, type CrmStage, type CrmDealActivity, type CrmErrorCode, type DealStatus,
  type CrmPersonRef, type CrmContactRef, type DealWebhookEvent,
} from './types'

type Db = ReturnType<typeof supabaseAdmin>

export class CrmError extends Error {
  constructor(public status: number, public code: CrmErrorCode, message: string, public extra: Record<string, unknown> = {}) {
    super(message)
  }
}

function dbFail(err: { message?: string } | null | undefined, what: string): never {
  if (isMissingDbObject(err)) {
    warnMissingOnce('CRM tables (migration 100_crm_core.sql)', err)
    throw new CrmError(503, 'unavailable', 'The CRM is not set up on this server yet')
  }
  console.error(`[crm] ${what} failed:`, err?.message)
  throw new CrmError(500, 'unavailable', `Could not ${what}`)
}

const invalid = (errors: FieldError[]) =>
  new CrmError(400, 'invalid', `Invalid ${errors.map(e => e.field).join(', ')}`, { fields: errors })

/** Answer an error thrown by this lib (anything else → 500). */
export function sendCrmError(res: NextApiResponse, err: unknown) {
  if (err instanceof CrmError) {
    const upgrade = err.code.startsWith('plan_limit') || err.code === 'crm_disabled' || err.code === 'crm_api_disabled'
    return res.status(err.status).json({ error: err.message, code: err.code, ...(upgrade ? { upgrade_required: true } : {}), ...err.extra })
  }
  console.error('[crm] unexpected error:', err)
  return res.status(500).json({ error: 'Something went wrong', code: 'unavailable' })
}

// ── Gating ───────────────────────────────────────────────────────────────────
export async function assertCrmEnabled(ownerId: string, opts: { api?: boolean } = {}) {
  let limits
  try { limits = await getCrmLimits(ownerId) } catch (e) { dbFail(e as { message?: string }, 'read your plan') }
  if (!limits.allowCrm) throw new CrmError(403, 'crm_disabled', 'Your plan does not include the CRM. Upgrade your plan to manage deals.')
  if (opts.api && !limits.allowApi) throw new CrmError(403, 'crm_api_disabled', 'Your plan does not include the CRM API. Upgrade to Pro to use it.')
  return limits
}

async function assertOpenDealRoom(ownerId: string, adding = 1) {
  const limits = await getCrmLimits(ownerId)
  if (limits.maxOpenDeals < 0) return
  let usage
  try { usage = await getCrmUsage(ownerId) } catch (e) { dbFail(e as { message?: string }, 'count deals') }
  if (!limitAllows(limits.maxOpenDeals, usage.openDeals, adding)) {
    throw new CrmError(403, 'plan_limit_open_deals',
      `Your plan allows ${limits.maxOpenDeals} open deals. Close some deals or upgrade your plan.`, { limit: limits.maxOpenDeals, current: usage.openDeals })
  }
}

// ── Webhooks (Pro: allow_crm_api) ────────────────────────────────────────────
export function serializeDeal(d: CrmDeal) {
  return {
    id: d.id, title: d.title, value: Number(d.value), currency: d.currency, status: d.status,
    pipeline_id: d.pipeline_id, stage_id: d.stage_id, probability: d.probability,
    expected_close_date: d.expected_close_date, owner_member_id: d.owner_member_id,
    contact_id: d.contact_id, conversation_id: d.conversation_id, lost_reason: d.lost_reason,
    source: d.source, notes: d.notes, created_at: d.created_at, updated_at: d.updated_at,
    stage_changed_at: d.stage_changed_at, closed_at: d.closed_at,
    ...(d.contact !== undefined ? { contact: d.contact } : {}),
    ...(d.owner_member !== undefined ? { owner_member: d.owner_member } : {}),
  }
}

async function emitDeal(ownerId: string, event: DealWebhookEvent, deal: CrmDeal, extra: Record<string, unknown> = {}) {
  try {
    if (!(await crmApiAllowed(ownerId))) return
    await emitWebhookEvent(ownerId, event, { deal: serializeDeal(deal), ...extra })
  } catch (e) {
    console.error('[crm] webhook emit failed:', e)
  }
}

// ── Pipelines & stages ───────────────────────────────────────────────────────
async function loadStages(db: Db, ownerId: string, pipelineIds: string[]): Promise<CrmStage[]> {
  if (!pipelineIds.length) return []
  const { data, error } = await db.from('crm_stages').select('*').eq('user_id', ownerId).in('pipeline_id', pipelineIds).order('position')
  if (error) dbFail(error, 'load stages')
  return (data || []) as CrmStage[]
}

/** Seeds the default pipeline (in the account's language) when the account has none. */
export async function ensureDefaultPipeline(ownerId: string): Promise<void> {
  const db = supabaseAdmin()
  const { count, error } = await db.from('crm_pipelines').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
  if (error) dbFail(error, 'load pipelines')
  if (count) return
  const { data: u } = await db.from('users').select('language').eq('id', ownerId).maybeSingle()
  const tpl = defaultPipelineTemplate((u as { language?: string } | null)?.language)
  const { data: p, error: pErr } = await db.from('crm_pipelines')
    .insert({ user_id: ownerId, name: tpl.name, currency: 'USD', is_default: true, position: 0 })
    .select('id').single()
  if (pErr) {
    if ((pErr as { code?: string }).code === '23505') return // seeded concurrently (uq_crm_pipelines_default)
    dbFail(pErr, 'create the default pipeline')
  }
  const { error: sErr } = await db.from('crm_stages').insert(tpl.stages.map(s => ({ ...s, user_id: ownerId, pipeline_id: p!.id })))
  if (sErr) dbFail(sErr, 'create the default stages')
}

/** Every pipeline of the account with its ordered stages (seeds the default one first time). */
export async function listPipelines(ownerId: string, opts: { seed?: boolean } = {}): Promise<CrmPipeline[]> {
  if (opts.seed !== false) await ensureDefaultPipeline(ownerId)
  const db = supabaseAdmin()
  const { data, error } = await db.from('crm_pipelines').select('*').eq('user_id', ownerId).order('position').order('created_at')
  if (error) dbFail(error, 'load pipelines')
  const pipelines = (data || []) as CrmPipeline[]
  const stages = await loadStages(db, ownerId, pipelines.map(p => p.id))
  return pipelines.map(p => ({ ...p, stages: stages.filter(s => s.pipeline_id === p.id) }))
}

export async function getPipeline(ownerId: string, id: string): Promise<CrmPipeline> {
  if (!isUuid(id)) throw new CrmError(404, 'not_found', 'Pipeline not found')
  const db = supabaseAdmin()
  const { data, error } = await db.from('crm_pipelines').select('*').eq('user_id', ownerId).eq('id', id).maybeSingle()
  if (error) dbFail(error, 'load the pipeline')
  if (!data) throw new CrmError(404, 'not_found', 'Pipeline not found')
  return { ...(data as CrmPipeline), stages: await loadStages(db, ownerId, [id]) }
}

export interface StageInput { id?: string; name: string; color: string; probability: number }

function parseStages(raw: unknown): StageInput[] {
  if (!Array.isArray(raw) || raw.length === 0) throw invalid([{ field: 'stages', code: 'required' }])
  if (raw.length > MAX_STAGES_PER_PIPELINE) {
    throw new CrmError(400, 'stage_limit', `A pipeline can have up to ${MAX_STAGES_PER_PIPELINE} stages`, { max: MAX_STAGES_PER_PIPELINE })
  }
  return raw.map((s, i) => {
    const r = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>
    const name = cleanText(r.name, 200)
    if (!name || name.length > 60) throw invalid([{ field: `stages[${i}].name`, code: name ? 'too_long' : 'required' }])
    const color = r.color === undefined ? '#14B8A6' : parseColor(r.color)
    if (!color) throw invalid([{ field: `stages[${i}].color`, code: 'invalid' }])
    const probability = r.probability === undefined ? 0 : parseProbability(r.probability)
    if (probability === null) throw invalid([{ field: `stages[${i}].probability`, code: 'out_of_range' }])
    const id = r.id === undefined || r.id === null || r.id === '' ? undefined : r.id
    if (id !== undefined && !isUuid(id)) throw invalid([{ field: `stages[${i}].id`, code: 'invalid' }])
    return { id: id as string | undefined, name, color, probability }
  })
}

export async function createPipeline(ownerId: string, body: Record<string, unknown>): Promise<CrmPipeline> {
  const limits = await getCrmLimits(ownerId)
  const name = cleanText(body.name, 200)
  if (!name || name.length > 80) throw invalid([{ field: 'name', code: name ? 'too_long' : 'required' }])
  const currency = body.currency === undefined ? 'USD' : parseCurrency(body.currency)
  if (!currency) throw invalid([{ field: 'currency', code: 'invalid' }])
  const stages = body.stages === undefined ? defaultPipelineTemplate('en').stages.map(({ name: n, color, probability }) => ({ name: n, color, probability })) : parseStages(body.stages)
  // An explicit stage list from the dashboard is in the user's language; no list → the account's language template.
  let usage
  try { usage = await getCrmUsage(ownerId) } catch (e) { dbFail(e as { message?: string }, 'count pipelines') }
  if (!limitAllows(limits.maxPipelines, usage.pipelines)) {
    throw new CrmError(403, 'plan_limit_pipelines', `Your plan allows ${limits.maxPipelines} pipeline(s). Upgrade your plan to add more.`, { limit: limits.maxPipelines, current: usage.pipelines })
  }
  const db = supabaseAdmin()
  const { data: p, error } = await db.from('crm_pipelines')
    .insert({ user_id: ownerId, name, currency, is_default: usage.pipelines === 0, position: usage.pipelines })
    .select('*').single()
  if (error) dbFail(error, 'create the pipeline')
  let stageRows = stages
  if (body.stages === undefined) {
    const { data: u } = await db.from('users').select('language').eq('id', ownerId).maybeSingle()
    stageRows = defaultPipelineTemplate((u as { language?: string } | null)?.language).stages
  }
  const { error: sErr } = await db.from('crm_stages').insert(stageRows.map((s, i) => ({
    user_id: ownerId, pipeline_id: (p as CrmPipeline).id, name: s.name, color: s.color, probability: s.probability, position: i,
  })))
  if (sErr) {
    await db.from('crm_pipelines').delete().eq('id', (p as CrmPipeline).id).eq('user_id', ownerId)
    dbFail(sErr, 'create the stages')
  }
  return getPipeline(ownerId, (p as CrmPipeline).id)
}

/**
 * Update a pipeline: name / currency / is_default, and optionally its full
 * ordered stage list (`stages`: existing ones keep their id; new ones have
 * none; missing ones are deleted). Deals in a deleted stage move to
 * `stage_moves[deletedId]` when given, else to the nearest earlier kept stage.
 */
export async function updatePipeline(ownerId: string, id: string, body: Record<string, unknown>): Promise<CrmPipeline> {
  const current = await getPipeline(ownerId, id)
  const db = supabaseAdmin()
  const patch: Record<string, unknown> = {}
  if (body.name !== undefined) {
    const name = cleanText(body.name, 200)
    if (!name || name.length > 80) throw invalid([{ field: 'name', code: name ? 'too_long' : 'required' }])
    patch.name = name
  }
  if (body.currency !== undefined) {
    const c = parseCurrency(body.currency)
    if (!c) throw invalid([{ field: 'currency', code: 'invalid' }])
    patch.currency = c
  }
  if (body.position !== undefined) {
    const n = Number(body.position)
    if (!Number.isInteger(n) || n < 0 || n > 10000) throw invalid([{ field: 'position', code: 'invalid' }])
    patch.position = n
  }

  if (body.stages !== undefined) {
    const stages = parseStages(body.stages)
    const existing = current.stages || []
    const existingIds = new Set(existing.map(s => s.id))
    for (const s of stages) if (s.id && !existingIds.has(s.id)) throw invalid([{ field: 'stages.id', code: 'invalid' }])
    const keptIds = new Set(stages.filter(s => s.id).map(s => s.id as string))
    const removed = existing.filter(s => !keptIds.has(s.id))
    const moves = (body.stage_moves && typeof body.stage_moves === 'object' ? body.stage_moves : {}) as Record<string, unknown>
    // Where the deals of a removed stage go. The chosen stage can be removed in the same change: then its own choice counts.
    const chosen = new Map<string, string>()
    for (const r of removed) {
      let to = moves[r.id]
      for (let i = 0; i < removed.length && typeof to === 'string' && !keptIds.has(to); i++) to = moves[to]
      if (typeof to === 'string' && keptIds.has(to)) chosen.set(r.id, to)
      else if (moves[r.id]) throw invalid([{ field: 'stage_moves', code: 'invalid' }])
    }

    // 1. Update kept stages, insert new ones (positions = list order).
    const finalIds: string[] = []
    for (let i = 0; i < stages.length; i++) {
      const s = stages[i]
      if (s.id) {
        const { error } = await db.from('crm_stages').update({ name: s.name, color: s.color, probability: s.probability, position: i, updated_at: new Date().toISOString() })
          .eq('id', s.id).eq('user_id', ownerId)
        if (error) dbFail(error, 'update a stage')
        finalIds.push(s.id)
      } else {
        const { data, error } = await db.from('crm_stages').insert({ user_id: ownerId, pipeline_id: id, name: s.name, color: s.color, probability: s.probability, position: i }).select('id').single()
        if (error) dbFail(error, 'add a stage')
        finalIds.push((data as { id: string }).id)
      }
    }
    // 2. Move deals out of removed stages, then delete them.
    for (const r of removed) {
      let target = chosen.get(r.id) || null
      if (!target) {
        // nearest earlier kept stage by old position, else the first stage
        const earlier = existing.filter(s => s.position < r.position && keptIds.has(s.id)).sort((a, b) => b.position - a.position)[0]
        target = earlier?.id || finalIds[0]
      }
      const { error: mErr } = await db.from('crm_deals').update({ stage_id: target, stage_changed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('user_id', ownerId).eq('stage_id', r.id)
      if (mErr) dbFail(mErr, 'move deals out of a deleted stage')
      const { error: dErr } = await db.from('crm_stages').delete().eq('id', r.id).eq('user_id', ownerId)
      if (dErr) dbFail(dErr, 'delete a stage')
    }
  }

  if (body.is_default === true && !current.is_default) {
    await db.from('crm_pipelines').update({ is_default: false }).eq('user_id', ownerId).eq('is_default', true)
    patch.is_default = true
  }
  if (Object.keys(patch).length) {
    patch.updated_at = new Date().toISOString()
    const { error } = await db.from('crm_pipelines').update(patch).eq('id', id).eq('user_id', ownerId)
    if (error) dbFail(error, 'update the pipeline')
  }
  return getPipeline(ownerId, id)
}

/** Saves the order of the account's pipelines (`ids` in the new order). */
export async function reorderPipelines(ownerId: string, ids: unknown): Promise<void> {
  if (!Array.isArray(ids) || !ids.every(isUuid)) throw invalid([{ field: 'ids', code: 'invalid' }])
  const db = supabaseAdmin()
  for (let i = 0; i < ids.length; i++) {
    const { error } = await db.from('crm_pipelines').update({ position: i }).eq('id', ids[i]).eq('user_id', ownerId)
    if (error) dbFail(error, 'reorder pipelines')
  }
}

/**
 * Deletes a pipeline with its stages and deals, all or nothing. The deals go to
 * the recycle bin when the plan has one. Refused for the last pipeline and,
 * with `viewer` (what the caller may see), while deals in it are hidden from them.
 */
export async function deletePipeline(ownerId: string, id: string, opts: { actorId?: string; viewer?: RecordAccess } = {}): Promise<{ pipeline: CrmPipeline; deals: number }> {
  const pipeline = await getPipeline(ownerId, id)
  const db = supabaseAdmin()
  const { count, error } = await db.from('crm_pipelines').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
  if (error) dbFail(error, 'load pipelines')
  if ((count || 0) <= 1) throw new CrmError(409, 'last_stage', 'An account keeps at least one pipeline')
  if (opts.viewer) {
    const [all, seen] = await Promise.all([dealCounts(ownerId, 'pipeline_id', [id]), dealCounts(ownerId, 'pipeline_id', [id], opts.viewer)])
    const hidden = all[id] - seen[id]
    if (hidden > 0) throw new CrmError(403, 'hidden_deals', `This pipeline has ${hidden} deals you cannot see. Ask the account owner or a team admin to delete it.`, { hidden })
  }
  const { data: deals, error: dErr } = await db.rpc('crm_delete_pipeline', {
    p_user: ownerId, p_pipeline: id, p_by: opts.actorId || null, p_bin_days: await recycleBinDays(ownerId),
  })
  if (dErr) dbFail(dErr, 'delete the pipeline')
  if (deals === null) throw new CrmError(404, 'not_found', 'Pipeline not found')
  return { pipeline, deals: deals as number }
}

// ── People & contacts (display joins) ────────────────────────────────────────
/** The owner and active team members: who can own a deal. */
export async function listCrmMembers(ownerId: string): Promise<CrmPersonRef[]> {
  const db = supabaseAdmin()
  const [{ data: owner }, { data: members }] = await Promise.all([
    db.from('users').select('id, name, email').eq('id', ownerId).maybeSingle(),
    db.from('team_members').select('user_id, name, email, status').eq('owner_id', ownerId).eq('status', 'active').not('user_id', 'is', null),
  ])
  const out: CrmPersonRef[] = []
  if (owner) out.push({ id: owner.id, name: owner.name || null, email: owner.email || null })
  for (const m of members || []) if (m.user_id && !out.some(o => o.id === m.user_id)) out.push({ id: m.user_id, name: m.name || null, email: m.email || null })
  return out
}

async function attachRefs(db: Db, ownerId: string, deals: CrmDeal[]): Promise<CrmDeal[]> {
  if (!deals.length) return deals
  const contactIds = Array.from(new Set(deals.map(d => d.contact_id).filter(Boolean))) as string[]
  const userIds = Array.from(new Set(deals.map(d => d.owner_member_id).filter(Boolean))) as string[]
  const [contacts, users] = await Promise.all([
    contactIds.length ? db.from('contacts').select('id, name, phone, email').eq('user_id', ownerId).in('id', contactIds) : Promise.resolve({ data: [] as CrmContactRef[] }),
    userIds.length ? db.from('users').select('id, name, email').in('id', userIds) : Promise.resolve({ data: [] as CrmPersonRef[] }),
  ])
  const cMap = new Map(((contacts.data || []) as CrmContactRef[]).map(c => [c.id, c]))
  const uMap = new Map(((users.data || []) as CrmPersonRef[]).map(u => [u.id, { id: u.id, name: u.name || null, email: u.email || null }]))
  return deals.map(d => ({
    ...d, value: Number(d.value),
    contact: d.contact_id ? cMap.get(d.contact_id) || null : null,
    owner_member: d.owner_member_id ? uMap.get(d.owner_member_id) || null : null,
  }))
}

// ── Deals ────────────────────────────────────────────────────────────────────
/** Stage, owner and probability are functions on the row (migration 565). */
const SORT_COLUMNS = {
  position: 'position', created_at: 'created_at', updated_at: 'updated_at', value: 'value', expected_close_date: 'expected_close_date',
  title: 'title', stage: 'stage_place', owner: 'owner_name', probability: 'win_probability',
} as const
export type DealSort = keyof typeof SORT_COLUMNS

export interface DealFilters {
  pipeline_id?: string
  stage_id?: string
  status?: DealStatus | 'all'
  owner_member_id?: string | 'none'
  contact_id?: string
  conversation_id?: string
  q?: string
  created_from?: string
  created_to?: string
  close_from?: string
  close_to?: string
  limit?: number
  offset?: number
  sort?: DealSort
  order?: 'asc' | 'desc'
  // crm/insights-b2b: company, branch filter ('none' = no branch)
  company_id?: string
  branch?: string
}

/** Parses list filters from a query string (unknown / invalid values ignored). */
export function parseDealFilters(q: Record<string, unknown>): DealFilters {
  const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string).trim() : '')
  const f: DealFilters = {}
  if (isUuid(s('pipeline_id'))) f.pipeline_id = s('pipeline_id')
  if (isUuid(s('stage_id'))) f.stage_id = s('stage_id')
  if ((DEAL_STATUSES as readonly string[]).includes(s('status')) || s('status') === 'all') f.status = s('status') as DealFilters['status']
  if (isUuid(s('owner_member_id')) || s('owner_member_id') === 'none') f.owner_member_id = s('owner_member_id')
  if (isUuid(s('contact_id'))) f.contact_id = s('contact_id')
  if (isUuid(s('conversation_id'))) f.conversation_id = s('conversation_id')
  if (s('q')) f.q = s('q').slice(0, 100)
  for (const k of ['created_from', 'created_to', 'close_from', 'close_to'] as const) if (isDay(s(k))) f[k] = s(k)
  const limit = parseInt(s('limit'), 10)
  if (Number.isFinite(limit)) f.limit = Math.min(Math.max(limit, 1), 500)
  const offset = parseInt(s('offset'), 10)
  if (Number.isFinite(offset) && offset >= 0) f.offset = offset
  if (Object.prototype.hasOwnProperty.call(SORT_COLUMNS, s('sort'))) f.sort = s('sort') as DealSort
  if (s('order') === 'asc' || s('order') === 'desc') f.order = s('order') as 'asc' | 'desc'
  if (isUuid(s('company_id'))) f.company_id = s('company_id')
  if (isUuid(s('branch')) || s('branch') === 'none') f.branch = s('branch')
  return f
}

/** The deals a filter names, among those the caller may see. Creation dates are days of the account's time zone (`tz`). */
function filteredDeals(db: Db, ownerId: string, select: string, f: DealFilters, access: RecordAccess | null, tz: string) {
  let q = applyAccess(db.from('crm_deals').select(select, { count: 'exact' }).eq('user_id', ownerId), access || FULL_ACCESS, 'deal')
  if (f.pipeline_id) q = q.eq('pipeline_id', f.pipeline_id)
  if (f.stage_id) q = q.eq('stage_id', f.stage_id)
  if (f.status && f.status !== 'all') q = q.eq('status', f.status)
  if (f.owner_member_id === 'none') q = q.is('owner_member_id', null)
  else if (f.owner_member_id) q = q.eq('owner_member_id', f.owner_member_id)
  if (f.contact_id) q = q.eq('contact_id', f.contact_id)
  if (f.conversation_id) q = q.eq('conversation_id', f.conversation_id)
  if (f.q) q = q.ilike('title', `%${f.q.replace(/[%_\\]/g, m => '\\' + m)}%`)
  if (f.created_from) q = q.gte('created_at', startOfDayUtc(f.created_from, tz))
  if (f.created_to) q = q.lt('created_at', startOfDayUtc(addDays(f.created_to, 1), tz))
  if (f.close_from) q = q.gte('expected_close_date', f.close_from)
  if (f.close_to) q = q.lte('expected_close_date', f.close_to)
  if (f.company_id) q = q.eq('company_id', f.company_id)
  return applyBranch(q, null, f.branch ?? null)
}

export interface DealList {
  deals: CrmDeal[]
  total: number
  /** With `sums`: totals of all deals the filter names, not only of this page. */
  sums?: DealSum[]
  /** With `sums`: the pipeline holds no deal at all, whatever its status. */
  no_deals?: boolean
}

/** `access`: the caller's record access and branches (without it: every deal of the account). */
export async function listDeals(ownerId: string, f: DealFilters, access: RecordAccess | null = null, opts: { sums?: boolean } = {}): Promise<DealList> {
  const db = supabaseAdmin()
  const tz = f.created_from || f.created_to ? await accountTz(db, ownerId) : 'UTC'
  let q = filteredDeals(db, ownerId, '*', f, access, tz)
  const sort = f.sort || 'position'
  q = q.order(SORT_COLUMNS[sort], { ascending: (f.order || (sort === 'position' || sort === 'expected_close_date' ? 'asc' : 'desc')) === 'asc', nullsFirst: false })
  if (sort !== 'created_at') q = q.order('created_at', { ascending: false })
  q = q.order('id')
  const limit = f.limit || 200
  const offset = f.offset || 0
  const { data, count, error } = await q.range(offset, offset + limit - 1)
  if (error && !totalPastEnd(error)) dbFail(error, 'load deals')
  const rows = (data || []) as unknown as CrmDeal[]
  const deals = await attachRefs(db, ownerId, rows)
  const total = count ?? totalPastEnd(error) ?? 0
  if (!opts.sums) return { deals, total }

  // Everything the filter names is on this page: no second look.
  const all = total <= rows.length ? rows
    : await selectAll<CrmDeal>(filteredDeals(db, ownerId, 'id, stage_id, value, currency, probability, status', f, access, tz).order('id')).catch(e => dbFail(e, 'add up deals'))
  const { data: stages, error: stagesErr } = await db.from('crm_stages').select('id, probability').eq('user_id', ownerId)
  if (stagesErr) dbFail(stagesErr, 'load stages')
  let noDeals = false
  if (!total) {
    const any = await filteredDeals(db, ownerId, 'id', { pipeline_id: f.pipeline_id }, access, tz).limit(1)
    if (any.error) dbFail(any.error, 'load deals')
    noDeals = !any.data?.length
  }
  return { deals, total, sums: dealSums(all, (stages || []) as Pick<CrmStage, 'id' | 'probability'>[]), no_deals: noDeals }
}

async function loadDealRow(db: Db, ownerId: string, id: string): Promise<CrmDeal> {
  if (!isUuid(id)) throw new CrmError(404, 'not_found', 'Deal not found')
  const { data, error } = await db.from('crm_deals').select('*').eq('user_id', ownerId).eq('id', id).maybeSingle()
  if (error) dbFail(error, 'load the deal')
  if (!data) throw new CrmError(404, 'not_found', 'Deal not found')
  return data as CrmDeal
}

export async function getDeal(ownerId: string, id: string): Promise<CrmDeal> {
  const db = supabaseAdmin()
  const [d] = await attachRefs(db, ownerId, [await loadDealRow(db, ownerId, id)])
  return d
}

export async function listDealActivities(ownerId: string, dealId: string, limit = 100): Promise<CrmDealActivity[]> {
  const db = supabaseAdmin()
  await loadDealRow(db, ownerId, dealId)
  const { data, error } = await db.from('crm_deal_activities').select('*').eq('user_id', ownerId).eq('deal_id', dealId)
    .order('created_at', { ascending: false }).limit(Math.min(Math.max(limit, 1), 500))
  if (error) dbFail(error, 'load the activity')
  const rows = (data || []) as CrmDealActivity[]
  const actorIds = Array.from(new Set(rows.map(r => r.actor_id).filter(Boolean))) as string[]
  const { data: users } = actorIds.length ? await db.from('users').select('id, name, email').in('id', actorIds) : { data: [] }
  const uMap = new Map(((users || []) as CrmPersonRef[]).map(u => [u.id, u]))
  return rows.map(r => ({ ...r, actor: r.actor_id ? uMap.get(r.actor_id) || null : null }))
}

async function logActivities(db: Db, ownerId: string, dealId: string, actorId: string | null, rows: { type: string; data?: Record<string, unknown>; body?: string | null }[]) {
  if (!rows.length) return
  const { error } = await db.from('crm_deal_activities').insert(rows.map(r => ({
    user_id: ownerId, deal_id: dealId, actor_id: actorId, type: r.type, data: r.data || {}, body: r.body ?? null,
  })))
  if (error) console.error('[crm] activity log failed:', error.message) // never fail the change itself
}

/** Validates references (stage ∈ pipeline, contact / conversation / member of this owner; a newly linked customer must be open to the caller). */
async function resolveRefs(db: Db, ownerId: string, v: { pipeline_id?: string; stage_id?: string; contact_id?: string | null; conversation_id?: string | null; owner_member_id?: string | null }, current?: CrmDeal, access?: RecordAccess | null) {
  const out: { pipeline_id: string; stage_id: string; contact_id?: string | null } = {
    pipeline_id: v.pipeline_id || current?.pipeline_id || '', stage_id: v.stage_id || current?.stage_id || '',
  }
  if (v.stage_id && !v.pipeline_id) {
    const { data: st } = await db.from('crm_stages').select('id, pipeline_id').eq('user_id', ownerId).eq('id', v.stage_id).maybeSingle()
    if (!st) throw invalid([{ field: 'stage_id', code: 'invalid' }])
    out.pipeline_id = st.pipeline_id
  }
  if (!out.pipeline_id) {
    const pipelines = await listPipelines(ownerId)
    const def = pipelines.find(p => p.is_default) || pipelines[0]
    if (!def) throw new CrmError(409, 'conflict', 'No pipeline')
    out.pipeline_id = def.id
  }
  const p = await getPipeline(ownerId, out.pipeline_id).catch(e => { if (e instanceof CrmError && e.code === 'not_found') throw invalid([{ field: 'pipeline_id', code: 'invalid' }]); throw e })
  const stages = p.stages || []
  if (!out.stage_id || !stages.some(s => s.id === out.stage_id)) {
    if (v.stage_id) throw invalid([{ field: 'stage_id', code: 'invalid' }])
    if (!stages.length) throw new CrmError(409, 'conflict', 'This pipeline has no stages')
    out.stage_id = stages[0].id
  }
  if (v.contact_id) {
    const { data: c } = await db.from('contacts').select('id').eq('user_id', ownerId).eq('id', v.contact_id).maybeSingle()
    const hidden = access && v.contact_id !== current?.contact_id && !(await recordVisible(access, 'contact', v.contact_id))
    if (!c || hidden) throw invalid([{ field: 'contact_id', code: 'invalid' }])
  }
  if (v.conversation_id) {
    const { data: conv } = await db.from('conversation_assignments').select('id, contact_id').eq('owner_id', ownerId).eq('id', v.conversation_id).maybeSingle()
    const hidden = access && v.conversation_id !== current?.conversation_id && !(await recordVisible(access, 'conversation', v.conversation_id))
    if (!conv || hidden) throw invalid([{ field: 'conversation_id', code: 'invalid' }])
    if (v.contact_id === undefined && !current?.contact_id) out.contact_id = conv.contact_id
  }
  if (v.owner_member_id && !(await isValidAssignee(db, ownerId, v.owner_member_id))) throw invalid([{ field: 'owner_member_id', code: 'invalid' }])
  return { ...out, pipeline: p }
}

async function bottomPosition(db: Db, ownerId: string, stageId: string): Promise<number> {
  const { data } = await db.from('crm_deals').select('position').eq('user_id', ownerId).eq('stage_id', stageId).order('position', { ascending: false }).limit(1)
  return positionBetween((data?.[0] as { position?: number } | undefined)?.position ?? null, null)
}

/**
 * `opts.access`: who creates it (dashboard / API callers). The branch comes
 * from the customer, else from the creator (trigger set_row_branch, migration 408).
 */
export async function createDeal(ownerId: string, actorId: string | null, body: Record<string, unknown>, opts: { source?: string; access?: RecordAccess } = {}): Promise<CrmDeal> {
  const parsed = validateDealInput(body, false)
  if (!parsed.ok) throw invalid(parsed.errors)
  const v = parsed.values
  await assertOpenDealRoom(ownerId)
  const db = supabaseAdmin()
  const refs = await resolveRefs(db, ownerId, v, undefined, opts.access)
  const row = {
    user_id: ownerId, pipeline_id: refs.pipeline_id, stage_id: refs.stage_id, title: v.title!,
    value: v.value ?? 0, currency: v.currency || refs.pipeline.currency || 'USD',
    probability: v.probability ?? null, expected_close_date: v.expected_close_date ?? null,
    owner_member_id: v.owner_member_id === undefined ? actorId : v.owner_member_id,
    contact_id: v.contact_id ?? refs.contact_id ?? null, conversation_id: v.conversation_id ?? null,
    status: 'open', source: v.source || opts.source || 'manual', notes: v.notes ?? null,
    position: await bottomPosition(db, ownerId, refs.stage_id), created_by: actorId || opts.access?.memberId || null,
  }
  if (row.owner_member_id && row.owner_member_id !== v.owner_member_id && !(await isValidAssignee(db, ownerId, row.owner_member_id))) row.owner_member_id = null
  const { data, error } = await db.from('crm_deals').insert(row).select('*').single()
  if (error) dbFail(error, 'create the deal')
  const deal = data as CrmDeal
  const stage = refs.pipeline.stages?.find(s => s.id === deal.stage_id)
  await logActivities(db, ownerId, deal.id, actorId, [{ type: 'created', data: { stage_id: deal.stage_id, stage_name: stage?.name ?? null, value: Number(deal.value), currency: deal.currency, source: deal.source } }])
  const [full] = await attachRefs(db, ownerId, [deal])
  await emitDeal(ownerId, 'deal.created', full)
  return full
}

/**
 * Update any deal fields, move it (stage_id + optional before_id / after_id for
 * its place in the column), change its status (status: won | lost | open,
 * lost_reason). Writes one activity row per kind of change and fires the
 * deal.stage_changed / deal.won / deal.lost webhooks.
 */
export async function updateDeal(ownerId: string, actorId: string | null, id: string, body: Record<string, unknown>, access: RecordAccess | null = null): Promise<CrmDeal> {
  const parsed = validateDealInput(body, true)
  if (!parsed.ok) throw invalid(parsed.errors)
  const v = parsed.values
  const db = supabaseAdmin()
  const before = await loadDealRow(db, ownerId, id)
  const patch: Record<string, unknown> = {}

  // Status
  let nextStatus: DealStatus | undefined
  if (body.status !== undefined) {
    if (!(DEAL_STATUSES as readonly string[]).includes(String(body.status))) throw invalid([{ field: 'status', code: 'invalid' }])
    nextStatus = body.status as DealStatus
    if (nextStatus !== before.status) {
      if (nextStatus === 'open') await assertOpenDealRoom(ownerId)
      Object.assign(patch, statusChange(nextStatus, v.lost_reason ?? null))
    } else if (nextStatus === 'lost' && v.lost_reason !== undefined) patch.lost_reason = v.lost_reason
  } else if (v.lost_reason !== undefined && before.status === 'lost') patch.lost_reason = v.lost_reason

  // References / move
  const moving = v.pipeline_id !== undefined || v.stage_id !== undefined
  // A deal keeps the owner it has, also one who left the team since.
  const newOwner = v.owner_member_id !== before.owner_member_id ? v.owner_member_id : undefined
  let pipeline: CrmPipeline | null = null
  if (moving || v.contact_id || v.conversation_id || newOwner) {
    const pipelineChanged = v.pipeline_id !== undefined && v.pipeline_id !== before.pipeline_id
    const refs = await resolveRefs(db, ownerId, {
      pipeline_id: v.pipeline_id, stage_id: v.stage_id ?? (pipelineChanged ? undefined : before.stage_id),
      contact_id: v.contact_id, conversation_id: v.conversation_id, owner_member_id: newOwner,
    }, pipelineChanged ? { ...before, stage_id: '' } : before, access)
    pipeline = refs.pipeline
    if (refs.pipeline_id !== before.pipeline_id) patch.pipeline_id = refs.pipeline_id
    if (refs.stage_id !== before.stage_id) { patch.stage_id = refs.stage_id; patch.stage_changed_at = new Date().toISOString() }
    if (refs.contact_id !== undefined && before.contact_id == null) patch.contact_id = refs.contact_id
  }
  // Place in the column (drag & drop): between before_id and after_id.
  const targetStage = (patch.stage_id as string | undefined) || before.stage_id
  if (body.before_id !== undefined || body.after_id !== undefined) {
    const ids = [body.before_id, body.after_id].filter(isUuid) as string[]
    const { data: nb } = ids.length ? await db.from('crm_deals').select('id, position').eq('user_id', ownerId).eq('stage_id', targetStage).in('id', ids) : { data: [] }
    const pos = (x: unknown) => (nb || []).find(r => r.id === x)?.position as number | undefined
    patch.position = positionBetween(pos(body.before_id) ?? null, pos(body.after_id) ?? null)
    if (pos(body.before_id) === undefined && pos(body.after_id) === undefined && patch.stage_id) patch.position = await bottomPosition(db, ownerId, targetStage)
  } else if (patch.stage_id) {
    patch.position = await bottomPosition(db, ownerId, targetStage)
  }

  for (const k of ['title', 'value', 'currency', 'probability', 'expected_close_date', 'owner_member_id', 'conversation_id', 'source', 'notes'] as const) {
    if (v[k] !== undefined) patch[k] = v[k]
  }
  if (v.contact_id !== undefined) patch.contact_id = v.contact_id
  if (!Object.keys(patch).length) return getDeal(ownerId, id)
  patch.updated_at = new Date().toISOString()

  const { data, error } = await db.from('crm_deals').update(patch).eq('id', id).eq('user_id', ownerId).select('*').single()
  if (error) dbFail(error, 'update the deal')
  const after = data as CrmDeal

  if (typeof patch.position === 'number') await renumberIfNeeded(db, ownerId, after.stage_id)

  // Activity + webhooks
  const stageNames = new Map<string, string>()
  const allStages = pipeline?.stages || (await getPipeline(ownerId, after.pipeline_id).catch(() => null))?.stages || []
  for (const s of allStages) stageNames.set(s.id, s.name)
  if (before.stage_id !== after.stage_id && !stageNames.has(before.stage_id)) {
    const { data: old } = await db.from('crm_stages').select('id, name').eq('id', before.stage_id).maybeSingle()
    if (old) stageNames.set(old.id, old.name)
  }
  const drafts = diffDealActivities(before, after, sid => stageNames.get(sid))
  await logActivities(db, ownerId, id, actorId, drafts)

  const [full] = await attachRefs(db, ownerId, [after])
  if (before.stage_id !== after.stage_id) {
    await emitDeal(ownerId, 'deal.stage_changed', full, {
      from_stage: { id: before.stage_id, name: stageNames.get(before.stage_id) ?? null },
      to_stage: { id: after.stage_id, name: stageNames.get(after.stage_id) ?? null },
    })
  }
  if (before.status !== after.status && after.status === 'won') await emitDeal(ownerId, 'deal.won', full)
  // CRM connectors (crm/integrations): sale order / invoice in Odoo, Zoho, Daftra, Qoyod… Never throws.
  if (before.status !== after.status && after.status === 'won') await import('@/lib/integrations/deals-bridge').then(m => m.crmDealWon(ownerId, full)).catch(() => {})
  if (before.status !== after.status && after.status === 'lost') await emitDeal(ownerId, 'deal.lost', full, { lost_reason: after.lost_reason })
  return full
}

async function renumberIfNeeded(db: Db, ownerId: string, stageId: string) {
  const { data } = await db.from('crm_deals').select('id, position').eq('user_id', ownerId).eq('stage_id', stageId).order('position').limit(1000)
  const rows = (data || []) as { id: string; position: number }[]
  if (!needsRenumber(rows.map(r => r.position))) return
  for (let i = 0; i < rows.length; i++) {
    await db.from('crm_deals').update({ position: (i + 1) * 1024 }).eq('id', rows[i].id).eq('user_id', ownerId)
  }
}

export async function deleteDeal(ownerId: string, id: string): Promise<void> {
  const db = supabaseAdmin()
  await loadDealRow(db, ownerId, id)
  const { error } = await db.from('crm_deals').delete().eq('id', id).eq('user_id', ownerId)
  if (error) dbFail(error, 'delete the deal')
}

export async function addDealNote(ownerId: string, actorId: string | null, id: string, text: unknown): Promise<CrmDealActivity> {
  const body = typeof text === 'string' ? text.trim() : ''
  if (!body) throw invalid([{ field: 'body', code: 'required' }])
  if (body.length > 5000) throw invalid([{ field: 'body', code: 'too_long' }])
  const db = supabaseAdmin()
  await loadDealRow(db, ownerId, id)
  const { data, error } = await db.from('crm_deal_activities')
    .insert({ user_id: ownerId, deal_id: id, actor_id: actorId, type: 'note', data: {}, body }).select('*').single()
  if (error) dbFail(error, 'save the note')
  await db.from('crm_deals').update({ updated_at: new Date().toISOString() }).eq('id', id).eq('user_id', ownerId)
  return data as CrmDealActivity
}

/** Deals of one contact (inbox side panel), newest first. */
export async function dealsForContact(ownerId: string, contactId: string, access: RecordAccess | null = null): Promise<CrmDeal[]> {
  if (!isUuid(contactId)) return []
  const { deals } = await listDeals(ownerId, { contact_id: contactId, status: 'all', sort: 'updated_at', order: 'desc', limit: 50 }, access)
  return deals
}

/** Number of deals (any status) per stage or pipeline, keyed by its id; with `viewer` only those the person may see (record access, branches). */
export async function dealCounts(ownerId: string, column: 'stage_id' | 'pipeline_id', ids: string[], viewer: RecordAccess = FULL_ACCESS): Promise<Record<string, number>> {
  const db = supabaseAdmin()
  const out: Record<string, number> = {}
  await runLimited(ids, 50, async id => {
    const q = db.from('crm_deals').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq(column, id)
    const { count, error } = await applyAccess(q, viewer, 'deal')
    if (error) dbFail(error, 'count deals')
    out[id] = count || 0
  })
  return out
}
