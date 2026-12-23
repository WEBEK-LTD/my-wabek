// Data subject requests (#100): export everything stored about one contact,
// or erase / anonymise it. Server-side only.
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject } from '../db-compat'
import { buildZip } from './zip'
import { CONTACT_DATA_TABLES, anonymisedContactPatch, maskPhone } from './privacy-logic'

type Row = Record<string, unknown>
const LIMIT = 5000

/** The contact's clicks on the account's short links (stored with the phone: campaign links name the recipient). */
const clicksOf = (db: ReturnType<typeof supabaseAdmin>, ownerId: string, phone: string) => db.from('link_clicks')
  .select('id, clicked_at, country, user_agent, tracked_links!inner(user_id, short_code, original_url)').eq('tracked_links.user_id', ownerId).eq('contact_phone', phone)

/** All rows about a contact, per table (missing tables are skipped). */
export async function collectContactData(ownerId: string, contactId: string): Promise<{ contact: Row | null; tables: Record<string, Row[]> }> {
  const db = supabaseAdmin()
  const { data: contact, error } = await db.from('contacts').select('*').eq('user_id', ownerId).eq('id', contactId).maybeSingle()
  if (error) throw error
  const tables: Record<string, Row[]> = {}
  if (!contact) return { contact: null, tables }
  await Promise.all(CONTACT_DATA_TABLES.map(async t => {
    const { data, error: e } = await db.from(t.table).select('*').eq(t.owner || 'user_id', ownerId).eq(t.column, contactId).limit(LIMIT)
    if (e) { if (!isMissingDbObject(e)) console.error(`[dsr] ${t.table}:`, e.message); return }
    tables[t.label] = (data || []) as Row[]
  }))
  const clicks = await clicksOf(db, ownerId, String(contact.phone)).limit(LIMIT)
  if (clicks.error) console.error('[dsr] link_clicks:', clicks.error.message)
  else tables.link_clicks = clicks.data as unknown as Row[]
  return { contact: contact as Row, tables }
}

/** A .zip with one JSON file per kind of data and a short README. */
export function contactExportZip(data: { contact: Row; tables: Record<string, Row[]> }, meta: { account: string; generatedAt: string }): Buffer {
  const counts = Object.fromEntries(Object.entries(data.tables).map(([k, v]) => [k, v.length]))
  const readme = [
    'Personal data export',
    `Generated: ${meta.generatedAt}`,
    `Account: ${meta.account}`,
    '',
    'contact.json   — the contact record',
    ...Object.keys(data.tables).map(k => `${k}.json — ${counts[k]} record(s)`),
    '',
    'Each file is UTF-8 JSON. Dates are ISO 8601 (UTC).',
  ].join('\n')
  return buildZip([
    { name: 'README.txt', data: readme },
    { name: 'contact.json', data: JSON.stringify(data.contact, null, 2) },
    ...Object.entries(data.tables).map(([k, rows]) => ({ name: `${k}.json`, data: JSON.stringify(rows, null, 2) })),
  ], new Date(meta.generatedAt))
}

async function run(label: string, p: PromiseLike<{ error: { message?: string; code?: string } | null }>): Promise<void> {
  const { error } = await p
  if (error && !isMissingDbObject(error)) throw new Error(`${label}: ${error.message}`)
}

/**
 * Anonymise: identifying values are removed everywhere, records are kept
 * (reports and order totals still add up). Erase: the contact and its
 * conversations, messages, notes, tasks and history are deleted; deals,
 * tickets, orders and appointments stay without personal data. The consent
 * log keeps the dated events (legal evidence) with the phone masked.
 */
export async function eraseContact(ownerId: string, contactId: string, mode: 'erase' | 'anonymise'): Promise<{ label: string }> {
  const db = supabaseAdmin()
  const { data: c, error } = await db.from('contacts').select('id, phone').eq('user_id', ownerId).eq('id', contactId).maybeSingle()
  if (error) throw error
  if (!c) throw Object.assign(new Error('Contact not found'), { status: 404 })
  const label = maskPhone((c as { phone: string }).phone)
  const masked = { phone: label }

  // Personal data held outside the contact row, for both modes.
  await run('orders', db.from('commerce_orders').update({ customer_name: null, customer_phone: null, address: null }).eq('user_id', ownerId).eq('contact_id', contactId))
  await run('appointments', db.from('appointments').update({ customer_name: null, customer_phone: null, customer_email: null, notes: null }).eq('user_id', ownerId).eq('contact_id', contactId))
  await run('notes', db.from('crm_notes').delete().eq('user_id', ownerId).eq('contact_id', contactId))
  await run('consent', db.from('consent_records').update(masked).eq('user_id', ownerId).eq('contact_id', contactId))
  for (;;) {
    const { data: clicks, error: e } = await clicksOf(db, ownerId, (c as { phone: string }).phone).limit(200)
    if (e) throw e
    if (!clicks?.length) break
    await run('clicks', db.from('link_clicks').update({ contact_phone: null }).in('id', clicks.map(x => x.id)))
  }

  if (mode === 'anonymise') {
    await run('messages', db.from('messages').update({ content: '[removed]', media_url: null, media_filename: null, meta: null }).eq('user_id', ownerId).eq('contact_id', contactId))
    await run('contact', db.from('contacts').update({ ...anonymisedContactPatch(contactId), updated_at: new Date().toISOString() }).eq('user_id', ownerId).eq('id', contactId))
    return { label }
  }
  await run('messages', db.from('messages').delete().eq('user_id', ownerId).eq('contact_id', contactId))
  await run('tasks', db.from('crm_tasks').delete().eq('user_id', ownerId).eq('contact_id', contactId))
  await run('lifecycle', db.from('crm_lifecycle_history').delete().eq('user_id', ownerId).eq('contact_id', contactId))
  await run('conversations', db.from('conversation_assignments').delete().eq('owner_id', ownerId).eq('contact_id', contactId))
  await run('contact', db.from('contacts').delete().eq('user_id', ownerId).eq('id', contactId))
  return { label }
}

/** Logs a data subject request (best effort). */
export async function logPrivacyRequest(r: { ownerId: string; contactId: string | null; label: string | null; kind: 'export' | 'erase' | 'anonymise'; by: string; details?: Row; failed?: boolean }): Promise<void> {
  try {
    await supabaseAdmin().from('privacy_requests').insert({
      user_id: r.ownerId, contact_id: r.kind === 'erase' ? null : r.contactId, contact_label: r.label, kind: r.kind,
      status: r.failed ? 'failed' : 'completed', details: r.details || null, requested_by: r.by,
    })
  } catch { /* best effort */ }
}
