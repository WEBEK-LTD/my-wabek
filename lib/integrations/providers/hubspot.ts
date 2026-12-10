// HubSpot contacts — import source only (#48). Private app access token
// (scope crm.objects.contacts.read), used for one import and never stored.
import type { HttpClient, NormalizedCustomer, Page } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, fullName, normalizePhone, str } from '../util'

const API = 'https://api.hubapi.com/crm/v3/objects/contacts'
export const HUBSPOT_PROPERTIES = ['firstname', 'lastname', 'email', 'phone', 'mobilephone', 'company']

export async function verifyHubspot(http: HttpClient, token: string): Promise<void> {
  const r = await http({ url: API, headers: { Authorization: `Bearer ${token}` }, query: { limit: 1 } })
  if (r.status === 401 || r.status === 403) throw new ConnectorError('auth_failed', 'HubSpot rejected the token (needs crm.objects.contacts.read)', r.status)
  ensureOk(r, 'HubSpot')
}

export async function listHubspotContacts(http: HttpClient, token: string, cursor?: string | null): Promise<Page<NormalizedCustomer>> {
  const r = ensureOk(await http<any>({ // eslint-disable-line @typescript-eslint/no-explicit-any
    url: API, headers: { Authorization: `Bearer ${token}` },
    query: { limit: 100, properties: HUBSPOT_PROPERTIES.join(','), after: cursor || undefined },
  }), 'HubSpot contacts')
  const items: NormalizedCustomer[] = (r.data?.results || []).map((c: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const p = c.properties || {}
    return {
      externalId: str(c.id), name: fullName(p.firstname, p.lastname, str(p.email)), firstName: str(p.firstname) || undefined, lastName: str(p.lastname) || undefined,
      phone: normalizePhone(p.mobilephone || p.phone), email: str(p.email) || undefined,
      createdAt: str(c.createdAt) || undefined, updatedAt: str(c.updatedAt) || undefined,
    }
  })
  return { items, next: str(r.data?.paging?.next?.after) || null }
}
