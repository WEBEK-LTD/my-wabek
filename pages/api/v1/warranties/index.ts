// Public API — warranties (#80). Auth like /api/v1/*: X-API-Key or Bearer.
//   GET  /api/v1/warranties?phone=&contact_id=&status=active|expiring|expired|void&limit=&page=   (contacts:read)
//   POST /api/v1/warranties { phone | contact_id, name?, product_name, serial_number?, purchase_date?, starts_on?, expires_on? | months, remind_days_before?, notes? }  (contacts:write)
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPlan, handleCors, rateLimitAsync, rateLimitByKey, contactLimitError } from '@/lib/middleware'
import { authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, PLAN_NO_API_ERROR, permissionDeniedError, MEMBER_FORBIDDEN_ERROR } from '@/lib/api-key-auth'
import { planAllows, PLAN_FEATURE_ERROR, isUuid } from '@/lib/crm-support/server'
import { effectivePermissions, levelAllows } from '@/lib/team-permissions'
import { accountToday, normalizePhone, parseWarrantyInput, upsertContactForRegistration } from '@/lib/crm-support/warranties'
import { warrantyState } from '@/lib/crm-support/warranty-dates'
import { phoneVariants } from '@/lib/wa-smart-send'
import { apiRecordAccess, applyContactAccess, innerContact, newContactFields, recordVisible } from '@/lib/governance/scope'
import { badParam } from '@/lib/api-params'
import { addDays } from '@/lib/reports/core/dates'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })
const STATES = ['active', 'expiring', 'expired', 'void'] as const
const COLUMNS = 'id, contact_id, product_name, serial_number, purchase_date, starts_on, expires_on, status, source, remind_days_before, reminder_sent_at, notes, created_at, updated_at, contacts(name, phone)'

function out(r: Record<string, any>, today: string) {
  const c = Array.isArray(r.contacts) ? r.contacts[0] : r.contacts
  const { contacts: _c, ...rest } = r
  return { ...rest, state: warrantyState(r as never, today), contact: c ? { id: r.contact_id, name: c.name, phone: c.phone } : null }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await ipLimiter(req, res))) return
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/warranties' })
  if (!auth) return res.status(401).json({ error: 'Invalid API key' })
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return
  if (!(await apiPlanAllowed(auth))) return res.status(403).json(PLAN_NO_API_ERROR)
  const write = req.method === 'POST'
  const perm = write ? 'contacts:write' : 'contacts:read'
  if (!apiKeyHasPermission(auth, perm)) return res.status(403).json(permissionDeniedError(perm))
  if (auth.actualUserId && auth.memberRole !== 'admin') {
    const perms = auth.memberPermissions || effectivePermissions(auth.memberRole || 'viewer', null)
    if (!levelAllows(perms.support, write ? 'edit' : 'view')) return res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' })
  }
  if (!planAllows(await getUserPlan(auth.userId), 'allow_warranties')) return res.status(403).json(PLAN_FEATURE_ERROR('allow_warranties'))

  const db = supabaseAdmin()
  const ownerId = auth.userId
  const [today, access] = await Promise.all([accountToday(ownerId), apiRecordAccess(auth)])
  const q = { ...req.query, ...(typeof req.body === 'object' && req.body ? req.body : {}) } as Record<string, unknown>

  // Resolve the contact from contact_id or phone.
  let contactId: string | null = null
  const notFound = () => res.status(404).json({ error: 'Contact not found', code: 'contact_not_found' })
  if (q.contact_id !== undefined) {
    if (!isUuid(q.contact_id)) return res.status(400).json({ error: 'Invalid contact_id' })
    const { data } = await db.from('contacts').select('id').eq('id', q.contact_id).eq('user_id', ownerId).maybeSingle()
    if (!data || !(await recordVisible(access, 'contact', data.id))) return notFound()
    contactId = data.id
  } else if (q.phone !== undefined) {
    const phone = normalizePhone(String(q.phone))
    if (!phone) return res.status(400).json({ error: 'Invalid phone (international format, digits only)' })
    const { data } = await db.from('contacts').select('id').eq('user_id', ownerId).in('phone', phoneVariants(phone)).limit(1)
    contactId = data?.[0]?.id || null
    if (contactId && !(await recordVisible(access, 'contact', contactId))) return notFound()
    if (write) {
      const c = await upsertContactForRegistration(ownerId, phone, typeof q.name === 'string' ? q.name.trim().slice(0, 120) : '', null, { ...newContactFields(access), source: 'api' })
      if (!c) return res.status(403).json(contactLimitError(0))
      contactId = c.id
    } else if (!contactId) return res.status(200).json({ warranties: [], total: 0 })
  }

  if (req.method === 'GET') {
    const limit = Math.min(Math.max(parseInt(String(q.limit || '100'), 10) || 100, 1), 500)
    const page = Math.max(parseInt(String(q.page || '1'), 10) || 1, 1)
    const status = typeof q.status === 'string' && q.status ? q.status : null
    if (status && !(STATES as readonly string[]).includes(status)) return badParam(res, 'status', STATES)
    // warrantyState() as a filter, so that the limit counts only what is asked for. "active" includes "expiring".
    const list = (select: string) => {
      let w = db.from('warranties').select(select, { count: 'exact' }).eq('user_id', ownerId)
      if (status === 'void') w = w.eq('status', 'void')
      else if (status) {
        w = w.neq('status', 'void')
        w = status === 'expired' ? w.lt('expires_on', today) : w.gte('expires_on', today)
        if (status === 'expiring') w = w.lte('expires_on', addDays(today, 30))
      }
      return w.order('expires_on', { ascending: true }).order('id').range((page - 1) * limit, page * limit - 1)
    }
    const { data, error, count } = await (contactId ? list(COLUMNS).eq('contact_id', contactId) : applyContactAccess(list(innerContact(COLUMNS, access)), access))
    if (error) return res.status(500).json({ error: 'Could not load warranties' })
    return res.status(200).json({ warranties: (data || []).map(r => out(r as Record<string, any>, today)), total: count || 0, page, limit })
  }

  if (!contactId) return res.status(400).json({ error: 'phone or contact_id required' })
  const parsed = parseWarrantyInput({ ...q, contact_id: contactId }, { partial: false, today })
  if (!parsed.ok) return res.status(400).json({ error: parsed.error, field: parsed.field })
  const { data, error } = await db.from('warranties').insert({ ...parsed.value, user_id: ownerId, source: 'api' }).select(COLUMNS).single()
  if (error) return res.status(500).json({ error: 'Could not create the warranty' })
  return res.status(201).json({ warranty: out(data as Record<string, any>, today) })
}
