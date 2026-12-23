// Field visits (roadmap #120) — server side: CRUD, route order, check-in /
// check-out, photos (private crm-files bucket), and the offline sync used by
// the mobile app (operations applied once; three-way merge on conflicts).
import { randomBytes } from 'crypto'
import { uploadCrmFile, signedCrmUrl, isSafeCrmPath } from '@/lib/crm-support/crm-storage'
import { haversineKm, isValidPoint, readPoint } from './core/route'
import { canMove, emptyVisit, mergeVisit, plausibleTime, visitState, type VisitState } from './core/visits'
import { setContactLocation } from './geo'
import { HttpError, badRequest, check, fieldRecords, isUuid, ownContact, str, type DB, type FieldCtx } from './server'
import { applyAccess } from '../governance/scope'
import { memberCan } from '../auth'
import { accountTz } from '../reports/server'
import { translate } from '../i18n-local'
import mapTexts from '@/locales/dashboard/field-team/map'

export const VISIT_COLUMNS = 'id, user_id, contact_id, company_id, rep_id, planned_date, route_position, status, purpose, outcome, checkin_at, checkin_lat, checkin_lng, checkin_accuracy_m, checkin_distance_m, checkout_at, checkout_lat, checkout_lng, notes, photos, client_id, version, created_by, updated_by, created_at, updated_at'

export interface VisitRow extends VisitState {
  id: string; user_id: string; contact_id: string | null; company_id: string | null; rep_id: string | null
  checkin_distance_m: number | null; client_id: string | null; version: number; created_by: string | null; updated_by: string | null; created_at: string; updated_at: string
}

const stateOf = (r: VisitRow): VisitState => visitState(r as unknown as Record<string, unknown>, emptyVisit())

/** A member who is not a manager only works on their own visits. */
export function canTouch(ctx: Pick<FieldCtx, 'isManager' | 'actorId'>, v: Pick<VisitRow, 'rep_id' | 'created_by'>): boolean {
  return ctx.isManager || v.rep_id === ctx.actorId || (!v.rep_id && v.created_by === ctx.actorId)
}

/** What the person may do with a visit; the page and the app show only that. */
export function visitRights(ctx: FieldCtx, v: Pick<VisitRow, 'rep_id' | 'created_by' | 'status'>): { can_edit: boolean; can_delete: boolean } {
  const can_edit = memberCan(ctx.user, 'field_team', 'POST') && canTouch(ctx, v)
  return { can_edit, can_delete: can_edit && (v.status !== 'done' || ctx.isManager) }
}

/** The times of a check-in that a status change takes away, as a line for the notes. */
async function earlierTimes(ctx: FieldCtx, v: VisitState): Promise<string | null> {
  if (!v.checkin_at && !v.checkout_at) return null
  const [tz, { data }] = await Promise.all([accountTz(ctx.db, ctx.ownerId), ctx.db.from('users').select('language').eq('id', ctx.ownerId).maybeSingle()])
  const lang = (data as { language?: string } | null)?.language || 'en'
  const at = (iso: string | null) => (iso ? new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : '—')
  return translate(mapTexts, lang, 'earlier_times', { in: at(v.checkin_at), out: at(v.checkout_at) })
}

export async function loadVisit(db: DB, ownerId: string, id: string): Promise<VisitRow | null> {
  if (!isUuid(id)) return null
  const r = await db.from('field_visits').select(VISIT_COLUMNS).eq('id', id).eq('user_id', ownerId).maybeSingle()
  return check(r) as VisitRow | null
}

/** Visits with the customer's name and phone and their pin. */
export async function withCustomers<T extends Pick<VisitRow, 'contact_id'>>(db: DB, ownerId: string, visits: T[]) {
  const ids = Array.from(new Set(visits.map(v => v.contact_id).filter((x): x is string => !!x)))
  const none = Promise.resolve({ data: [], error: null })
  const [cs, geo] = await Promise.all([
    ids.length ? db.from('contacts').select('id, name, phone, tags, lifecycle_stage').eq('user_id', ownerId).in('id', ids) : none,
    ids.length ? db.from('geo_locations').select('contact_id, lat, lng, address').in('contact_id', ids).eq('status', 'ok') : none,
  ])
  const cmap = new Map(((check(cs) || []) as { id: string }[]).map(c => [c.id, c]))
  const gmap = new Map(((check(geo) || []) as { contact_id: string }[]).map(g => [g.contact_id, g]))
  return visits.map(v => ({ ...v, contact: (v.contact_id && cmap.get(v.contact_id)) || null, location: (v.contact_id && gmap.get(v.contact_id)) || null }))
}

