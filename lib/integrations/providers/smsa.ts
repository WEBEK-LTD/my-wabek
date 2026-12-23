// SMSA Express eCommerce API (B2C shipments + tracking), apikey header.
// verify: paths/fields against SMSA's current Swagger (ecomapis.smsaexpress.com/swagger).
import type { ConnectorContext, ShipmentStage, ShippingConnector, TrackingResult } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, shipmentStageFromText, str, trackEach } from '../util'
import { keyId } from './_basic'

function base(ctx: ConnectorContext) {
  return (ctx.settings as Record<string, string>).environment === 'sandbox'
    ? 'https://ecomapissandbox.smsaexpress.com'
    : 'https://ecomapis.smsaexpress.com'
}
const headers = (ctx: ConnectorContext) => ({ apikey: str(ctx.credentials.api_key) })

// SMSA scan event codes → stage (verify: code table from SMSA).
const CODES: Record<string, ShipmentStage> = {
  DATA: 'created', PU: 'picked_up', AF: 'in_transit', DF: 'in_transit', OD: 'out_for_delivery',
  DL: 'delivered', CC: 'failed_attempt', UD: 'failed_attempt', RT: 'returned', CN: 'cancelled',
}

function mapTrack(n: string, d: any): TrackingResult { // eslint-disable-line @typescript-eslint/no-explicit-any
  const scans: any[] = d?.Scans || d?.scans || [] // eslint-disable-line @typescript-eslint/no-explicit-any
  const events = scans.map(s => ({
    at: str(s.ScanDateTime || s.scanDateTime),
    stage: CODES[str(s.ScanType || s.scanType).toUpperCase()] || shipmentStageFromText(s.ScanDescription || s.scanDescription),
    description: str(s.ScanDescription || s.scanDescription),
    location: str(s.City || s.city) || undefined,
  })).sort((a, b) => b.at.localeCompare(a.at))
  const last = events[0]
  const delivered = d?.isDelivered === true || last?.stage === 'delivered'
  return {
    trackingNumber: n, stage: delivered ? 'delivered' : last?.stage || 'unknown', description: last?.description || '',
    events, deliveredAt: delivered ? last?.at : undefined,
  }
}

export const connector: ShippingConnector = {
  async verify(ctx) {
    const r = await ctx.http({ url: `${base(ctx)}/api/track/single/0`, headers: headers(ctx) }) // verify
    if (r.status === 401 || r.status === 403) throw new ConnectorError('auth_failed', 'SMSA rejected the API key', r.status)
    if (r.status >= 500) ensureOk(r, 'SMSA login')
    return { accountId: keyId('smsa', ctx.credentials.api_key), accountName: 'SMSA Express' }
  },

  async createShipment(ctx, req) {
    const s = ctx.settings as Record<string, string>
    const body = {
      ConsigneeAddress: {
        ContactName: req.receiver.name, ContactPhoneNumber: req.receiver.phone, Country: str(req.receiver.country || 'SA'),
        City: str(req.receiver.city), AddressLine1: str(req.receiver.line1), AddressLine2: str(req.receiver.line2), District: str(req.receiver.district), PostalCode: str(req.receiver.postalCode),
      },
      ShipperAddress: {
        ContactName: str(req.sender?.name || s.sender_name), ContactPhoneNumber: str(req.sender?.phone || s.sender_phone), Country: str(req.sender?.country || s.sender_country || 'SA'),
        City: str(req.sender?.city || s.sender_city), AddressLine1: str(req.sender?.line1 || s.sender_address),
      },
      OrderNumber: req.reference,
      DeclaredValue: req.declaredValue || req.codAmount || 0,
      CODAmount: req.codAmount || 0,
      Parcels: req.pieces,
      ShipDate: new Date().toISOString(),
      ShipmentCurrency: req.currency || 'SAR',
      WaybillType: 'PDF',
      Weight: req.weightKg,
      WeightUnit: 'KG',
      ContentDescription: str(req.description || req.reference).slice(0, 100),
    }
    const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${base(ctx)}/api/shipment/b2c/new`, headers: headers(ctx), json: body }), 'SMSA create shipment') // eslint-disable-line @typescript-eslint/no-explicit-any
    const awb = str(r.data?.sawb || r.data?.waybills?.[0]?.awb || r.data?.AWB)
    if (!awb) throw new ConnectorError('provider_error', 'SMSA did not return an AWB', r.status, r.text.slice(0, 300))
    return { trackingNumber: awb, trackingUrl: connector.trackingUrl(awb), raw: r.data }
  },

  track(ctx, numbers, until) {
    return trackEach(numbers, until, async n => {
      const r = ensureOk(await ctx.http<any>({ url: `${base(ctx)}/api/track/single/${encodeURIComponent(n)}`, headers: headers(ctx) }), 'SMSA tracking') // eslint-disable-line @typescript-eslint/no-explicit-any
      return mapTrack(n, Array.isArray(r.data) ? r.data[0] : r.data)
    })
  },

  trackingUrl: n => `https://www.smsaexpress.com/trackingdetails?tracknumbers=${encodeURIComponent(n)}`,
}
