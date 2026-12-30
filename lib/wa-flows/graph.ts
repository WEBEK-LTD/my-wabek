// Graph API calls for WhatsApp Flows (server only). Same style as
// lib/number-health/server/graph.ts (GraphError, the number's own token, the
// app-wide Graph version from lib/whatsapp.ts).
import { GRAPH_BASE_URL, metaRecipient } from '@/lib/whatsapp'
import { GraphError } from '@/lib/number-health/server/graph'
import { wellFormedFetch } from '@/lib/well-formed'
export { GraphError }

type J = Record<string, any>

async function call(method: 'GET' | 'POST', path: string, token: string, body?: J | FormData, timeoutMs = 15000): Promise<J> {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData
  const r = await wellFormedFetch(`${GRAPH_BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (isForm ? body as FormData : JSON.stringify(body)) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  })
  const j = await r.json().catch(() => ({})) as J
  if (!r.ok || j.error) {
    const detail = j.error?.error_user_msg || j.error?.message || `HTTP ${r.status}`
    const err = new GraphError(String(detail), r.status, j.error?.code)
    ;(err as GraphError & { validationErrors?: unknown }).validationErrors = j.error?.error_data?.details ?? j.validation_errors
    throw err
  }
  return j
}

export interface MetaValidationError { error?: string; error_type?: string; message?: string; line_start?: number; line_end?: number; column_start?: number; column_end?: number; pointers?: unknown[] }

export const META_CATEGORY: Record<'booking' | 'quote', string> = {
  booking: 'APPOINTMENT_BOOKING',
  quote: 'LEAD_GENERATION', // verify: closest category for a quote request
}

/** POST /{waba-id}/flows — creates a DRAFT flow; returns its id. */
export async function createFlow(wabaId: string, token: string, p: { name: string; category: string; endpointUri?: string | null }): Promise<string> {
  const j = await call('POST', `/${encodeURIComponent(wabaId)}/flows`, token, {
    name: p.name.slice(0, 200),
    categories: [p.category],
    ...(p.endpointUri ? { endpoint_uri: p.endpointUri } : {}), // verify: endpoint_uri accepted on create (v19.0+)
  })
  if (!j.id) throw new GraphError('Meta did not return a flow id', 502)
  return String(j.id)
}

/** POST /{flow-id} — metadata update (endpoint URI, connected Meta app). */
export async function updateFlowMetadata(flowId: string, token: string, p: { endpointUri?: string; applicationId?: string }): Promise<void> {
  const body: J = {}
  if (p.endpointUri) body.endpoint_uri = p.endpointUri
  if (p.applicationId) body.application_id = p.applicationId // verify: field name for connecting the Meta app to an endpoint flow
  if (Object.keys(body).length) await call('POST', `/${encodeURIComponent(flowId)}`, token, body)
}

/** POST /{flow-id}/assets — uploads flow.json; returns Meta's validation errors (empty = valid). */
export async function uploadFlowJson(flowId: string, token: string, json: unknown): Promise<MetaValidationError[]> {
  const fd = new FormData()
  fd.append('file', new Blob([JSON.stringify(json)], { type: 'application/json' }), 'flow.json')
  fd.append('name', 'flow.json')
  fd.append('asset_type', 'FLOW_JSON')
  const j = await call('POST', `/${encodeURIComponent(flowId)}/assets`, token, fd, 30000)
  return Array.isArray(j.validation_errors) ? j.validation_errors : []
}

export async function publishFlow(flowId: string, token: string): Promise<void> {
  await call('POST', `/${encodeURIComponent(flowId)}/publish`, token)
}

export async function deprecateFlow(flowId: string, token: string): Promise<void> {
  await call('POST', `/${encodeURIComponent(flowId)}/deprecate`, token)
}

/** GET /{flow-id}?fields=… — Meta status: DRAFT | PUBLISHED | DEPRECATED | BLOCKED | THROTTLED. */
export async function getFlowStatus(flowId: string, token: string): Promise<{ status: string | null; validation_errors: MetaValidationError[] }> {
  const j = await call('GET', `/${encodeURIComponent(flowId)}?fields=id,name,status,validation_errors`, token)
  return { status: typeof j.status === 'string' ? j.status : null, validation_errors: Array.isArray(j.validation_errors) ? j.validation_errors : [] }
}

/** POST /{phone-number-id}/whatsapp_business_encryption — the business public key for endpoint flows. */
export async function uploadBusinessPublicKey(phoneNumberId: string, token: string, publicKeyPem: string): Promise<void> {
  const fd = new FormData()
  fd.append('business_public_key', publicKeyPem)
  await call('POST', `/${encodeURIComponent(phoneNumberId)}/whatsapp_business_encryption`, token, fd)
}

/** GET /{phone-number-id}/whatsapp_business_encryption — the key Meta has now. */
export async function getBusinessPublicKey(phoneNumberId: string, token: string): Promise<{ key: string | null; status: string | null }> {
  const j = await call('GET', `/${encodeURIComponent(phoneNumberId)}/whatsapp_business_encryption`, token)
  const d = Array.isArray(j.data) ? j.data[0] : j
  return { key: d?.business_public_key ?? null, status: d?.business_public_key_signature_status ?? null }
}

export interface FlowMessage {
  to: string
  flowId: string
  flowToken: string
  header?: string | null
  body: string
  cta: string
  action: 'navigate' | 'data_exchange'
  screen?: string
  data?: Record<string, unknown>
}

/** The interactive "flow" message body (pure — exported for the tests). */
export function flowMessagePayload(m: FlowMessage): J {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    ...metaRecipient(m.to),
    type: 'interactive',
    interactive: {
      type: 'flow',
      ...(m.header ? { header: { type: 'text', text: m.header.slice(0, 60) } } : {}),
      body: { text: m.body.slice(0, 1024) },
      action: {
        name: 'flow',
        parameters: {
          flow_message_version: '3',
          flow_token: m.flowToken,
          flow_id: m.flowId,
          flow_cta: m.cta.slice(0, 30),
          flow_action: m.action,
          ...(m.action === 'navigate'
            ? { flow_action_payload: { screen: m.screen, ...(m.data && Object.keys(m.data).length ? { data: m.data } : {}) } } // verify: initial data for the first screen
            : {}),
        },
      },
    },
  }
}

/** POST /{phone-number-id}/messages with the flow message; returns the wamid. */
export async function sendFlowMessage(phoneNumberId: string, token: string, m: FlowMessage): Promise<string | null> {
  const j = await call('POST', `/${encodeURIComponent(phoneNumberId)}/messages`, token, flowMessagePayload(m))
  return j.messages?.[0]?.id ?? null
}
