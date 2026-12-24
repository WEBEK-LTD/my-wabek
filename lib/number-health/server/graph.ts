// Graph API reads for number health (server only). Uses the number's own
// access token (whatsapp_instances.access_token), like every other Cloud call.
import { GRAPH_BASE_URL } from '@/lib/whatsapp'
import { wellFormedFetch } from '@/lib/well-formed'

export interface PhoneHealth {
  quality_rating: string | null
  messaging_limit_tier: string | null
  status: string | null
  name_status: string | null
  throughput_level: string | null
  verified_name: string | null
  display_phone_number: string | null
}

export class GraphError extends Error {
  constructor(message: string, public status: number, public code?: number) { super(message) }
}

async function get(path: string, token: string): Promise<Record<string, any>> {
  const r = await fetch(`${GRAPH_BASE_URL}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000) })
  const j = await r.json().catch(() => ({})) as Record<string, any>
  if (!r.ok || j.error) throw new GraphError(String(j.error?.message || `HTTP ${r.status}`), r.status, j.error?.code)
  return j
}

const FULL = 'quality_rating,messaging_limit_tier,status,name_status,throughput,verified_name,display_phone_number'
const MINIMAL = 'quality_rating,messaging_limit_tier,display_phone_number'

/**
 * GET /{phone-number-id}?fields=… — falls back to the minimal field set when
 * Meta rejects a field (#100) in the configured Graph version.
 */
export async function fetchPhoneHealth(phoneNumberId: string, token: string): Promise<PhoneHealth> {
  let j: Record<string, any>
  try {
    j = await get(`/${encodeURIComponent(phoneNumberId)}?fields=${FULL}`, token)
  } catch (e) {
    if (e instanceof GraphError && e.code === 100) j = await get(`/${encodeURIComponent(phoneNumberId)}?fields=${MINIMAL}`, token)
    else throw e
  }
  // Meta moved the limit to the business and gave it a new field. Asked on its own: an answer
  // that refuses the field must not cost the rest of the check.
  let limit = j.messaging_limit_tier ?? null
  try {
    const l = await get(`/${encodeURIComponent(phoneNumberId)}?fields=whatsapp_business_manager_messaging_limit`, token)
    const v = l.whatsapp_business_manager_messaging_limit
    limit = (typeof v === 'object' && v ? v.current_limit ?? v.tier : v) || limit
  } catch (e) {
    if (!(e instanceof GraphError)) console.error('[number-health] messaging limit not read:', (e as Error)?.message)
  }
  return {
    quality_rating: j.quality_rating ?? null,
    messaging_limit_tier: limit === null ? null : String(limit),
    status: j.status ?? null,
    name_status: j.name_status ?? null,
    throughput_level: j.throughput?.level ?? null,
    verified_name: j.verified_name ?? null,
    display_phone_number: j.display_phone_number ?? null,
  }
}

/** POST /{waba-id}/message_templates — returns Meta's { id, status, category }. */
export async function createMessageTemplate(wabaId: string, token: string, body: Record<string, unknown>): Promise<{ id?: string; status?: string; category?: string }> {
  const r = await wellFormedFetch(`${GRAPH_BASE_URL}/${encodeURIComponent(wabaId)}/message_templates`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  const j = await r.json().catch(() => ({})) as Record<string, any>
  if (!r.ok || j.error) {
    const detail = j.error?.error_user_msg || j.error?.message || `HTTP ${r.status}`
    throw new GraphError(String(detail), r.status, j.error?.code)
  }
  return { id: j.id, status: j.status, category: j.category }
}
