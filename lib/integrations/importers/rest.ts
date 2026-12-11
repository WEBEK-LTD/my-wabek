// Self-serve import sources read over the vendors' REST APIs with the
// account's own token (#130). The token is used for the request only and never
// stored. Each call returns one page of import rows plus an opaque cursor; the
// wizard calls again with `next` until it is null (≤ 1,000 rows per call).
//
// Endpoints follow the vendors' public docs; fields we could not test against a
// live account are marked `// verify:`.
import type { HttpClient, HttpResponse } from '../types'
import { ConnectorError } from '../types'
import { ensureOk, str } from '../util'
import { bitrixWebhookBase, kommoOrigin, salesforceOrigin, zohoApiOrigin } from './hosts'
import { type SourcePage, toImportRow, type ImportRow } from './rows'

/* eslint-disable @typescript-eslint/no-explicit-any */

export const REST_SOURCES = ['pipedrive', 'salesforce', 'bitrix24', 'kommo', 'zoho_bigin'] as const
export type RestSource = (typeof REST_SOURCES)[number]

export interface RestCredentials {
  token?: string        // Pipedrive API token · Salesforce access token · Kommo long-lived token · Bigin OAuth access token
  instance_url?: string // Salesforce instance (https://<domain>.my.salesforce.com)
  webhook_url?: string  // Bitrix24 inbound webhook (scope crm)
  account?: string      // Kommo / amoCRM account (subdomain or address)
  dc?: string           // Zoho data centre (com, eu, in, com.au, jp, ca, sa, com.cn)
}

const need = (v: string | undefined, field: string): string => {
  const x = str(v).trim()
  if (!x) throw new ConnectorError('missing_fields', `${field} required`, 400, { fields: [field] })
  return x
}

const authError = (vendor: string) => new ConnectorError('auth_failed', `${vendor} rejected the credentials`, 401)

// ── Pipedrive: GET /v1/persons (start / limit pagination) ────────────────────
async function pipedrive(http: HttpClient, c: RestCredentials, cursor: string | null): Promise<SourcePage> {
  const token = need(c.token, 'token')
  const r: HttpResponse<any> = await http<any>({
    url: 'https://api.pipedrive.com/v1/persons',
    headers: { 'x-api-token': token }, // verify: header auth (documented alongside ?api_token=)
    query: { start: Number(cursor) || 0, limit: 500 },
  })
  if (r.status === 401 || r.status === 403) throw authError('Pipedrive')
  ensureOk(r, 'Pipedrive persons')
  const rows: ImportRow[] = (r.data?.data || []).map((p: any) => toImportRow({
    first: p.first_name, last: p.last_name, full: p.name,
    phones: (Array.isArray(p.phone) ? p.phone : []).sort((a: any, b: any) => Number(!!b?.primary) - Number(!!a?.primary)).map((x: any) => x?.value),
    email: (Array.isArray(p.email) ? p.email.find((x: any) => x?.primary) || p.email[0] : null)?.value,
    company: p.org_name || p.org_id?.name, // verify: org_name on list responses
  }))
  const pg = r.data?.additional_data?.pagination
  return { rows, next: pg?.more_items_in_collection ? String(pg.next_start) : null }
}

// ── Salesforce: SOQL query on Contact (nextRecordsUrl pagination) ────────────
export const SALESFORCE_API_VERSION = 'v60.0' // verify: newest version enabled on the org
const SOQL = 'SELECT Id, FirstName, LastName, Name, Phone, MobilePhone, Email, Account.Name FROM Contact ORDER BY CreatedDate'
async function salesforce(http: HttpClient, c: RestCredentials, cursor: string | null): Promise<SourcePage> {
  const token = need(c.token, 'token')
  const origin = salesforceOrigin(need(c.instance_url, 'instance_url'))
  const path = cursor && /^\/services\/data\/v\d+\.\d+\/query\/[A-Za-z0-9-]+$/.test(cursor) ? cursor : null
  const rows: ImportRow[] = []
  let next: string | null = path
  let total: number | null = null
  for (let i = 0; i < 1; i++) { // one Salesforce batch (≤ 2,000 records) per call
    const r: HttpResponse<any> = await http<any>({
      url: next ? origin + next : `${origin}/services/data/${SALESFORCE_API_VERSION}/query`,
      headers: { Authorization: `Bearer ${token}` },
      query: next ? undefined : { q: SOQL },
    })
    if (r.status === 401 || r.status === 403) throw authError('Salesforce')
    ensureOk(r, 'Salesforce contacts')
    total = Number(r.data?.totalSize) || null
    rows.push(...(r.data?.records || []).map((x: any) => toImportRow({
      first: x.FirstName, last: x.LastName, full: x.Name, phones: [x.MobilePhone, x.Phone], email: x.Email, company: x.Account?.Name,
    })))
    next = r.data?.done === false && typeof r.data?.nextRecordsUrl === 'string' ? r.data.nextRecordsUrl : null
  }
  return { rows, next, total }
}

