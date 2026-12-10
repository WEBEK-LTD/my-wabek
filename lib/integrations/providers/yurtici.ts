// Yurtiçi Kargo — SOAP "ShippingOrderDispatcherServices" (createShipment / queryShipment).
// The shipment is keyed by our cargoKey (we use the order reference), which is
// also what tracking queries use; Yurtiçi assigns its document number at pickup.
// verify: element names against the Yurtiçi Kargo web-service integration guide.
import type { ConnectorContext, ShipmentRequest, ShipmentStage, ShippingConnector, TrackingEvent, TrackingResult } from '../types'
import { ConnectorError } from '../types'
import { shipmentStageFromText, str, xmlBlocks, xmlEscape, xmlTag } from '../util'

const NS = 'http://yurticikargo.com.tr/ShippingOrderDispatcherServices'
export function endpoint(ctx: ConnectorContext) {
  const host = (ctx.settings as Record<string, string>).environment === 'test' ? 'testws.yurticikargo.com' : 'ws.yurticikargo.com'
  return `https://${host}/KOPSWebServices/ShippingOrderDispatcherServices`
}

function auth(ctx: ConnectorContext) {
  return `<wsUserName>${xmlEscape((ctx.settings as Record<string, string>).username)}</wsUserName>`
    + `<wsPassword>${xmlEscape(ctx.credentials.password)}</wsPassword><userLanguage>TR</userLanguage>`
}

const envelope = (body: string) =>
  `<?xml version="1.0" encoding="utf-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ship="${NS}"><soapenv:Header/><soapenv:Body>${body}</soapenv:Body></soapenv:Envelope>`

/** Yurtiçi accepts 0-9 A-Z cargo keys up to 20 chars. */
export const cargoKey = (ref: string) => str(ref).toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20)

export function buildCreateXml(ctx: ConnectorContext, req: ShipmentRequest): string {
  const r = req.receiver
  const cod = req.codAmount && req.codAmount > 0
  const vo = [
    ['cargoKey', cargoKey(req.reference)], ['invoiceKey', cargoKey(req.reference)],
    ['receiverCustName', r.name], ['receiverAddress', [r.line1, r.line2, r.district].filter(Boolean).join(' ')],
    ['cityName', r.city], ['townName', r.district || r.region], ['receiverPhone1', r.phone], ['emailAddress', r.email],
    ['cargoCount', req.pieces], ['waybillNo', ''], ['description', req.description],
    ...(cod ? [['ttCollectionType', 0], ['ttInvoiceAmount', req.codAmount], ['ttDocumentId', cargoKey(req.reference)], ['dcSelectedCredit', 1]] : []), // verify: COD fields
  ].map(([k, v]) => `<${k}>${xmlEscape(v)}</${k}>`).join('')
  return envelope(`<ship:createShipment>${auth(ctx)}<ShippingOrderVO>${vo}</ShippingOrderVO></ship:createShipment>`)
}

export function buildQueryXml(ctx: ConnectorContext, keys: string[]): string {
  return envelope(`<ship:queryShipment>${auth(ctx)}${keys.map(k => `<keys>${xmlEscape(k)}</keys>`).join('')}<keyType>0</keyType><addHistoricalData>true</addHistoricalData><onlyTracking>false</onlyTracking></ship:queryShipment>`)
}

// operationStatus codes. verify.
const STATUS: Record<string, ShipmentStage> = {
  NOP: 'created', IND: 'in_transit', ISR: 'created', CNL: 'cancelled', ISC: 'cancelled', DLV: 'delivered', BI: 'in_transit',
}

