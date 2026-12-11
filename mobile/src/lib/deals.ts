// Deals & pipelines (web API: pages/api/crm/deals/*, pages/api/crm/pipelines/*; rules: lib/crm/deals.ts).

export type DealStatus = 'open' | 'won' | 'lost'
export const DEAL_STATUSES: DealStatus[] = ['open', 'won', 'lost']

export interface Stage { id: string; pipeline_id: string; name: string; position: number; color: string; probability: number; deal_count?: number }
export interface Pipeline { id: string; name: string; currency: string; is_default: boolean; position: number; stages?: Stage[] }
export interface PersonRef { id: string; name: string | null; email?: string | null }

export interface Deal {
  id: string
  pipeline_id: string
  stage_id: string
  title: string
  value: number
  currency: string
  probability: number | null
  expected_close_date: string | null
  owner_member_id: string | null
  contact_id: string | null
  conversation_id: string | null
  status: DealStatus
  lost_reason: string | null
  source: string
  notes: string | null
  position: number
  stage_changed_at: string
  closed_at: string | null
  created_at: string
  updated_at: string
  contact?: { id: string; name: string | null; phone: string | null } | null
  owner_member?: PersonRef | null
}

export interface DealActivity {
  id: string
  type: string
  data: Record<string, unknown>
  body: string | null
  created_at: string
  actor?: PersonRef | null
}

export const STATUS_TONE: Record<DealStatus, 'brand' | 'success' | 'danger'> = { open: 'brand', won: 'success', lost: 'danger' }

/** The pipeline to show first: the remembered one, else the default, else the first. */
export function pickPipeline(pipelines: Pipeline[], preferred?: string | null): Pipeline | null {
  if (!pipelines.length) return null
  return pipelines.find(p => p.id === preferred) || pipelines.find(p => p.is_default) || pipelines[0]
}

/** Deals grouped by stage (in stage order), each column sorted by its position on the board. */
export function bucketByStage(deals: Deal[], stages: Stage[]): Record<string, Deal[]> {
  const out: Record<string, Deal[]> = {}
  for (const s of stages) out[s.id] = []
  for (const d of deals) if (out[d.stage_id]) out[d.stage_id].push(d)
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.position - b.position || b.created_at.localeCompare(a.created_at))
  return out
}

/** Win probability that applies to a deal (its own, else its stage's). */
export const dealProbability = (d: Deal, stage?: Stage | null) => (d.probability ?? stage?.probability ?? 0)

/** Value weighted by win probability. */
export const weighted = (d: Deal, stage?: Stage | null) => Math.round(((Number(d.value) || 0) * dealProbability(d, stage)) / 100 * 100) / 100

/** 0-based place of a stage in its pipeline, and how far along the pipeline it is (0..1). */
export function stageProgress(stages: Stage[], stageId: string): { index: number; ratio: number } {
  const i = stages.findIndex(s => s.id === stageId)
  if (i < 0 || !stages.length) return { index: -1, ratio: 0 }
  return { index: i, ratio: (i + 1) / stages.length }
}

export type CloseState = 'overdue' | 'soon' | 'later' | null

/** Expected close date compared with today (local): past, within 7 days, later. */
export function closeState(date: string | null | undefined, now: Date = new Date()): CloseState {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const [y, m, d] = date.split('-').map(Number)
  const day = new Date(y, m - 1, d).getTime()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (day < today) return 'overdue'
  if (day - today <= 7 * 86400000) return 'soon'
  return 'later'
}

/** Date-only string (YYYY-MM-DD) as a local Date at noon (safe for formatting). */
export const dateOnly = (s: string) => new Date(`${s}T12:00:00`)

/** Parses a typed amount ("1,250.5", Arabic-Indic digits) into a number ≥ 0, or null. */
export function parseAmount(input: string): number | null {
  const ascii = input.replace(/[\u0660-\u0669]/g, c => String(c.charCodeAt(0) - 0x0660)).replace(/[\u066C,\s]/g, '').replace('\u066B', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(ascii)) return null
  const n = Number(ascii)
  return Number.isFinite(n) && n >= 0 ? n : null
}
