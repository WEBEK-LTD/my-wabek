// CRM journeys — adapters to areas built in parallel (wave B). Each is a no-op /
// fallback until that area is connected; lib/journeys/wire.ts (loaded by
// lib/journeys/server.ts) calls setJourneyAdapter for the connected ones:
// channel.email / sms / instagram and automation.sequence. ai.agent stays
// unavailable (no hand-off entry in lib/ai-crm).
//
//   channel.email / channel.sms / channel.instagram  ← crm/channels   (send on another channel)
//   automation.sequence                              ← crm/automation (enroll in a sequence)
//   ai.agent                                         ← crm/ai         (hand the conversation to the AI sales agent)
//   forms.submitted                                  → crm/onboarding web forms call fireJourneyEvent({ type: 'form_submitted' })
//
// An adapter returns { ok: true } when it did the work, { ok: false, reason:
// 'unavailable' } when the area is not connected (the step is skipped and
// logged), or { ok: false, reason: 'failed', error } on errors.
import type { ContactSnap, NodeConfig } from './types'

export type AdapterResult = { ok: true; detail?: Record<string, unknown> } | { ok: false; reason: 'unavailable' | 'failed'; error?: string }

export interface AdapterCall {
  userId: string
  journeyId: string | null
  enrolmentId: string | null
  /** The journey step (node id) running the adapter — per-step email tracking (crm/gaps). */
  nodeId?: string | null
  contact: ContactSnap
  config: NodeConfig
  /** Sandbox runs never call adapters; this is always false here (kept for adapters that log). */
  test?: boolean
}

type AdapterFn = (call: AdapterCall) => Promise<AdapterResult>

const unavailable: AdapterFn = async () => ({ ok: false, reason: 'unavailable' })

const ADAPTERS: Record<string, AdapterFn> = {
  'channel.email': unavailable,
  'channel.sms': unavailable,
  'channel.instagram': unavailable,
  'automation.sequence': unavailable,
  'ai.agent': unavailable,
}
const CONNECTED = new Set<string>()

/** Connect an adapter (called by the other area's module at integration). */
export function setJourneyAdapter(name: string, fn: AdapterFn): void {
  ADAPTERS[name] = fn
  CONNECTED.add(name)
}

export function runAdapter(name: string, call: AdapterCall): Promise<AdapterResult> {
  return (ADAPTERS[name] || unavailable)(call)
}

/** Adapter names that are connected on this server (the builder flags the others). */
export function availableAdapters(): Set<string> {
  return new Set(CONNECTED)
}
