// CRM journeys — data access shared by the dashboard API and the public API v1.
import { graphSummary, sanitizeGraph, triggerNode, validateGraph, type GraphFacts } from './graph'
import { availableAdapters } from './adapters'
import { sendingNumber } from './effects'
import { startState } from './entry'
import type { JourneyRow } from './runtime'
import { underLimit, type JourneyAccess } from './plan'
import { check, HttpError, isUuid, normalizeJourneySettings, str, type DB } from './server'
import { templateGraph, JOURNEY_TEMPLATES, type JourneyTemplate } from './templates'
import type { JGraph } from './types'

export const JOURNEY_LIST_COLS = 'id, name, description, status, template, published_version, trigger_type, enrolled_total, converted_total, draft_updated_at, created_at, updated_at, draft_graph'

export async function listJourneys(db: DB, userId: string) {
  const rows = check(await db.from('journeys').select(JOURNEY_LIST_COLS).eq('user_id', userId).neq('status', 'archived').order('updated_at', { ascending: false }).limit(200)) as Array<Record<string, unknown>>
  const ids = rows.map(r => r.id as string)
  const active: Record<string, number> = {}
  if (ids.length) {
    const { data } = await db.from('journey_enrolments').select('journey_id').in('journey_id', ids).in('status', ['active', 'waiting']).limit(10000)
    for (const r of data || []) active[r.journey_id as string] = (active[r.journey_id as string] || 0) + 1
  }
  return rows.map(({ draft_graph, ...r }) => ({ ...r, active_count: active[r.id as string] || 0, summary: graphSummary((draft_graph as JGraph) || { nodes: [], edges: [] }) }))
}

export async function createJourney(db: DB, userId: string, actorId: string, body: Record<string, unknown>, lang: string) {
  const name = str(body.name, 120)
  if (!name) throw new HttpError(400, 'invalid_fields', 'Name is required', { fields: ['name'] })
  const template = (JOURNEY_TEMPLATES as readonly string[]).includes(String(body.template)) ? (body.template as JourneyTemplate) : null
  const graph = template ? templateGraph(template, lang, { official: (await sendingNumber(db, userId)).official }) : templateGraph('blank', lang)
  const row = check(await db.from('journeys').insert({
    user_id: userId, name, description: str(body.description, 1000) || null, template, draft_graph: graph, created_by: actorId,
    settings: normalizeJourneySettings({}),
  }).select('id').single()) as { id: string }
  return row
}

export async function getJourney(db: DB, userId: string, id: string) {
  const j = check(await db.from('journeys').select('*').eq('id', id).eq('user_id', userId).maybeSingle()) as Record<string, unknown> | null
  if (!j) throw new HttpError(404, 'not_found', 'Journey not found')
  return j
}

/** The account's side of the publish check (lib/journeys/graph validateGraph). */
export async function graphFacts(db: DB, userId: string, graph: JGraph): Promise<GraphFacts & { official: boolean; templates: boolean }> {
  const ids = (type: string, key: string) => Array.from(new Set(graph.nodes.filter(n => n.type === type).map(n => n.config[key]).filter(isUuid))) as string[]
  const stageIds = [...ids('trigger.deal_stage', 'stage_id'), ...ids('act.create_deal', 'stage_id')]
  const off = async (table: string, list: string[]) => (list.length
    ? (check(await db.from(table).select('id').eq('user_id', userId).eq('is_active', false).in('id', list)) as Array<{ id: string }>).map(r => r.id) : [])
  const [sending, stages, sequences, flows] = await Promise.all([
    sendingNumber(db, userId),
    stageIds.length ? db.from('crm_stages').select('id, pipeline_id').eq('user_id', userId).in('id', stageIds).then(check) as Promise<Array<{ id: string; pipeline_id: string }>> : [],
    off('crm_sequences', ids('act.sequence', 'sequence_id')),
    off('automation_flows', ids('act.run_flow', 'flow_id')),
  ])
  return {
    ...sending, availableAdapters: availableAdapters(), paused: new Set([...sequences, ...flows]),
    stages: new Map(stages.map(s => [s.id, s.pipeline_id])),
  }
}

export async function saveDraft(db: DB, userId: string, id: string, body: Record<string, unknown>) {
  const j = await getJourney(db, userId, id)
  if (j.status === 'archived') throw new HttpError(409, 'archived', 'This journey is archived')
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if ('name' in body) { const n = str(body.name, 120); if (!n) throw new HttpError(400, 'invalid_fields', 'Name is required', { fields: ['name'] }); patch.name = n }
  if ('description' in body) patch.description = str(body.description, 1000) || null
  if ('graph' in body) {
    const g = sanitizeGraph(body.graph)
    if (!g) throw new HttpError(400, 'invalid_graph', 'The journey could not be read')
    patch.draft_graph = g
    patch.draft_updated_at = new Date().toISOString()
  }
  if ('settings' in body) patch.settings = { ...((j.settings as Record<string, unknown>) || {}), ...normalizeJourneySettings(body.settings) }
  check(await db.from('journeys').update(patch).eq('id', id).eq('user_id', userId))
  return getJourney(db, userId, id)
}