/** Rep id from a body: managers may pick any active member, others only themselves. */
async function repFor(ctx: FieldCtx, raw: unknown): Promise<string> {
  if (!raw || raw === 'me' || !ctx.isManager) return ctx.actorId
  if (!isUuid(raw)) throw badRequest('invalid_rep', 'Choose a team member', 'rep_id')
  if (raw === ctx.ownerId) return raw
  const { data } = await ctx.db.from('team_members').select('id').eq('owner_id', ctx.ownerId).eq('user_id', raw).eq('status', 'active').maybeSingle()
  if (!data) throw badRequest('invalid_rep', 'Choose a team member', 'rep_id')
  return raw
}

export const MAX_PLAN = 200

/** Plan visits for contacts (one per contact and day; an existing open visit is kept). */
export async function planVisits(ctx: FieldCtx, b: Record<string, unknown>): Promise<VisitRow[]> {
  const ids = Array.isArray(b.contact_ids) ? b.contact_ids : b.contact_id ? [b.contact_id] : []
  const contactIds = Array.from(new Set(ids.filter(isUuid)))
  if (!contactIds.length) throw badRequest('invalid_contact', 'Choose at least one customer', 'contact_id')
  if (contactIds.length > MAX_PLAN) throw badRequest('too_many_contacts', `Plan at most ${MAX_PLAN} visits at a time`, 'contact_ids')
  const date = typeof b.planned_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.planned_date) ? b.planned_date : null
  if (!date) throw badRequest('invalid_date', 'Choose a date', 'planned_date')
  const rep = await repFor(ctx, b.rep_id)
  const { data: own } = await applyAccess(ctx.db.from('contacts').select('id').eq('user_id', ctx.ownerId).in('id', contactIds), await fieldRecords(ctx), 'contact')
  const valid = new Set(((own || []) as { id: string }[]).map(c => c.id))
  const { data: existing } = await ctx.db.from('field_visits').select('contact_id').eq('user_id', ctx.ownerId).eq('planned_date', date).eq('rep_id', rep).in('contact_id', Array.from(valid)).in('status', ['planned', 'in_progress'])
  const have = new Set(((existing || []) as { contact_id: string }[]).map(v => v.contact_id))
  const rows = Array.from(valid).filter(id => !have.has(id)).map(id => ({
    user_id: ctx.ownerId, contact_id: id, rep_id: rep, planned_date: date, purpose: str(b.purpose, 200), created_by: ctx.actorId, updated_by: ctx.actorId,
  }))
  if (!rows.length) return []
  return check(await ctx.db.from('field_visits').insert(rows).select(VISIT_COLUMNS)) as VisitRow[]
}

/** Distance (m) between a check-in and the customer's point, when both are known. */
async function distanceToCustomer(db: DB, contactId: string | null, lat: number | null, lng: number | null): Promise<number | null> {
  if (!contactId || lat === null || lng === null) return null
  const { data } = await db.from('geo_locations').select('lat, lng, status').eq('contact_id', contactId).maybeSingle()
  const g = data as { lat: number | null; lng: number | null; status: string } | null
  if (!g || g.status !== 'ok' || !isValidPoint(g)) return null
  return Math.round(haversineKm({ lat, lng }, g as { lat: number; lng: number }) * 1000)
}

export interface UpdateResult { visit: VisitRow; conflicts: string[]; merged: boolean }

/**
 * Update a visit. With `base` (what the client last saw) a stale edit is
 * merged three-way instead of overwriting the office's changes; without it
 * the version must match (`base_version`) or the write is refused (409).
 */
