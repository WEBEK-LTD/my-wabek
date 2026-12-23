// Data subject requests (#100): export everything stored about one contact,
// or erase / anonymise it. What is stored where: ./person-data.ts. Server-side only.
import { supabaseAdmin } from '../supabase'
import { isPlaceholderPhone } from '../channels/types'
import { chunks, runLimited } from '../contacts-query'
import { phoneForms } from '../portal/core'
import { buildZip } from './zip'
import { DATA_AREAS, PERSON_TABLES, actionOf, type EraseMode, type FileContext, type PersonTable, type Row, type StoredFile } from './person-data'
import { anonPhone, anonymisedContactPatch, maskPhone, type EraseArea } from './privacy-logic'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Filter = (q: any) => any
type Failure = { message: string; code?: string }

/** One person in one account. */
interface Scope extends FileContext {
  contact: Row
  /** Work stops here, before the request is cut off. */
  deadline: number
  /** Ids of the person's rows in a table of the list; read once. */
  ids: (table: string) => Promise<string[]>
}

const PAGE = 1000
/** Rows per kind of data in one export: the answer has to stay under the size limit of a response. */
const EXPORT_ROWS = 20_000

const failure = (table: string, e: Failure) => Object.assign(new Error(`${table}: ${e.message}`), { code: e.code })

async function openPerson(ownerId: string, contactId: string, seconds: number): Promise<Scope | null> {
  const db = supabaseAdmin()
  const [contact, instances] = await Promise.all([
    db.from('contacts').select('*').eq('user_id', ownerId).eq('id', contactId).maybeSingle(),
    db.from('whatsapp_instances').select('id').eq('user_id', ownerId),
  ])
  if (contact.error || instances.error) throw contact.error || instances.error
  if (!contact.data) return null
  const phone = String(contact.data.phone || ''), digits = isPlaceholderPhone(phone) ? '' : phone.replace(/\D/g, '')
  const email = String(contact.data.email || '').trim()
  const known = new Map<string, Promise<string[]>>()
  const s: Scope = {
    db, ownerId, contact: contact.data, deadline: Date.now() + seconds * 1000,
    instanceIds: (instances.data || []).map(i => String(i.id)),
    person: {
      id: contactId, placeholder: anonPhone(contactId), now: new Date().toISOString(), name: String(contact.data.name || '').trim(),
      phones: Array.from(new Set([phone, ...phoneForms(digits)])).filter(Boolean),
      emails: Array.from(new Set([email, email.toLowerCase()])).filter(Boolean),
    },
    ids: table => {
      if (!known.has(table)) known.set(table, readIds(s, PERSON_TABLES.find(t => t.table === table)!))
      return known.get(table)!
    },
  }
  return s
}

/** The queries that find the person's rows in a table: by contact and, for rows without a contact, by phone, e-mail or the record they belong to. */
async function filtersOf(s: Scope, t: PersonTable): Promise<Filter[]> {
  const contact = t.contact === undefined ? 'contact_id' : t.contact
  const own: Filter = q => q.eq(t.owner || 'user_id', s.ownerId)
  const unlinked: Filter = q => (contact ? own(q).is(contact, null) : own(q))
  const out: Filter[] = contact ? [q => own(q).eq(contact, s.person.id)] : []
  if (s.person.phones.length) for (const col of t.phone || []) out.push(q => unlinked(q).in(col, s.person.phones))
  if (t.email && s.person.emails.length) out.push(q => (t.phone || []).reduce((x, col) => x.is(col, null), unlinked(q)).in(t.email, s.person.emails))
  for (const [col, parent] of Object.entries(t.via || {})) {
    for (const ids of chunks(await s.ids(parent), 100)) out.push(q => unlinked(q).in(col, ids))
  }
  return out
}