async function assertJourneyRoom(db: DB, userId: string, access: JourneyAccess, exceptId: string) {
  const { count } = await db.from('journeys').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'active').neq('id', exceptId)
  if (!underLimit(access.maxJourneys, count || 0)) throw new HttpError(403, 'plan_limit', 'You have reached your plan’s limit of active journeys', { limit: access.maxJourneys })
}

/** Contacts who are there already are marked for this long before a journey goes live; the runner does the rest. */
const MARK_MS = 8000

/** Publish the draft as a new version and make the journey active. */
export async function publishJourney(db: DB, userId: string, actorId: string, id: string, access: JourneyAccess, note?: string) {
  const j = await getJourney(db, userId, id)
  if (j.status === 'archived') throw new HttpError(409, 'archived', 'This journey is archived')
  const graph = sanitizeGraph(j.draft_graph)
  if (!graph) throw new HttpError(400, 'invalid_graph', 'The journey could not be read')
  const v = validateGraph(graph, await graphFacts(db, userId, graph))
  if (v.errors.length) throw new HttpError(422, 'graph_errors', 'Fix the highlighted steps before publishing', { errors: v.errors })
  await assertJourneyRoom(db, userId, access, id)
  const trig = triggerNode(graph)!
  const version = (Number(j.published_version) || 0) + 1
  const { state, changed } = await startState(db, j as unknown as JourneyRow, trig, version, Date.now() + MARK_MS)
  check(await db.from('journey_versions').insert({
    journey_id: id, user_id: userId, version, graph, trigger_type: trig.type, trigger_config: trig.config, note: str(note, 300) || null, published_by: actorId,
  }))
  const now = new Date().toISOString()
  const settings = { ...((j.settings as Record<string, unknown>) || {}) }
  if (changed) delete settings._baseline_done
  check(await db.from('journeys').update({
    published_version: version, status: 'active', trigger_type: trig.type, trigger_config: trig.config, settings,
    trigger_state: state, trigger_cursor: null, updated_at: now,
  }).eq('id', id).eq('user_id', userId))
  // What the old start step still had in the queue does not start the new one.
  if (changed) check(await db.from('journey_entries').delete().eq('journey_id', id).is('done_at', null).lt('created_at', now))
  return { version, warnings: v.warnings }
}

export async function setJourneyStatus(db: DB, userId: string, id: string, status: unknown, access: JourneyAccess) {
  const j = await getJourney(db, userId, id)
  if (!['active', 'paused', 'archived'].includes(String(status))) throw new HttpError(400, 'invalid_fields', 'Unknown status', { fields: ['status'] })
  const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() }
  if (status === 'active') {
    if (!j.published_version) throw new HttpError(409, 'not_published', 'Publish the journey first')
    await assertJourneyRoom(db, userId, access, id)
    // Whoever entered the segment during the pause does not start now.
    if (j.status !== 'active') {
      const row = j as unknown as JourneyRow
      patch.trigger_state = (await startState(db, row, { type: row.trigger_type || '', config: row.trigger_config || {} }, row.published_version, Date.now() + MARK_MS)).state
    }
  }
  check(await db.from('journeys').update(patch).eq('id', id).eq('user_id', userId))
  if (status === 'archived') {
    check(await db.from('journey_enrolments').update({ status: 'cancelled', finished_at: new Date().toISOString(), last_error: 'journey_archived' })
      .eq('journey_id', id).in('status', ['active', 'waiting']))
    check(await db.from('journey_entries').delete().eq('journey_id', id).is('done_at', null))
  }
  return { status }
}

/** Per-node stats of one version: entered / converted / exited / failed + waiting now. */
export async function journeyStats(db: DB, userId: string, id: string, version: number) {
  const rows = check(await db.from('journey_node_stats').select('node_id, entered, converted, exited, failed').eq('journey_id', id).eq('user_id', userId).eq('version', version)) as Array<Record<string, unknown>>
  const nodes: Record<string, { entered: number; converted: number; exited: number; failed: number; waiting: number }> = {}
  for (const r of rows) nodes[r.node_id as string] = { entered: Number(r.entered) || 0, converted: Number(r.converted) || 0, exited: Number(r.exited) || 0, failed: Number(r.failed) || 0, waiting: 0 }
  const { data: waiting } = await db.from('journey_enrolments').select('current_node').eq('journey_id', id).eq('version', version).eq('status', 'waiting').limit(20000)
  for (const w of waiting || []) {
    const k = w.current_node as string
    nodes[k] = nodes[k] || { entered: 0, converted: 0, exited: 0, failed: 0, waiting: 0 }
    nodes[k].waiting++
  }
  const totals: Record<string, number> = {}
  const { data: byStatus } = await db.from('journey_enrolments').select('status').eq('journey_id', id).eq('version', version).limit(50000)
  for (const r of byStatus || []) totals[r.status as string] = (totals[r.status as string] || 0) + 1
  // Email steps: sent / opened / clicked (email_mkt_single_sends, migration 335; {} before it).
  const { journeyEmailStepStats } = await import('@/lib/email-marketing/server')
  const email = await journeyEmailStepStats(db, userId, id, version)
  return { version, nodes, totals, email }
}
