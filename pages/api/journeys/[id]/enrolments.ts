import type { NextApiRequest, NextApiResponse } from 'next'
import { requireJourneys, sendError, isUuid, check } from '@/lib/journeys/server'
import { getJourney } from '@/lib/journeys/store'
import { enrolMany, processEnrolment, type JourneyRow } from '@/lib/journeys/runtime'
import { toLatinDigits } from '@/lib/bot-text'
import { applyContactAccess, idsInAccess, innerContact, outOfScope, recordAccess } from '@/lib/governance/scope'

const PAGE = 100

/**
 * GET    /api/journeys/:id/enrolments?status=&q=&cursor=   enrolments, newest first, 100 at a time;
 *        q = part of a name or number, cursor = `next_cursor` of the answer before (null: that was all)
 *        ?enrolment=<id>   the step trace of one enrolment
 * POST   /api/journeys/:id/enrolments { contact_ids: [] }   enrol contacts by hand (max 100)
 * DELETE /api/journeys/:id/enrolments?enrolment=<id>        stop one enrolment
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const write = req.method !== 'GET'
  const ctx = await requireJourneys(req, res, 'journeys', { write, lapsed: req.method !== 'POST' })
  if (!ctx) return
  const id = String(req.query.id || '')
  if (!isUuid(id)) return res.status(404).json({ error: 'Journey not found', code: 'not_found' })
  const { db, userId } = ctx
  try {
    const j = await getJourney(db, userId, id)
    const access = await recordAccess(ctx.user)
    const enrolmentHidden = async (eid: string) => {
      if (!access.limited) return false
      const { data } = await db.from('journey_enrolments').select('contact_id').eq('id', eid).eq('journey_id', id).eq('user_id', userId).maybeSingle()
      return !!data && outOfScope(ctx.user, 'contact', data.contact_id as string | null)
    }
    if (req.method === 'GET') {
      const eid = String(req.query.enrolment || '')
      if (isUuid(eid)) {
        if (await enrolmentHidden(eid)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
        const events = check(await db.from('journey_events').select('id, node_id, kind, detail, created_at').eq('enrolment_id', eid).eq('user_id', userId).order('created_at', { ascending: true }).limit(300))
        return res.status(200).json({ events })
      }
      const find = String(req.query.q || '').trim().slice(0, 80)
      // Digits with the usual signs around them are a number, anything else a name.
      const digits = /^[+\d\s().-]+$/.test(toLatinDigits(find)) ? toLatinDigits(find).replace(/\D/g, '').replace(/^0+/, '') : ''
      const byName = !!find && !digits
      const cols = 'id, version, contact_id, phone, status, current_node, wait_until, wait_event, entered_at, finished_at, last_error, trigger_source'
      let q = applyContactAccess(db.from('journey_enrolments').select(byName ? `${cols}, contacts!inner(id)` : innerContact(cols, access))
        .eq('journey_id', id).eq('user_id', userId), access).order('entered_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE)
      if (byName) q = q.ilike('contacts.name', `%${find.replace(/[\\%_]/g, '\\$&')}%`)
      if (digits) q = q.like('phone', `%${digits}%`)
      const [at, last] = String(req.query.cursor || '').split('|')
      if (isUuid(last) && /^[0-9T:.+Z-]{10,40}$/.test(at)) q = q.or(`entered_at.lt."${at}",and(entered_at.eq."${at}",id.lt.${last})`)
      const st = String(req.query.status || '')
      if (['active', 'waiting', 'completed', 'converted', 'exited', 'failed', 'cancelled'].includes(st)) q = q.eq('status', st)
      const rows = check(await q) as unknown as Array<Record<string, unknown>>
      const cids = Array.from(new Set(rows.map(r => r.contact_id).filter(Boolean))) as string[]
      const names: Record<string, string | null> = {}
      if (cids.length) {
        const { data } = await db.from('contacts').select('id, name').eq('user_id', userId).in('id', cids)
        for (const c of data || []) names[c.id as string] = (c.name as string) || null
      }
      const end = rows.length === PAGE ? rows[PAGE - 1] : null
      return res.status(200).json({
        enrolments: rows.map(({ contacts: _c, ...r }) => ({ ...r, contact_name: r.contact_id ? names[r.contact_id as string] ?? null : null })),
        next_cursor: end ? `${end.entered_at}|${end.id}` : null,
      })
    }
    if (req.method === 'POST') {
      const ids = Array.isArray((req.body || {}).contact_ids) ? ((req.body.contact_ids as unknown[]).filter(isUuid) as string[]).slice(0, 100) : []
      if (!ids.length) return res.status(400).json({ error: 'Pick at least one contact', code: 'invalid_fields', fields: ['contact_ids'] })
      if (j.status !== 'active') return res.status(409).json({ error: 'Publish and start the journey first', code: 'not_active' })
      // A few start right away, as far as the time goes; the runner takes the first step of the others.
      const allowed = await idsInAccess(access, 'contact', ids)
      const later = allowed.length > 10
      const rows = await enrolMany(db, j as unknown as JourneyRow, allowed.map(contact_id => ({ contact_id })), { source: 'manual', later })
      const out: Record<string, number> = { enrolled: 0 }
      if (allowed.length < ids.length) out.not_found = ids.length - allowed.length
      for (const r of rows) {
        const k = r.id ? 'enrolled' : r.result === 'no_contact' ? 'not_found' : r.result
        out[k] = (out[k] || 0) + 1
      }
      const until = Date.now() + 5000
      for (const r of rows) if (r.id && !later && Date.now() < until) await processEnrolment(db, r.id, { kind: 'start' }, until)
      return res.status(200).json(out)
    }
    if (req.method === 'DELETE') {
      const eid = String(req.query.enrolment || '')
      if (!isUuid(eid)) return res.status(400).json({ error: 'Enrolment id required', code: 'invalid_fields' })
      if (await enrolmentHidden(eid)) return res.status(404).json({ error: 'Not found', code: 'not_found' })
      check(await db.from('journey_enrolments').update({ status: 'cancelled', finished_at: new Date().toISOString(), last_error: 'stopped_by_user', locked_until: null })
        .eq('id', eid).eq('journey_id', id).eq('user_id', userId).in('status', ['active', 'waiting']))
      return res.status(200).json({ ok: true })
    }
    res.setHeader('Allow', 'GET, POST, DELETE')
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