/** The rows of one query, a page at a time in the order of the key. */
async function* pages(s: Scope, t: PersonTable, filter: Filter, cols: string): AsyncGenerator<Row[]> {
  const key = t.key || 'id'
  for (let after: unknown = null; ;) {
    if (Date.now() > s.deadline) throw new Error(`${t.table}: out of time`)
    const q = filter(s.db.from(t.table).select(cols))
    const { data, error } = await (after === null ? q : q.gt(key, after)).order(key).limit(PAGE) as { data: Row[] | null; error: Failure | null }
    // A table whose migration is not applied yet holds nothing.
    if (error && ['PGRST205', '42P01'].includes(error.code || '')) return
    if (error) throw failure(t.table, error)
    if (data?.length) yield data
    if (!data || data.length < PAGE) return
    after = data[data.length - 1][key]
  }
}

async function readIds(s: Scope, t: PersonTable): Promise<string[]> {
  const out: string[] = []
  for (const filter of await filtersOf(s, t)) for await (const rows of pages(s, t, filter, 'id')) out.push(...rows.map(r => r.id as string))
  return out
}

/** How many records of each kind are held about a contact. */
export async function countContactData(ownerId: string, contactId: string): Promise<Record<string, number>> {
  const s = await openPerson(ownerId, contactId, 20)
  const counts: Record<string, number> = {}
  if (!s) return counts
  await runLimited(PERSON_TABLES.filter(t => !t.minor), 12, async t => {
    for (const filter of await filtersOf(s, t)) {
      const { count, error } = await filter(s.db.from(t.table).select(t.key || 'id', { count: 'exact', head: true }))
      if (error) { console.error('[dsr] count', t.table, error.message); return }
      counts[t.area] = (counts[t.area] || 0) + (count || 0)
    }
  })
  return counts
}

// ── Export ───────────────────────────────────────────────────────────────────

const SECRET = /(token|secret|password|hash|api_key|otp)/i

/** All rows about a contact, by kind; `more` holds the kinds with more rows than one export takes. */
export async function collectContactData(ownerId: string, contactId: string): Promise<{ contact: Row | null; tables: Record<string, Row[]>; more: string[] }> {
  const s = await openPerson(ownerId, contactId, 20)
  const tables: Record<string, Row[]> = {}, more: string[] = []
  if (!s) return { contact: null, tables, more }
  await runLimited(PERSON_TABLES.filter(t => t.file !== false), 6, async t => {
    const rows: Row[] = [], name = t.file || t.table
    for (const filter of await filtersOf(s, t)) {
      for await (const page of pages(s, t, filter, '*')) {
        rows.push(...page.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !SECRET.test(k)))))
        if (rows.length >= EXPORT_ROWS) { more.push(name); break }
      }
      if (more.includes(name)) break
    }
    if (rows.length || t.file) tables[name] = rows.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))
  })
  // Clicks on the account's short links: no contact column, campaign links name the recipient by phone.
  if (s.person.phones.length) {
    const clicks = await s.db.from('link_clicks').select('id, clicked_at, country, user_agent, tracked_links!inner(user_id, short_code, original_url)')
      .eq('tracked_links.user_id', ownerId).in('contact_phone', s.person.phones).order('id').limit(PAGE)
    if (clicks.error) throw failure('link_clicks', clicks.error)
    if (clicks.data.length) tables.link_clicks = clicks.data
    if (clicks.data.length === PAGE) more.push('link_clicks')
  }
  return { contact: s.contact, tables, more }
}

/** A .zip with one JSON file per kind of data and a short README. */
export function contactExportZip(data: { contact: Row; tables: Record<string, Row[]>; more?: string[] }, meta: { account: string; generatedAt: string }): Buffer {
  const names = Object.keys(data.tables).sort()
  const readme = [
    'Personal data export',
    `Generated: ${meta.generatedAt}`,
    `Account: ${meta.account}`,
    '',
    'contact.json   — the contact record',
    ...names.map(k => `${k}.json — ${data.tables[k].length} record(s)${data.more?.includes(k) ? ' (there are more: this is the most that fits in one export)' : ''}`),
    '',
    'Each file is UTF-8 JSON. Dates are ISO 8601 (UTC).',
  ].join('\n')
  return buildZip([
    { name: 'README.txt', data: readme },
    { name: 'contact.json', data: JSON.stringify(data.contact, null, 2) },
    ...names.map(k => ({ name: `${k}.json`, data: JSON.stringify(data.tables[k], null, 2) })),
  ], new Date(meta.generatedAt))
}

