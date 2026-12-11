// "We migrate you" service (#130) — the pure rules shared by the API, the
// customer page, the admin page and the tests: sources, sizes, statuses and
// their transitions, the default checklist, and the price (free for annual
// plans when the admin setting says so).

export const SOURCE_CRMS = [
  'hubspot', 'zoho_crm', 'pipedrive', 'salesforce', 'bitrix24', 'kommo', 'zoho_bigin', 'google_contacts', 'whatsapp_business', 'excel', 'other',
] as const
export type SourceCrm = (typeof SOURCE_CRMS)[number]

export const DATA_SIZES = ['lt_1k', '1k_10k', '10k_50k', '50k_plus'] as const
export type DataSize = (typeof DATA_SIZES)[number]

export const RECORD_TYPES = ['contacts', 'companies', 'deals', 'notes', 'tasks', 'products', 'chats'] as const
export type RecordType = (typeof RECORD_TYPES)[number]

export const SLOTS = ['morning', 'afternoon', 'evening', 'any'] as const
export type Slot = (typeof SLOTS)[number]

export const STATUSES = ['requested', 'scheduled', 'in_progress', 'review', 'done', 'cancelled'] as const
export type MigrationStatus = (typeof STATUSES)[number]
export const OPEN_STATUSES: MigrationStatus[] = ['requested', 'scheduled', 'in_progress', 'review']

/** Allowed admin moves. The customer may only cancel a project that has not started. */
export const TRANSITIONS: Record<MigrationStatus, MigrationStatus[]> = {
  requested: ['scheduled', 'in_progress', 'cancelled'],
  scheduled: ['requested', 'in_progress', 'cancelled'],
  in_progress: ['scheduled', 'review', 'done', 'cancelled'],
  review: ['in_progress', 'done', 'cancelled'],
  done: ['review'],
  cancelled: ['requested'],
}
export const canMove = (from: string, to: string) => (TRANSITIONS[from as MigrationStatus] || []).includes(to as MigrationStatus)
export const customerCanCancel = (status: string) => status === 'requested' || status === 'scheduled'

/** Checklist the WABEK team works through; the customer sees it read-only. */
export const CHECKLIST_KEYS = [
  'kickoff_call', 'source_access', 'export_received', 'field_mapping', 'dry_run', 'import', 'verify_counts', 'customer_signoff',
] as const
export type ChecklistKey = (typeof CHECKLIST_KEYS)[number]
export interface ChecklistItem { key: ChecklistKey; done: boolean; done_at: string | null }

export function defaultChecklist(): ChecklistItem[] {
  return CHECKLIST_KEYS.map(key => ({ key, done: false, done_at: null }))
}

/** Normalise a stored checklist (unknown keys dropped, missing keys added in order). */
export function normalizeChecklist(raw: unknown): ChecklistItem[] {
  const list = Array.isArray(raw) ? raw : []
  const byKey = new Map(list.filter(i => i && typeof i === 'object').map(i => [String((i as ChecklistItem).key), i as ChecklistItem]))
  return CHECKLIST_KEYS.map(key => {
    const i = byKey.get(key)
    return { key, done: i?.done === true, done_at: i?.done === true && typeof i.done_at === 'string' ? i.done_at : null }
  })
}

export function toggleChecklist(list: ChecklistItem[], key: string, done: boolean, now = new Date().toISOString()): ChecklistItem[] {
  return normalizeChecklist(list).map(i => (i.key === key ? { ...i, done, done_at: done ? now : null } : i))
}

export const checklistProgress = (list: ChecklistItem[]) => {
  const n = normalizeChecklist(list)
  return { done: n.filter(i => i.done).length, total: n.length }
}

export interface ServiceSettings { enabled: boolean; free_for_annual: boolean; price: number; currency: string }
export const DEFAULT_SETTINGS: ServiceSettings = { enabled: true, free_for_annual: true, price: 149, currency: 'USD' }