export async function updateVisit(ctx: FieldCtx, v: VisitRow, b: Record<string, unknown>): Promise<UpdateResult> {
  if (!canTouch(ctx, v)) throw new HttpError(403, 'not_your_visit', 'This visit belongs to another team member')
  const server = stateOf(v)
  let next: VisitState
  let conflicts: string[] = []
  let merged = false
  const baseVersion = Number(b.base_version)
  if (b.base && typeof b.base === 'object') {
    const base = visitState(b.base as Record<string, unknown>, server)
    const local = visitState(b, base)
    const m = mergeVisit(base, local, server)
    next = m.merged
    conflicts = m.conflicts
    merged = Number.isInteger(baseVersion) && baseVersion !== v.version
  } else {
    if (Number.isInteger(baseVersion) && baseVersion !== v.version) throw new HttpError(409, 'version_conflict', 'This visit was changed by someone else. Reload and try again.', { visit: v })
    next = visitState(b, server)
  }
  if (!canMove(server.status, next.status, { reopen: ctx.isManager, started: !!server.checkin_at }) && !merged) throw badRequest('invalid_status', 'This status change is not allowed', 'status')
  if (!plausibleTime(next.checkin_at) && next.checkin_at !== server.checkin_at) throw badRequest('invalid_time', 'Check-in time is not plausible', 'checkin_at')
  if (!plausibleTime(next.checkout_at) && next.checkout_at !== server.checkout_at) throw badRequest('invalid_time', 'Check-out time is not plausible', 'checkout_at')
  // A visit opened again needs a new check-out, one that goes back to planned a new check-in
  // too. The times it had stay in the notes. (Undoing a skip on the phone keeps them.)
  const reopened = !merged && server.status === 'done' && (next.status === 'planned' || next.status === 'in_progress')
  if (reopened || (!b.base && b.status === 'planned' && server.status !== 'planned')) {
    const line = await earlierTimes(ctx, server)
    if (line) next.notes = [next.notes, line].filter(Boolean).join('\n\n').slice(0, 8000)
    next.checkout_at = next.checkout_lat = next.checkout_lng = null
    if (next.status === 'planned') next.checkin_at = next.checkin_lat = next.checkin_lng = next.checkin_accuracy_m = null
  }
  // Check-in / check-out imply the status.
  if (next.checkin_at && next.status === 'planned') next.status = 'in_progress'
  if (next.checkout_at && (next.status === 'planned' || next.status === 'in_progress')) next.status = 'done'
  const patch: Record<string, unknown> = { ...next, version: v.version + 1, updated_by: ctx.actorId, updated_at: new Date().toISOString() }
  if (ctx.isManager && b.rep_id !== undefined) patch.rep_id = await repFor(ctx, b.rep_id)
  if (next.checkin_at !== server.checkin_at) patch.checkin_distance_m = await distanceToCustomer(ctx.db, v.contact_id, next.checkin_lat, next.checkin_lng)
  const upd = check(await ctx.db.from('field_visits').update(patch).eq('id', v.id).eq('version', v.version).select(VISIT_COLUMNS).maybeSingle()) as VisitRow | null
  if (!upd) {
    // Lost a race: merge again on the fresh row (once).
    const fresh = await loadVisit(ctx.db, ctx.ownerId, v.id)
    if (!fresh || b.__retried) throw new HttpError(409, 'version_conflict', 'This visit was changed by someone else. Reload and try again.')
    return updateVisit(ctx, fresh, { ...b, base: b.base || stateOf(v), __retried: true })
  }
  // A check-in where the customer has no point yet gives them one.
  if (upd.contact_id && upd.checkin_at && upd.checkin_lat !== null && upd.checkin_lng !== null && server.checkin_at !== upd.checkin_at && (upd.checkin_accuracy_m ?? 999) <= 100) {
    const { data: g } = await ctx.db.from('geo_locations').select('status').eq('contact_id', upd.contact_id).maybeSingle()
    if (!g || (g as { status: string }).status !== 'ok') await setContactLocation(ctx.db, ctx.ownerId, upd.contact_id, { lat: upd.checkin_lat, lng: upd.checkin_lng, source: 'visit', accuracy_m: upd.checkin_accuracy_m })
  }
  return { visit: upd, conflicts, merged }
}

