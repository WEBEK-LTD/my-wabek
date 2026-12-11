// Allowed API hosts for import sources whose address comes from the customer
// (Salesforce instance, Bitrix24 portal, Kommo / amoCRM account, Zoho data
// centre). Only the vendors' own cloud domains — never an arbitrary URL (SSRF).
import { ConnectorError } from '../types'

function parse(raw: string): URL {
  let u: URL
  try { u = new URL(raw.trim()) } catch { throw new ConnectorError('invalid_input', 'Invalid address') }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) throw new ConnectorError('invalid_input', 'The address must be an https:// address')
  return u
}

const SALESFORCE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(my\.salesforce\.com|salesforce\.com|force\.com|cloudforce\.com)$/i
/** https://<domain>.my.salesforce.com → origin. */
export function salesforceOrigin(raw: string): string {
  const u = parse(raw)
  if (!SALESFORCE.test(u.hostname)) throw new ConnectorError('invalid_input', 'Not a Salesforce instance address')
  return u.origin
}

const BITRIX = /^[a-z0-9-]+\.bitrix24\.(com|eu|de|fr|es|it|pl|ru|by|kz|ua|in|uk|com\.br|com\.tr|cn|jp|vn|id)$/i
/** Inbound webhook URL https://<portal>.bitrix24.<tld>/rest/<user>/<code>/ → normalized base (trailing slash). */
export function bitrixWebhookBase(raw: string): string {
  const u = parse(raw)
  if (!BITRIX.test(u.hostname)) throw new ConnectorError('invalid_input', 'Not a Bitrix24 cloud portal address')
  const m = u.pathname.match(/^\/rest\/(\d+)\/([A-Za-z0-9]+)\/?/)
  if (!m) throw new ConnectorError('invalid_input', 'Paste the inbound webhook URL (…/rest/<user>/<code>/)')
  return `${u.origin}/rest/${m[1]}/${m[2]}/`
}

const KOMMO = /^[a-z0-9-]+\.(kommo\.com|amocrm\.ru|amocrm\.com)$/i
/** Account address: "mycompany", "mycompany.kommo.com" or https://mycompany.amocrm.ru → origin. */
export function kommoOrigin(raw: string): string {
  const v = raw.trim()
  if (/^[a-z0-9-]{2,63}$/i.test(v)) return `https://${v.toLowerCase()}.kommo.com`
  const u = parse(/^https:\/\//i.test(v) ? v : `https://${v}`)
  if (!KOMMO.test(u.hostname)) throw new ConnectorError('invalid_input', 'Not a Kommo / amoCRM account address')
  return u.origin
}

/** Zoho data centres (Bigin API host per region). */
export const ZOHO_DCS: Record<string, string> = {
  com: 'https://www.zohoapis.com', eu: 'https://www.zohoapis.eu', in: 'https://www.zohoapis.in', 'com.au': 'https://www.zohoapis.com.au',
  jp: 'https://www.zohoapis.jp', ca: 'https://www.zohoapis.ca', sa: 'https://www.zohoapis.sa', 'com.cn': 'https://www.zohoapis.com.cn',
}
export function zohoApiOrigin(dc: string): string {
  const o = ZOHO_DCS[dc]
  if (!o) throw new ConnectorError('invalid_input', 'Unknown Zoho data centre')
  return o
}