export function parseSettings(raw: unknown): ServiceSettings {
  let v = raw
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { v = {} } }
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const price = Number(o.price)
  const currency = typeof o.currency === 'string' && /^[A-Z]{3}$/.test(o.currency) ? o.currency : DEFAULT_SETTINGS.currency
  return {
    enabled: o.enabled !== false,
    free_for_annual: o.free_for_annual === undefined ? DEFAULT_SETTINGS.free_for_annual : o.free_for_annual === true,
    price: Number.isFinite(price) && price >= 0 && price <= 100000 ? Math.round(price * 100) / 100 : DEFAULT_SETTINGS.price,
    currency,
  }
}

export type Billing = 'free_annual' | 'free_admin' | 'paid'

/** What a new project costs this account. `annual` = an active yearly subscription. */
export function quoteFor(settings: ServiceSettings, annual: boolean): { billing: Billing; price: number; currency: string } {
  if (annual && settings.free_for_annual) return { billing: 'free_annual', price: 0, currency: settings.currency }
  if (settings.price <= 0) return { billing: 'free_admin', price: 0, currency: settings.currency }
  return { billing: 'paid', price: settings.price, currency: settings.currency }
}

export interface RequestInput {
  source_crm: SourceCrm; source_other: string | null; data_size: DataSize; record_types: RecordType[]
  contact_name: string; contact_email: string; contact_phone: string | null; company: string | null
  preferred_date: string | null; preferred_slot: Slot | null; timezone: string | null; notes: string | null
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const t = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Validate a request form (in-app or public). `today` = YYYY-MM-DD in UTC. */
export function validateRequest(body: Record<string, unknown>, today = new Date().toISOString().slice(0, 10)): { ok: true; value: RequestInput } | { ok: false; fields: string[] } {
  const fields: string[] = []
  const source = t(body.source_crm, 30) as SourceCrm
  if (!(SOURCE_CRMS as readonly string[]).includes(source)) fields.push('source_crm')
  const other = t(body.source_other, 80)
  if (source === 'other' && !other) fields.push('source_other')
  const size = t(body.data_size, 20) as DataSize
  if (!(DATA_SIZES as readonly string[]).includes(size)) fields.push('data_size')
  const types = Array.from(new Set((Array.isArray(body.record_types) ? body.record_types : ['contacts']).map(String)))
    .filter((x): x is RecordType => (RECORD_TYPES as readonly string[]).includes(x))
  if (!types.length) fields.push('record_types')
  const name = t(body.contact_name, 120)
  if (!name) fields.push('contact_name')
  const email = t(body.contact_email, 200).toLowerCase()
  if (!EMAIL.test(email)) fields.push('contact_email')
  const phoneRaw = t(body.contact_phone, 30)
  const phone = phoneRaw ? phoneRaw.replace(/[^\d+]/g, '') : ''
  if (phoneRaw && !/^\+?\d{8,15}$/.test(phone)) fields.push('contact_phone')
  const date = t(body.preferred_date, 10)
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || date < today)) fields.push('preferred_date')
  const slot = t(body.preferred_slot, 20)
  if (slot && !(SLOTS as readonly string[]).includes(slot)) fields.push('preferred_slot')
  const tz = t(body.timezone, 60)
  if (fields.length) return { ok: false, fields }
  return {
    ok: true,
    value: {
      source_crm: source, source_other: source === 'other' ? other : null, data_size: size, record_types: types,
      contact_name: name, contact_email: email, contact_phone: phone || null, company: t(body.company, 120) || null,
      preferred_date: date || null, preferred_slot: (slot || null) as Slot | null,
      timezone: /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) ? tz : null, notes: t(body.notes, 2000) || null,
    },
  }
}

/** Which self-serve importer covers a source (null = the team does it by hand). */
export const SELF_SERVE: Partial<Record<SourceCrm, string>> = {
  hubspot: 'hubspot', zoho_crm: 'zoho_crm', pipedrive: 'pipedrive', salesforce: 'salesforce', bitrix24: 'bitrix24', kommo: 'kommo',
  zoho_bigin: 'zoho_bigin', google_contacts: 'google_contacts', whatsapp_business: 'whatsapp_chat', excel: 'file',
}