/** Save the order of a day's route (positions 1..n). */
export async function saveRouteOrder(ctx: FieldCtx, ids: unknown): Promise<number> {
  const list = Array.isArray(ids) ? ids.filter(isUuid).slice(0, 200) : []
  if (!list.length) return 0
  const { data } = await ctx.db.from('field_visits').select('id, rep_id, created_by').eq('user_id', ctx.ownerId).in('id', list)
  const allowed = new Set(((data || []) as Pick<VisitRow, 'id' | 'rep_id' | 'created_by'>[]).filter(v => canTouch(ctx, v)).map(v => v.id))
  let n = 0
  for (const [i, id] of list.entries()) {
    if (!allowed.has(id)) continue
    const { error } = await ctx.db.from('field_visits').update({ route_position: i + 1, updated_at: new Date().toISOString() }).eq('id', id)
    if (!error) n++
  }
  return n
}

// ── Photos ───────────────────────────────────────────────────────────────────

const PHOTO_MIMES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' }
export const MAX_PHOTO_BYTES = 6 * 1024 * 1024

function sniff(buf: Buffer): string | null {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  if (buf.slice(4, 12).toString('ascii').startsWith('ftyphei') || buf.slice(4, 12).toString('ascii').startsWith('ftypmif')) return 'image/heic'
  return null
}

/** Store a photo (base64 / data URL) for a visit; idempotent per op_id. */
export async function addVisitPhoto(ctx: FieldCtx, v: VisitRow, b: Record<string, unknown>): Promise<VisitRow> {
  if (!canTouch(ctx, v)) throw new HttpError(403, 'not_your_visit', 'This visit belongs to another team member')
  if (v.photos.length >= 20) throw badRequest('too_many_photos', 'A visit can have up to 20 photos')
  const raw = typeof b.data === 'string' ? b.data.replace(/^data:[^;]+;base64,/, '') : ''
  if (!raw || raw.length > Math.ceil(MAX_PHOTO_BYTES * 1.37)) throw badRequest('invalid_photo', 'Photo is missing or larger than 6 MB', 'data')
  const buf = Buffer.from(raw, 'base64')
  const mime = sniff(buf)
  if (!mime || buf.length > MAX_PHOTO_BYTES) throw badRequest('invalid_photo', 'Use a JPEG, PNG, WebP or HEIC photo up to 6 MB', 'data')
  const opId = typeof b.op_id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(b.op_id) ? b.op_id : null
  if (opId) {
    const { data: done } = await ctx.db.from('field_sync_ops').select('result').eq('user_id', ctx.ownerId).eq('op_id', opId).maybeSingle()
    if (done) return (await loadVisit(ctx.db, ctx.ownerId, v.id)) || v
  }
  const path = `${ctx.ownerId}/visits/${v.id.slice(0, 8)}-${randomBytes(6).toString('hex')}.${PHOTO_MIMES[mime]}`
  if (!(await uploadCrmFile(path, buf, mime))) throw new Error('photo upload failed')
  const takenAt = typeof b.taken_at === 'string' && !Number.isNaN(Date.parse(b.taken_at)) ? new Date(b.taken_at).toISOString() : new Date().toISOString()
  for (let i = 0; i < 3; i++) {
    const cur = await loadVisit(ctx.db, ctx.ownerId, v.id)
    if (!cur) throw new HttpError(404, 'not_found', 'Visit not found')
    const photos = [...(cur.photos || []), { path, taken_at: takenAt }]
    const upd = check(await ctx.db.from('field_visits').update({ photos, version: cur.version + 1, updated_by: ctx.actorId, updated_at: new Date().toISOString() })
      .eq('id', cur.id).eq('version', cur.version).select(VISIT_COLUMNS).maybeSingle()) as VisitRow | null
    if (upd) {
      if (opId) await ctx.db.from('field_sync_ops').insert({ user_id: ctx.ownerId, op_id: opId, actor_id: ctx.actorId, result: { visit_id: v.id, path } })
      return upd
    }
  }
  throw new HttpError(409, 'version_conflict', 'Please try again')
}

export async function photoUrls(v: Pick<VisitRow, 'photos' | 'user_id'>): Promise<{ path: string; url: string | null; taken_at: string | null }[]> {
  return Promise.all((v.photos || []).filter(p => isSafeCrmPath(p.path) && p.path.startsWith(`${v.user_id}/visits/`))
    .map(async p => ({ path: p.path, taken_at: p.taken_at, url: await signedCrmUrl(p.path, 900) })))
}

// ── Offline sync (mobile) ────────────────────────────────────────────────────

