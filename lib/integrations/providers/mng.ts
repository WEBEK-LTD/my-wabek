// MNG Kargo API (apizone.mngkargo.com.tr): IBM API Connect client id/secret
// headers + a JWT from /mngapi/api/token (cached in credentials.access_token).
// verify: request/response fields against the MNG Kargo API portal (standardcmdapi / standardqueryapi).
import type { ConnectorContext, ShipmentStage, ShippingConnector, TrackingResult } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, shipmentStageFromText, str } from '../util'

const BASE = 'https://apizone.mngkargo.com.tr/mngapi/api'

function ibm(ctx: ConnectorContext) {
  return { 'X-IBM-Client-Id': str((ctx.settings as Record<string, string>).client_id), 'X-IBM-Client-Secret': str(ctx.credentials.client_secret) }
}

export async function mngToken(ctx: ConnectorContext): Promise<string> {
  const exp = Date.parse(ctx.credentials.expires_at || '')
  if (ctx.credentials.access_token && Number.isFinite(exp) && exp - Date.now() > 120_000) return ctx.credentials.access_token
  const r = await ctx.http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
    method: 'POST', url: `${BASE}/token`, headers: ibm(ctx),
    json: { customerNumber: str((ctx.settings as Record<string, string>).customer_number), password: str(ctx.credentials.password), identityType: 1 },
  })
  if (r.status === 401 || r.status === 403 || r.status === 400) throw new ConnectorError('auth_failed', 'MNG Kargo rejected the credentials', r.status, r.text.slice(0, 300))
  ensureOk(r, 'MNG Kargo token')
  const jwt = str(r.data?.jwt)
  if (!jwt) throw new ConnectorError('auth_failed', 'MNG Kargo returned no token')
  const expiry = r.data?.jwtExpireDate ? new Date(r.data.jwtExpireDate).toISOString() : new Date(Date.now() + 50 * 60_000).toISOString()
  ctx.credentials = { ...ctx.credentials, access_token: jwt, expires_at: expiry }
  await ctx.onCredentials?.(ctx.credentials)
  return jwt
}

async function authed(ctx: ConnectorContext) {
  return { ...ibm(ctx), Authorization: `Bearer ${await mngToken(ctx)}` }
}

// shipmentStatusCode → stage. verify.
const CODES: Record<string, ShipmentStage> = {
  '0': 'created', '1': 'picked_up', '2': 'in_transit', '3': 'in_transit', '4': 'out_for_delivery', '5': 'delivered', '6': 'failed_attempt', '7': 'returned',
}

export const connector: ShippingConnector = {
  async verify(ctx) {
    await mngToken(ctx)
    const s = ctx.settings as Record<string, string>
    return { accountId: str(s.customer_number), accountName: `MNG Kargo ${str(s.customer_number)}` }
  },

  async createShipment(ctx, req) {
    const ref = str(req.reference).replace(/[^\w-]/g, '').slice(0, 20)
    const cod = req.codAmount && req.codAmount > 0
    const body = {
      order: {
        referenceId: ref, barcode: ref, billOfLandingId: ref, isCOD: cod ? 1 : 0, codAmount: cod ? req.codAmount : 0,
        shipmentServiceType: 1, packagingType: 3, content: str(req.description || ref).slice(0, 100), smsPreference1: 1, smsPreference2: 0, smsPreference3: 0,
        paymentType: 1, deliveryType: 1, description: str(req.description), marketPlaceShortCode: '', marketPlaceSaleCode: '', pudoId: '',
      },
      orderPieceList: Array.from({ length: Math.max(1, req.pieces) }, (_, i) => ({ barcode: `${ref}_${i + 1}`, desi: Math.max(1, Math.ceil(req.weightKg)), kg: Math.max(1, Math.ceil(req.weightKg / Math.max(1, req.pieces))), content: str(req.description || ref).slice(0, 50) })),
      recipient: {
        customerId: '', refCustomerId: '', cityCode: 0, cityName: str(req.receiver.city), districtName: str(req.receiver.district || req.receiver.region), districtCode: 0,
        address: [req.receiver.line1, req.receiver.line2].filter(Boolean).join(' '), bussinessPhoneNumber: '', email: str(req.receiver.email), taxOffice: '', taxNumber: '',
        fullName: str(req.receiver.name), homePhoneNumber: '', mobilePhoneNumber: str(req.receiver.phone),
      },
    }
    const r = ensureOk(await ctx.http<any>({ method: 'POST', url: `${BASE}/standardcmdapi/createOrder`, headers: await authed(ctx), json: body }), 'MNG Kargo createOrder') // eslint-disable-line @typescript-eslint/no-explicit-any
    const first = Array.isArray(r.data) ? r.data[0] : r.data
    const id = str(first?.orderInvoiceId || first?.referenceId || ref)
    return { trackingNumber: ref, trackingUrl: connector.trackingUrl(ref), raw: { ...first, orderInvoiceId: id } }
  },

  async track(ctx, numbers) {
    const out: TrackingResult[] = []
    const headers = numbers.length ? await authed(ctx) : {}
    for (const n of numbers) {
      const r = ensureOk(await ctx.http<any>({ url: `${BASE}/standardqueryapi/trackshipment/${encodeURIComponent(n)}`, headers }), 'MNG Kargo tracking') // eslint-disable-line @typescript-eslint/no-explicit-any
      const list: any[] = Array.isArray(r.data) ? r.data : r.data ? [r.data] : [] // eslint-disable-line @typescript-eslint/no-explicit-any
      const events = list.map(e => ({
        at: str(e.eventDateTime || e.eventDate), stage: CODES[str(e.shipmentStatusCode)] || shipmentStageFromText(e.eventStatus || e.eventStatusEn),
        description: str(e.eventStatus || e.eventStatusEn), location: str(e.location || e.locationName) || undefined,
      })).sort((a, b) => b.at.localeCompare(a.at))
      const last = events[0]
      out.push({ trackingNumber: n, stage: last?.stage || 'unknown', description: last?.description || '', events, deliveredAt: last?.stage === 'delivered' ? last.at : undefined })
    }
    return out
  },

  trackingUrl: n => `https://www.mngkargo.com.tr/gonderi-takip/?takipNo=${encodeURIComponent(n)}`, // verify: public tracking URL format
}