// ── Erase / anonymise ────────────────────────────────────────────────────────

async function removeFiles(s: Scope, files: StoredFile[]): Promise<void> {
  const own = files.filter(f => (f.path.startsWith(`${s.ownerId}/`) || f.path.startsWith('inbound/')) && !f.path.includes('..'))
  for (const bucket of new Set(own.map(f => f.bucket))) {
    for (const list of chunks(Array.from(new Set(own.filter(f => f.bucket === bucket).map(f => f.path))), 200)) {
      const { error } = await s.db.storage.from(bucket).remove(list)
      if (error) throw failure(bucket, error)
    }
  }
}

/** Deletes the rows (no patch) or writes what `patchOf` returns; rows that are clean already are left alone. */
async function change(s: Scope, t: PersonTable, filter: Filter, rows: Row[], patchOf: ((r: Row) => Row) | null): Promise<number> {
  const key = t.key || 'id'
  const groups = new Map<string, { patch: Row | null; keys: unknown[] }>()
  for (const r of rows) {
    const patch = patchOf && patchOf(r)
    if (patch && Object.entries(patch).every(([k, v]) => JSON.stringify(v ?? null) === JSON.stringify(r[k] ?? null))) continue
    const same = JSON.stringify(patch)
    if (!groups.has(same)) groups.set(same, { patch, keys: [] })
    groups.get(same)!.keys.push(r[key])
  }
  const jobs = Array.from(groups.values()).flatMap(g => chunks(g.keys, 100).map(keys => ({ patch: g.patch, keys })))
  const run = (patch: Row | null, keys: unknown[]) => filter(patch ? s.db.from(t.table).update(patch) : s.db.from(t.table).delete()).in(key, keys) as PromiseLike<{ error: Failure | null }>
  await runLimited(jobs, 4, async ({ patch, keys }) => {
    const { error } = await run(patch, keys)
    if (error?.code === '23505' && patch) {
      // One row per phone in this table and two of the same person: each gets a placeholder of its own.
      for (const k of keys) {
        const one = await run(JSON.parse(JSON.stringify(patch).split(s.person.placeholder).join(anonPhone(String(k)))), [k])
        if (one.error) throw failure(t.table, one.error)
      }
    } else if (error) throw failure(t.table, error)
  })
  return jobs.reduce((n, j) => n + j.keys.length, 0)
}

async function cleanTable(s: Scope, t: PersonTable, mode: EraseMode): Promise<number> {
  const action = actionOf(t, mode)
  if (action === 'keep') return 0
  const patchOf = action === 'delete' ? null : (r: Row) => (typeof action === 'function' ? action(r, s.person) : action)
  const cols = Array.from(new Set([t.key || 'id', ...[t.cols, t.files?.cols].flatMap(c => c?.split(', ') || []), ...Object.keys(patchOf?.({}) || {})])).join(', ')
  const files = t.files
  let n = 0
  for (const filter of await filtersOf(s, t)) {
    // Rows with files go first: what is done stays done when the time runs out.
    const like = files?.like
    const passes: [Filter, boolean][] = like ? [[q => filter(q).like(...like), true], [filter, false]] : [[filter, !!files]]
    for (const [found, withFiles] of passes) {
      for await (const rows of pages(s, t, found, cols)) {
        if (withFiles) await removeFiles(s, await files!.of(rows, s))
        n += await change(s, t, found, rows, patchOf)
      }
    }
  }
  return n
}