// ── Bitrix24: crm.contact.list over an inbound webhook (start = offset, 50 per call) ──
async function bitrix24(http: HttpClient, c: RestCredentials, cursor: string | null): Promise<SourcePage> {
  const base = bitrixWebhookBase(need(c.webhook_url, 'webhook_url'))
  const rows: ImportRow[] = []
  let start: number | null = Number(cursor) || 0
  let total: number | null = null
  for (let i = 0; i < 20 && start !== null; i++) { // ≤ 1,000 per call
    const r: HttpResponse<any> = await http<any>({
      url: `${base}crm.contact.list.json`, method: 'POST',
      json: { select: ['ID', 'NAME', 'SECOND_NAME', 'LAST_NAME', 'PHONE', 'EMAIL', 'COMPANY_ID'], order: { ID: 'ASC' }, start },
    })
    if (r.status === 401 || r.status === 403 || r.data?.error === 'insufficient_scope' || r.data?.error === 'INVALID_CREDENTIALS') throw authError('Bitrix24')
    ensureOk(r, 'Bitrix24 contacts')
    total = Number(r.data?.total) || total
    rows.push(...(r.data?.result || []).map((x: any) => toImportRow({
      first: [x.NAME, x.SECOND_NAME].filter(Boolean).join(' '), last: x.LAST_NAME,
      phones: (Array.isArray(x.PHONE) ? x.PHONE : []).map((p: any) => p?.VALUE),
      email: (Array.isArray(x.EMAIL) ? x.EMAIL[0] : null)?.VALUE,
    })))
    start = r.data?.next !== undefined && r.data?.next !== null ? Number(r.data.next) : null
  }
  return { rows, next: start === null ? null : String(start), total }
}

// ── Kommo / amoCRM: GET /api/v4/contacts (page pagination, 250 per page) ─────
function kommoField(x: any, code: string): string[] {
  const f = (x.custom_fields_values || []).find((v: any) => v?.field_code === code)
  return (f?.values || []).map((v: any) => str(v?.value)).filter(Boolean)
}
async function kommo(http: HttpClient, c: RestCredentials, cursor: string | null): Promise<SourcePage> {
  const token = need(c.token, 'token')
  const origin = kommoOrigin(need(c.account, 'account'))
  const rows: ImportRow[] = []
  let page: number | null = Number(cursor) || 1
  for (let i = 0; i < 4 && page !== null; i++) { // ≤ 1,000 per call
    const r: HttpResponse<any> = await http<any>({ url: `${origin}/api/v4/contacts`, headers: { Authorization: `Bearer ${token}` }, query: { limit: 250, page } })
    if (r.status === 401 || r.status === 403) throw authError('Kommo')
    if (r.status === 204) { page = null; break } // no (more) contacts
    ensureOk(r, 'Kommo contacts')
    rows.push(...(r.data?._embedded?.contacts || []).map((x: any) => toImportRow({
      first: x.first_name, last: x.last_name, full: x.name, phones: kommoField(x, 'PHONE'), email: kommoField(x, 'EMAIL')[0],
      tags: (x._embedded?.tags || []).map((tg: any) => tg?.name), // verify: tags embedded without ?with=
    })))
    page = r.data?._links?.next?.href ? page + 1 : null
  }
  return { rows, next: page === null ? null : String(page) }
}

// ── Zoho Bigin: GET /bigin/v2/Contacts (page pagination, 200 per page) ───────
async function zohoBigin(http: HttpClient, c: RestCredentials, cursor: string | null): Promise<SourcePage> {
  const token = need(c.token, 'token')
  const origin = zohoApiOrigin(str(c.dc) || 'com')
  const rows: ImportRow[] = []
  let page: number | null = Number(cursor) || 1
  for (let i = 0; i < 5 && page !== null; i++) { // ≤ 1,000 per call
    const r: HttpResponse<any> = await http<any>({
      url: `${origin}/bigin/v2/Contacts`, headers: { Authorization: `Zoho-oauthtoken ${token}` },
      query: { fields: 'First_Name,Last_Name,Full_Name,Mobile,Phone,Email,Account_Name,Tag', per_page: 200, page },
    })
    if (r.status === 401 || r.status === 403) throw authError('Zoho Bigin')
    if (r.status === 204) { page = null; break }
    ensureOk(r, 'Zoho Bigin contacts')
    rows.push(...(r.data?.data || []).map((x: any) => toImportRow({
      first: x.First_Name, last: x.Last_Name, full: x.Full_Name, phones: [x.Mobile, x.Phone], email: x.Email,
      company: typeof x.Account_Name === 'object' ? x.Account_Name?.name : x.Account_Name, // verify: lookup shape { name, id }
      tags: (Array.isArray(x.Tag) ? x.Tag : []).map((tg: any) => tg?.name),
    })))
    page = r.data?.info?.more_records ? page + 1 : null
  }
  return { rows, next: page === null ? null : String(page) }
}

const FETCHERS: Record<RestSource, (http: HttpClient, c: RestCredentials, cursor: string | null) => Promise<SourcePage>> = {
  pipedrive, salesforce, bitrix24, kommo, zoho_bigin: zohoBigin,
}

export function isRestSource(s: unknown): s is RestSource {
  return (REST_SOURCES as readonly string[]).includes(String(s))
}

/** One page of rows from a REST import source. */
export function fetchRestPage(source: RestSource, http: HttpClient, creds: RestCredentials, cursor: string | null): Promise<SourcePage> {
  return FETCHERS[source](http, creds, cursor)
}
