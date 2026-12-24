// Bosta (Egypt / KSA) deliveries API v2. Authorization header = the API key.
// Docs: https://docs.bosta.co
import type { InboundEvent, ShipmentStage, ShippingConnector, TrackingResult } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, parseJson, shipmentStageFromText, str, trackEach } from '../util'
import { keyId } from './_basic'

const BASE = 'https://app.bosta.co/api/v2'

// Bosta delivery state codes → stage. verify: against docs "Delivery states".
export const BOSTA_STATES: Record<number, ShipmentStage> = {
  10: 'created', 11: 'created', 20: 'picked_up', 21: 'picked_up', 24: 'in_transit', 25: 'in_transit',
  30: 'in_transit', 41: 'out_for_delivery', 45: 'delivered', 46: 'returned', 47: 'failed_attempt',
  48: 'cancelled', 49: 'cancelled', 60: 'returned', 100: 'failed_attempt', 101: 'failed_attempt', 102: 'failed_attempt', 103: 'cancelled', 105: 'failed_attempt',
}

export function bostaStage(state: unknown, text?: unknown): ShipmentStage {
  const code = typeof state === 'object' && state ? Number((state as { code?: unknown }).code) : Number(state)
  return BOSTA_STATES[code] || shipmentStageFromText(text ?? (state as { value?: unknown })?.value)
}

function mapDelivery(n: string, d: any): TrackingResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  const log: any[] = d?.TransitEvents || d?.timeline || d?.history || [] // eslint-disable-line @typescript-eslint/no-explicit-any
  const events = log.map(e => ({
    at: str(e.timestamp || e.date || e.time),
    stage: bostaStage(e.state ?? e.code, e.value || e.state),
    description: str(e.value || e.state?.value || e.state),
    location: str(e.hub || e.location) || undefined,
  })).sort((a, b) => b.at.localeCompare(a.at))
  const stage = bostaStage(d?.state, d?.state?.value)
  return {
    trackingNumber: n, stage: stage !== 'unknown' ? stage : events[0]?.stage || 'unknown',
    description: str(d?.state?.value) || events[0]?.description || '',
    events, deliveredAt: stage === 'delivered' ? str(d?.state?.delivering?.time || d?.updatedAt) || undefined : undefined,
  }
}

export const connector: ShippingConnector = {
  async verify(ctx) {
    const r = await ctx.http<any>({ url: `${BASE}/deliveries`, headers: { Authorization: str(ctx.credentials.api_key) }, query: { pageNumber: 1, pageLimit: 1 } }) // eslint-disable-line @typescript-eslint/no-explicit-any
    if (r.status === 401 || r.status === 403) throw new ConnectorError('auth_failed', 'Bosta rejected the API key', r.status)
    ensureOk(r, 'Bosta login')
    return { accountId: keyId('bosta', ctx.credentials.api_key), accountName: 'Bosta' }
  },

  async createShipment(ctx, req) {
    const s = ctx.settings as Record<string, string>
    const [firstName, ...rest] = str(req.receiver.name).split(/\s+/)
    const body: Record<string, unknown> = {
      type: 10, // SEND
      specs: { packageType: 'Parcel', size: 'SMALL', packageDetails: { itemsCount: req.pieces, description: str(req.description || req.reference).slice(0, 100) }, weight: req.weightKg },
      notes: str(req.description),
      cod: req.codAmount || 0,
      dropOffAddress: {
        city: str(req.receiver.city || s.pickup_city), zone: str(req.receiver.region), district: str(req.receiver.district),
        firstLine: str(req.receiver.line1), secondLine: str(req.receiver.line2),
      },
      receiver: { firstName: firstName || 'Customer', lastName: rest.join(' ') || '-', phone: str(req.receiver.phone), email: str(req.receiver.email) || undefined },
      businessReference: req.reference,
    }
    if (s.webhook_url) body.webhookUrl = s.webhook_url
    const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${BASE}/deliveries`, headers: { Authorization: str(ctx.credentials.api_key) }, query: { apiVersion: 1 }, json: body }), 'Bosta create delivery') // eslint-disable-line @typescript-eslint/no-explicit-any
    const d = r.data?.data || r.data
    const tn = str(d?.trackingNumber)
    if (!tn) throw new ConnectorError('provider_error', 'Bosta did not return a tracking number', r.status, r.text.slice(0, 300))
    return { trackingNumber: tn, trackingUrl: connector.trackingUrl(tn), raw: d }
  },

  track(ctx, numbers, until) {
    return trackEach(numbers, until, async n => {
      const r = ensureOk(await ctx.http<any>({ url: `${BASE}/deliveries/business/${encodeURIComponent(n)}`, headers: { Authorization: str(ctx.credentials.api_key) } }), 'Bosta tracking') // eslint-disable-line @typescript-eslint/no-explicit-any
      return mapDelivery(n, r.data?.data || r.data)
    })
  },

  trackingUrl: n => `https://bosta.co/tracking-shipments?shipment-number=${encodeURIComponent(n)}`,

  /** Delivery webhook (the delivery's webhookUrl): { _id, trackingNumber, state, type, timeStamp, … }. */
  parseWebhook(input): InboundEvent[] {
    const b = parseJson(input.rawBody)
    const tn = str(b?.trackingNumber)
    if (!tn) return [{ kind: 'ignored', reason: 'no trackingNumber' }]
    const stage = bostaStage(b.state, b.state?.value || b.stateValue)
    const at = b.timeStamp ? new Date(Number(b.timeStamp) || b.timeStamp).toISOString() : new Date().toISOString()
    const description = str(b.state?.value || b.stateValue || b.state)
    return [{ kind: 'shipment.update', tracking: { trackingNumber: tn, stage, description, events: [{ at, stage, description }], deliveredAt: stage === 'delivered' ? at : undefined } }]
  },
}
