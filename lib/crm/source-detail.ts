// Where a contact came from, in words: the details kept in contacts.source_detail.
// Import-free: also used in the browser and in tests.

/** The own forms WABEK writes as a code; every other `form` is the form's own title. */
export const OWN_FORMS = ['booking', 'waitlist', 'queue', 'event', 'tablet', 'warranty', 'contract'] as const
export const OWN_CHANNELS = ['chat_widget', 'phone_call'] as const

const BRANDS: Record<string, string> = {
  woocommerce: 'WooCommerce', youcan: 'YouCan', easyorders: 'EasyOrders', easy_orders: 'EasyOrders', hubspot: 'HubSpot', instagram: 'Instagram', messenger: 'Messenger',
  tiktok: 'TikTok', google_sheets: 'Google Sheets', gosms: 'GoSMS', whmcs: 'WHMCS', csv: 'CSV', xlsx: 'Excel', vcard: 'vCard', whatsapp_chat: 'WhatsApp', zoho_crm: 'Zoho CRM', zoho_bigin: 'Zoho Bigin', wordpress: 'WordPress', quickbooks: 'QuickBooks', api: 'API',
}
const brand = (code: string) => BRANDS[code] || code.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
/** Keys that only programs need. */
const HIDDEN = /(^|_)(id|ids|slug|code|jid|group|type|consent|sample|account)$/

/** `label` gives the text of a known form or channel code, or null. */
export function sourceDetailText(detail: unknown, label: (kind: 'form' | 'channel', code: string) => string | null): string | null {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null
  const out: string[] = []
  for (const [key, raw] of Object.entries(detail as Record<string, unknown>)) {
    if ((typeof raw !== 'string' && typeof raw !== 'number') || raw === '') continue
    const v = String(raw).slice(0, 120)
    if (HIDDEN.test(key) || (key === 'channel' && v === 'lead_form')) continue
    if (key === 'form' || key === 'channel') out.push(label(key, v) || (key === 'channel' ? brand(v) : v))
    else if (key === 'store' || key === 'from' || key === 'via') out.push(brand(v))
    else if (key === 'order') out.push(`#${v.replace(/^#/, '')}`)
    else if (['headline', 'link', 'page', 'utm_source', 'utm_campaign'].includes(key)) out.push(v)
    else out.push(`${key.replace(/_/g, ' ')}: ${v}`) // written by an API client, in its own words
  }
  return Array.from(new Set(out)).slice(0, 3).join(' · ') || null
}