export interface SyncOp { op_id: string; kind: 'visit.update' | 'visit.create' | 'note.create' | 'location.set'; [k: string]: unknown }
export interface SyncResult { op_id: string; ok: boolean; duplicate?: boolean; code?: string; error?: string; visit?: VisitRow; conflicts?: string[]; client_id?: string; note_id?: string }

/**
 * Apply operations queued on a phone while offline, in order. Each op_id is
 * applied once (field_sync_ops); an op that fails for good (validation) is
 * reported and recorded, a transient failure is reported without recording
 * so the phone retries it.
 */
export async function applySyncOps(ctx: FieldCtx, ops: unknown): Promise<SyncResult[]> {
  const list = Array.isArray(ops) ? ops.slice(0, 100) : []
  const out: SyncResult[] = []
  const clientMap = new Map<string, string>() // client_id → visit id (visits created earlier in this batch)
  for (const raw of list) {
    const op = raw as SyncOp
    const opId = typeof op?.op_id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(op.op_id) ? op.op_id : null
    if (!opId) { out.push({ op_id: String(op?.op_id || ''), ok: false, code: 'invalid_op', error: 'op_id is required' }); continue }
    const { data: done } = await ctx.db.from('field_sync_ops').select('result').eq('user_id', ctx.ownerId).eq('op_id', opId).maybeSingle()
    if (done) { out.push({ op_id: opId, ok: true, duplicate: true, ...((done as { result: Record<string, unknown> }).result || {}) }); continue }
    try {
      const r = await applyOne(ctx, op, clientMap)
      await ctx.db.from('field_sync_ops').insert({ user_id: ctx.ownerId, op_id: opId, actor_id: ctx.actorId, result: { client_id: r.client_id, note_id: r.note_id, visit_id: r.visit?.id } })
      out.push({ op_id: opId, ...r })
    } catch (e) {
      if (e instanceof HttpError && e.status < 500 && e.status !== 409) {
        await ctx.db.from('field_sync_ops').insert({ user_id: ctx.ownerId, op_id: opId, actor_id: ctx.actorId, result: { failed: e.code } })
        out.push({ op_id: opId, ok: false, code: e.code, error: e.message })
      } else {
        out.push({ op_id: opId, ok: false, code: e instanceof HttpError ? e.code : 'retry', error: (e as Error)?.message || 'retry' })
      }
    }
  }
  return out
}

