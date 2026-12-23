// Sandbox (#125) — loading a target and running a simulation (server only, read-only:
// the database is only read; nothing is sent).
import { templatesWork } from './effects'
import { sanitizeGraph } from './graph'
import { checkAssertions, simulateAutomation, simulateChatbot, simulateJourney, type Assertion, type ScriptStep, type SimContact, type SimResult } from './sandbox'
import { HttpError, check, loadAccountSettings, type DB } from './server'
import { loadSettings as loadSendQuality } from '@/lib/number-health/server/settings'
import type { JGraph } from './types'

export type TargetType = 'journey' | 'automation' | 'chatbot'
export const TARGET_TYPES: TargetType[] = ['journey', 'automation', 'chatbot']

export interface LoadedTarget {
  type: TargetType
  id: string
  name: string
  journeyGraph?: JGraph
  flow?: Record<string, unknown>
}

/** A journey (its draft, or a published version), an automation flow or a chatbot of this account. */
export async function loadTarget(db: DB, userId: string, type: TargetType, id: string, version?: number | null): Promise<LoadedTarget> {
  if (type === 'journey') {
    const j = check(await db.from('journeys').select('id, name, draft_graph').eq('id', id).eq('user_id', userId).maybeSingle()) as Record<string, unknown> | null
    if (!j) throw new HttpError(404, 'not_found', 'Journey not found')
    let graph = sanitizeGraph(j.draft_graph)
    if (version) {
      const v = check(await db.from('journey_versions').select('graph').eq('journey_id', id).eq('version', version).maybeSingle()) as { graph?: unknown } | null
      if (!v) throw new HttpError(404, 'not_found', 'Version not found')
      graph = sanitizeGraph(v.graph)
    }
    if (!graph) throw new HttpError(400, 'invalid_graph', 'The journey could not be read')
    return { type, id, name: String(j.name), journeyGraph: graph }
  }
  const table = type === 'automation' ? 'automation_flows' : 'chatbot_flows'
  const { data, error } = await db.from(table).select('*').eq('id', id).eq('user_id', userId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!data) throw new HttpError(404, 'not_found', 'Flow not found')
  return { type, id, name: String(data.name || ''), flow: data as Record<string, unknown> }
}

export async function runSimulation(db: DB, userId: string, target: LoadedTarget, contact: SimContact, script: ScriptStep[], opts: { useRules: boolean; startAt?: number; triggerVars?: Record<string, unknown> }): Promise<SimResult> {
  const startAt = opts.startAt && Number.isFinite(opts.startAt) ? opts.startAt : Date.now()
  if (target.type === 'journey') {
    const g = target.journeyGraph!
    const productIds = g.nodes.flatMap(n => (n.type === 'act.wa_products' && Array.isArray(n.config.product_ids) ? (n.config.product_ids as string[]) : []))
    const products: Record<string, string> = {}
    if (productIds.length) {
      const { data } = await db.from('commerce_products').select('id, name').eq('user_id', userId).in('id', productIds.slice(0, 50))
      for (const p of data || []) products[p.id as string] = p.name as string
    }
    let account = null, rules = null
    if (opts.useRules) {
      account = await loadAccountSettings(db, userId).catch(() => null)
      const sq = await loadSendQuality(userId).catch(() => null)
      rules = sq?.rules_enabled ? sq.rules : null
    }
    const templates = g.nodes.some(n => n.type === 'act.wa_template') ? await templatesWork(db, userId) : undefined
    return simulateJourney(g, contact, script, { startAt, account, rules, products, templates, triggerVars: opts.triggerVars })
  }
  if (target.type === 'automation') return simulateAutomation(target.flow as Record<string, unknown>, contact, script, { startAt })
  return simulateChatbot(target.flow as Record<string, unknown>, contact, script, { startAt })
}

/** Steps of the target for the trace (id, type, label / text). */
export function targetNodes(target: LoadedTarget): Array<{ id: string; type: string; label: string }> {
  if (target.type === 'journey') return target.journeyGraph!.nodes.map(n => ({ id: n.id, type: n.type, label: n.label || '' }))
  const nodes = (Array.isArray(target.flow?.nodes) ? target.flow!.nodes : []) as Array<{ id?: string; type: string; data?: Record<string, unknown> }>
  return nodes.slice(0, 200).map((n, i) => ({
    id: n.id || `#${i + 1}`, type: n.type,
    label: String(n.data?.label || n.data?.text || n.data?.question || n.data?.message || n.data?.tag || '').slice(0, 80),
  }))
}

export { checkAssertions }
export type { Assertion }
