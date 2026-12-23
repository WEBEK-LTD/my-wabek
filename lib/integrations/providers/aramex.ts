// Aramex Shipping Services API v2 (JSON endpoints of the WCF services).
// Docs: https://www.aramex.com/solutions-services/developers-solutions-center
import type { ConnectorContext, ShipmentRequest, ShipmentStage, ShippingConnector, TrackingResult } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, shipmentStageFromText, str } from '../util'

const BASE = 'https://ws.aramex.net/ShippingAPI.V2'
const SHIPPING = `${BASE}/Shipping/Service_1_0.svc/json`
const TRACKING = `${BASE}/Tracking/Service_1_0.svc/json`

export function clientInfo(ctx: ConnectorContext) {
  const s = ctx.settings as Record<string, string>
  return {
    UserName: str(s.username),
    Password: str(ctx.credentials.password),
    Version: 'v1.0',
    AccountNumber: str(s.account_number),
    AccountPin: str(ctx.credentials.account_pin),
    AccountEntity: str(s.account_entity).toUpperCase(),
    AccountCountryCode: str(s.account_country).toUpperCase(),
    Source: 24,
  }
}

// Aramex update codes (SH…) → stage. verify: list from the Aramex tracking code table.
const CODES: Record<string, ShipmentStage> = {
  SH014: 'created', SH012: 'picked_up', SH047: 'picked_up', SH001: 'in_transit', SH002: 'in_transit',
  SH003: 'out_for_delivery', SH005: 'delivered', SH006: 'delivered', SH007: 'delivered',
  SH008: 'failed_attempt', SH033: 'failed_attempt', SH069: 'returned', SH234: 'returned', SH076: 'cancelled',
}

/** Aramex dates come as "/Date(1700000000000+0300)/". */
export function aramexDate(v: unknown): string {
  const m = /\/Date\((-?\d+)/.exec(str(v))
  if (m) return new Date(Number(m[1])).toISOString()
  const d = Date.parse(str(v))
  return Number.isFinite(d) ? new Date(d).toISOString() : ''
}

function notifications(data: any): string { // eslint-disable-line @typescript-eslint/no-explicit-any
  const n = data?.Notifications || []
  return Array.isArray(n) ? n.map((x: any) => `${x.Code}: ${x.Message}`).join('; ') : '' // eslint-disable-line @typescript-eslint/no-explicit-any
}

export function buildShipment(ctx: ConnectorContext, req: ShipmentRequest) {
  const s = ctx.settings as Record<string, string>
  const party = (a: ShipmentRequest['receiver'] | NonNullable<ShipmentRequest['sender']>, account = '') => ({
    Reference1: '', AccountNumber: account,
    PartyAddress: {
      Line1: str(a.line1), Line2: str(a.line2), Line3: '', City: str(a.city), StateOrProvinceCode: str(a.region),
      PostCode: str(a.postalCode), CountryCode: str(a.country || s.account_country).toUpperCase(),
    },
    Contact: {
      PersonName: str(a.name), CompanyName: str(a.name), PhoneNumber1: str(a.phone), CellPhone: str(a.phone),
      EmailAddress: str((a as { email?: string }).email),
    },
  })
  const cod = req.codAmount && req.codAmount > 0
  const domestic = str(req.receiver.country || s.account_country).toUpperCase() === str(req.sender?.country || s.sender_country || s.account_country).toUpperCase()
  return {
    ClientInfo: clientInfo(ctx),
    LabelInfo: { ReportID: 9201, ReportType: 'URL' },
    Shipments: [{
      Reference1: req.reference,
      Shipper: party(req.sender || { name: str(s.sender_name), phone: str(s.sender_phone), city: str(s.sender_city), country: s.sender_country || s.account_country, line1: str(s.sender_address) }, str(s.account_number)),
      Consignee: party(req.receiver),
      ShippingDateTime: `/Date(${Date.now()})/`,
      Details: {
        ActualWeight: { Unit: 'KG', Value: req.weightKg },
        NumberOfPieces: req.pieces,
        ProductGroup: domestic ? 'DOM' : 'EXP',
        ProductType: domestic ? 'ONP' : 'PPX', // verify: product type codes per account
        PaymentType: 'P',
        PaymentOptions: '',
        Services: cod ? 'CODS' : '',
        DescriptionOfGoods: str(req.description || req.reference).slice(0, 100),
        GoodsOriginCountry: str(s.account_country).toUpperCase(),
        CashOnDeliveryAmount: cod ? { CurrencyCode: req.currency || 'SAR', Value: req.codAmount } : null,
        CustomsValueAmount: req.declaredValue ? { CurrencyCode: req.currency || 'SAR', Value: req.declaredValue } : null,
      },
    }],
    Transaction: { Reference1: req.reference },
  }
}

export const connector: ShippingConnector = {
  async verify(ctx) {
    // No "whoami": a tracking call with a dummy number authenticates the account.
    const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${TRACKING}/TrackShipments`, json: { ClientInfo: clientInfo(ctx), Shipments: ['0'], GetLastTrackingUpdateOnly: true } }), 'Aramex login') // eslint-disable-line @typescript-eslint/no-explicit-any
    const notes = notifications(r.data)
    if (/ERR0?1|ERR03|ERR04|authenticat|invalid user|password/i.test(notes)) throw new ConnectorError('auth_failed', 'Aramex rejected the credentials', 401, notes)
    const s = ctx.settings as Record<string, string>
    return { accountId: str(s.account_number), accountName: `Aramex ${str(s.account_number)}` }
  },

  async createShipment(ctx, req) {
    const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${SHIPPING}/CreateShipments`, json: buildShipment(ctx, req) }), 'Aramex create shipment') // eslint-disable-line @typescript-eslint/no-explicit-any
    const sh = r.data?.Shipments?.[0]
    if (r.data?.HasErrors || sh?.HasErrors || !sh?.ID) throw new ConnectorError('provider_error', 'Aramex refused the shipment', r.status, notifications(sh) || notifications(r.data))
    const id = str(sh.ID)
    return { trackingNumber: id, trackingUrl: connector.trackingUrl(id), labelUrl: str(sh.ShipmentLabel?.LabelURL) || undefined, raw: sh }
  },

  async track(ctx, numbers) {
    if (!numbers.length) return []
    const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${TRACKING}/TrackShipments`, json: { ClientInfo: clientInfo(ctx), Shipments: numbers, GetLastTrackingUpdateOnly: false } }), 'Aramex tracking') // eslint-disable-line @typescript-eslint/no-explicit-any
    const results: any[] = r.data?.TrackingResults || [] // eslint-disable-line @typescript-eslint/no-explicit-any
    const out: TrackingResult[] = []
    for (const n of numbers) {
      const entry = results.find(x => str(x.Key) === n)
      const updates: any[] = entry?.Value || [] // eslint-disable-line @typescript-eslint/no-explicit-any
      const events = updates.map(u => ({
        at: aramexDate(u.UpdateDateTime),
        stage: CODES[str(u.UpdateCode)] || shipmentStageFromText(u.UpdateDescription),
        description: str(u.UpdateDescription),
        location: str(u.UpdateLocation) || undefined,
      })).sort((a, b) => b.at.localeCompare(a.at))
      const last = events[0]
      out.push({
        trackingNumber: n, stage: last?.stage || 'unknown', description: last?.description || '', events,
        deliveredAt: last?.stage === 'delivered' ? last.at : undefined,
      })
    }
    return out
  },

  trackingUrl: n => `https://www.aramex.com/track/results?ShipmentNumber=${encodeURIComponent(n)}`,
}