async function applyOne(ctx: FieldCtx, op: SyncOp, clientMap: Map<string, string>): Promise<Omit<SyncResult, 'op_id'>> {
  if (op.kind === 'visit.create') {
    const clientId = typeof op.client_id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(op.client_id) ? op.client_id : null
    if (!clientId) throw badRequest('invalid_client_id', 'client_id is required')
    const { data: prev } = await ctx.db.from('field_visits').select(VISIT_COLUMNS).eq('user_id', ctx.ownerId).eq('client_id', clientId).maybeSingle()
    if (prev) { clientMap.set(clientId, (prev as VisitRow).id); return { ok: true, duplicate: true, visit: prev as VisitRow, client_id: clientId } }
    const contact = await ownContact(ctx.db, ctx.ownerId, op.contact_id)
    if (!contact) throw badRequest('invalid_contact', 'Customer not found', 'contact_id')
    const st = visitState(op, emptyVisit())
    const row = check(await ctx.db.from('field_visits').insert({
      ...st, user_id: ctx.ownerId, contact_id: contact.id, rep_id: ctx.actorId, client_id: clientId, created_by: ctx.actorId, updated_by: ctx.actorId,
      status: st.checkout_at ? 'done' : st.checkin_at ? 'in_progress' : st.status,
      checkin_distance_m: await distanceToCustomer(ctx.db, contact.id, st.checkin_lat, st.checkin_lng),
    }).select(VISIT_COLUMNS).single()) as VisitRow
    clientMap.set(clientId, row.id)
    return { ok: true, visit: row, client_id: clientId }
  }
  if (op.kind === 'visit.update') {
    let id = typeof op.visit_id === 'string' ? op.visit_id : null
    if (!id && typeof op.client_id === 'string') {
      id = clientMap.get(op.client_id) || null
      if (!id) {
        const { data } = await ctx.db.from('field_visits').select('id').eq('user_id', ctx.ownerId).eq('client_id', op.client_id).maybeSingle()
        id = (data as { id: string } | null)?.id || null
      }
    }
    const v = id ? await loadVisit(ctx.db, ctx.ownerId, id) : null
    if (!v) throw badRequest('not_found', 'Visit not found')
    const changes = (op.changes && typeof op.changes === 'object' ? op.changes : {}) as Record<string, unknown>
    const r = await updateVisit(ctx, v, { ...changes, base: op.base && typeof op.base === 'object' ? op.base : stateOf(v), base_version: op.base_version })
    return { ok: true, visit: r.visit, conflicts: r.conflicts }
  }
  if (op.kind === 'note.create') {
    const contact = await ownContact(ctx.db, ctx.ownerId, op.contact_id)
    if (!contact) throw badRequest('invalid_contact', 'Customer not found', 'contact_id')
    const text = str(op.body, 5000)
    if (!text) throw badRequest('invalid_note', 'Note is empty', 'body')
    const createdAt = typeof op.created_at === 'string' && plausibleTime(op.created_at) ? new Date(op.created_at).toISOString() : new Date().toISOString()
    const { data, error } = await ctx.db.from('crm_notes').insert({ user_id: ctx.ownerId, contact_id: contact.id, author_id: ctx.actorId, body: text, created_at: createdAt }).select('id').single()
    if (error) check({ data, error })
    return { ok: true, note_id: (data as { id: string }).id }
  }
  if (op.kind === 'location.set') {
    const contact = await ownContact(ctx.db, ctx.ownerId, op.contact_id)
    if (!contact) throw badRequest('invalid_contact', 'Customer not found', 'contact_id')
    const p = readPoint(op.lat, op.lng)
    if (!p) throw badRequest('invalid_point', 'Invalid location')
    await setContactLocation(ctx.db, ctx.ownerId, contact.id, { ...p, source: 'manual', accuracy_m: Number(op.accuracy_m) || null }, { force: true })
    return { ok: true }
  }
  throw badRequest('invalid_op', 'Unknown operation')
}

// ── Offline pack (mobile): today's visits + the customers' cards ─────────────

export async function offlinePack(ctx: FieldCtx, date: string, scope: 'mine' | 'all') {
  let q = ctx.db.from('field_visits').select(VISIT_COLUMNS).eq('user_id', ctx.ownerId)
    .or(`planned_date.eq.${date},status.eq.in_progress`).order('route_position', { ascending: true, nullsFirst: false }).limit(200)
  if (scope === 'mine' || !ctx.isManager) q = q.eq('rep_id', ctx.actorId)
  const visits = check(await q) as VisitRow[]
  const ids = Array.from(new Set(visits.map(v => v.contact_id).filter((x): x is string => !!x)))
  const contacts: Record<string, unknown>[] = []
  if (ids.length) {
    const [{ data: cs }, { data: geo }, { data: notes }, { data: deals }] = await Promise.all([
      ctx.db.from('contacts').select('id, name, phone, email, tags, lifecycle_stage, lead_score, owner_id').eq('user_id', ctx.ownerId).in('id', ids),
      ctx.db.from('geo_locations').select('contact_id, lat, lng, address, status').in('contact_id', ids),
      ctx.db.from('crm_notes').select('id, contact_id, body, author_id, created_at').eq('user_id', ctx.ownerId).in('contact_id', ids).order('created_at', { ascending: false }).limit(ids.length * 5),
      ctx.db.from('crm_deals').select('id, contact_id, title, value, currency, status, stage:crm_stages(name)').eq('user_id', ctx.ownerId).in('contact_id', ids).eq('status', 'open').limit(ids.length * 5),
    ])
    const g = new Map(((geo || []) as { contact_id: string }[]).map(x => [x.contact_id, x]))
    for (const c of (cs || []) as { id: string }[]) {
      contacts.push({
        ...c, location: g.get(c.id) || null,
        notes: ((notes || []) as { contact_id: string }[]).filter(n => n.contact_id === c.id).slice(0, 5),
        deals: ((deals || []) as { contact_id: string }[]).filter(d => d.contact_id === c.id).slice(0, 5),
      })
    }
  }
  return { date, visits, contacts, generated_at: new Date().toISOString() }
}