/**
 * Anonymise: identifying values are removed everywhere, records are kept
 * (reports and order totals still add up). Erase: the contact and everything
 * that is only about them are deleted; deals, tickets, orders and other business
 * records stay without personal data. The consent log keeps the dated events
 * (legal evidence) with the phone masked.
 *
 * Every kind of data is tried, the answer tells what happened to each. The
 * contact goes last and only when nothing failed: it is what finds the rest
 * when the request is repeated.
 */
export async function eraseContact(ownerId: string, contactId: string, mode: EraseMode): Promise<{ label: string; areas: EraseArea[]; errors: string[] }> {
  const s = await openPerson(ownerId, contactId, 21)
  if (!s) throw Object.assign(new Error('Contact not found'), { status: 404 })
  const { db, person, contact } = s
  const areas: EraseArea[] = [], errors: string[] = []
  const step = async (key: string, run: (a: EraseArea) => Promise<void>) => {
    const a: EraseArea = { key, deleted: 0, cleaned: 0 }
    try { await run(a) } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
      a.failed = true
    }
    if (a.failed || a.deleted || a.cleaned) areas.push(a)
  }

  // The log, the notifications and the recycle bin name the person's records by id: they are cleaned while the records are still there.
  const ids = [contactId]
  await runLimited(PERSON_TABLES.filter(t => t.logged), 6, async t => { ids.push(...await s.ids(t.table)) })
  const words = [...person.phones, ...person.emails]
  const forget = async (part: string): Promise<number> => {
    const { data, error } = await db.rpc('governance_forget', { p_user: ownerId, p_part: part, p_ids: ids, p_words: words, p_name: person.name || null })
    if (error) throw failure(part, error)
    return Number(data) || 0
  }
  await Promise.all([
    step('bin', async a => { a.deleted = await forget('bin') }),
    step('logs', async a => {
      const n = await Promise.all([forget('previews').then(async x => x + await forget('notifications')), forget('jobs'), forget('audit'), forget('mentions')])
      a.deleted = n[0] + n[1]
      a.cleaned = n[2] + n[3]
    }),
  ])
  const wait = errors.length > 0

  await runLimited([...DATA_AREAS], 5, area => step(area, async a => {
    const tables = PERSON_TABLES.filter(t => t.area === area)
    if (wait) for (const t of tables) if (t.logged && (await s.ids(t.table)).length) throw new Error(`${area}: the logs come first`)
    for (const t of tables) {
      const n = await cleanTable(s, t, mode)
      if (!t.minor) a[actionOf(t, mode) === 'delete' ? 'deleted' : 'cleaned'] += n
    }
  }))

  if (errors.length) areas.push({ key: 'contact', deleted: 0, cleaned: 0, failed: true })
  else {
    await step('contact', async a => {
      const row = db.from('contacts')
      const { error } = await (mode === 'erase' ? row.delete() : row.update({ ...anonymisedContactPatch(contactId), updated_at: person.now })).eq('user_id', ownerId).eq('id', contactId)
      if (error) throw failure('contacts', error)
      a[mode === 'erase' ? 'deleted' : 'cleaned'] = 1
    })
  }
  const order = [...DATA_AREAS, 'bin', 'logs', 'contact'] as string[]
  return { label: maskPhone(contact.phone), areas: areas.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)), errors }
}

/** Logs a data subject request (best effort). */
export async function logPrivacyRequest(r: { ownerId: string; contactId: string | null; label: string | null; kind: 'export' | EraseMode; by: string; details?: Row; failed?: boolean }): Promise<void> {
  try {
    await supabaseAdmin().from('privacy_requests').insert({
      // After an erase there is no contact to point to.
      user_id: r.ownerId, contact_id: r.kind === 'erase' && !r.failed ? null : r.contactId, contact_label: r.label, kind: r.kind,
      status: r.failed ? 'failed' : 'completed', details: r.details || null, requested_by: r.by,
    })
  } catch { /* best effort */ }
}