/** Parse a queryShipment response (one ShippingDeliveryDetailVO per key). */
export function parseQueryXml(xml: string): TrackingResult[] {
  return xmlBlocks(xml, 'shippingDeliveryDetailVO').map(block => {
    const key = xmlTag(block, 'cargoKey')
    const status = xmlTag(block, 'operationStatus').toUpperCase()
    const msg = xmlTag(block, 'operationMessage')
    const events: TrackingEvent[] = xmlBlocks(block, 'invDocCargoVOArray').map(e => {
      const d = xmlTag(e, 'eventDate'), t = xmlTag(e, 'eventTime') // yyyyMMdd / HHmmss
      const at = /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${(t.padStart(6, '0')).replace(/(\d\d)(\d\d)(\d\d)/, '$1:$2:$3')}+03:00` : d
      const description = xmlTag(e, 'eventName')
      return { at, stage: shipmentStageFromText(description), description, location: xmlTag(e, 'unitName') || undefined }
    }).sort((a, b) => b.at.localeCompare(a.at))
    const stage = STATUS[status] || events[0]?.stage || shipmentStageFromText(msg)
    return {
      trackingNumber: key, stage, description: msg || events[0]?.description || '', events,
      deliveredAt: stage === 'delivered' ? events.find(e => e.stage === 'delivered')?.at || events[0]?.at : undefined,
    }
  })
}

async function soap(ctx: ConnectorContext, action: string, body: string) {
  const r = await ctx.http({ method: 'POST', url: endpoint(ctx), headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${action}"` }, body })
  const fault = xmlTag(r.text, 'faultstring')
  if (fault || r.status >= 400) {
    throw new ConnectorError(/auth|şifre|kullanıcı|user|password/i.test(fault) ? 'auth_failed' : 'provider_error', `Yurtiçi Kargo ${action} failed`, r.status, fault || r.text.slice(0, 300))
  }
  return r.text
}

function outFlagError(xml: string, what: string) {
  const flag = xmlTag(xml, 'outFlag')
  if (flag && flag !== '0') {
    const result = xmlTag(xml, 'outResult') || xmlTag(xml, 'errMessage')
    throw new ConnectorError(/şifre|kullanıcı|yetki|password|user/i.test(result) ? 'auth_failed' : 'provider_error', `Yurtiçi Kargo ${what} failed`, 400, result)
  }
}

export const connector: ShippingConnector = {
  async verify(ctx) {
    const xml = await soap(ctx, 'queryShipment', buildQueryXml(ctx, ['WABEKVERIFY']))
    const flag = xmlTag(xml, 'outFlag'), res = xmlTag(xml, 'outResult')
    if (flag && flag !== '0' && /şifre|kullanıcı|yetki|password|user|auth/i.test(res)) throw new ConnectorError('auth_failed', 'Yurtiçi Kargo rejected the credentials', 401, res)
    const user = (ctx.settings as Record<string, string>).username
    return { accountId: str(user), accountName: `Yurtiçi Kargo ${str(user)}` }
  },

  async createShipment(ctx, req) {
    const xml = await soap(ctx, 'createShipment', buildCreateXml(ctx, req))
    outFlagError(xml, 'createShipment')
    const detail = xmlTag(xml, 'shippingOrderDetailVO')
    if (detail && xmlTag(detail, 'errCode') && xmlTag(detail, 'errCode') !== '0') throw new ConnectorError('provider_error', 'Yurtiçi Kargo refused the shipment', 400, xmlTag(detail, 'errMessage'))
    const key = cargoKey(req.reference)
    return { trackingNumber: key, trackingUrl: connector.trackingUrl(key), raw: { jobId: xmlTag(xml, 'jobId') } }
  },

  async track(ctx, numbers) {
    if (!numbers.length) return []
    const xml = await soap(ctx, 'queryShipment', buildQueryXml(ctx, numbers))
    outFlagError(xml, 'queryShipment')
    const parsed = parseQueryXml(xml)
    return numbers.map(n => parsed.find(p => p.trackingNumber === n) || { trackingNumber: n, stage: 'unknown', description: '', events: [] })
  },

  trackingUrl: n => `https://www.yurticikargo.com/tr/online-servisler/gonderi-sorgula?code=${encodeURIComponent(n)}`,
}
