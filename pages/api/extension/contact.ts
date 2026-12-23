import type { NextApiRequest, NextApiResponse } from 'next'
import { requireExtension, sendError } from '@/lib/extension/server'
import { findContactByPhone, panelFor } from '@/lib/extension/panel'
import { chatPhone } from '@/lib/extension/core'
import { setLifecycle } from '@/lib/crm/server'
import { isLifecycleStage } from '@/lib/crm/core'
import { checkPlanLimit } from '@/lib/middleware'
import { newContactFields, recordVisible } from '@/lib/governance/scope'
import { newContact } from '@/lib/outgoing-webhooks'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * GET   /api/extension/contact?phone=…          side-panel data for the open chat
 * POST  /api/extension/contact { phone, name }  add the chat as a contact (contacts: edit)
 * PATCH /api/extension/contact { contact_id, lifecycle_stage }  (crm: edit)
 * The extension only ever sends the open chat's number and name — never messages.
 * A customer the person may not see (record access, branches) is not shown or changed.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const method = String(req.method || 'GET')
  if (!['GET', 'POST', 'PATCH'].includes(method)) { res.setHeader('Allow', 'GET, POST, PATCH'); return res.status(405).json({ error: 'Method not allowed' }) }
  const ctx = await requireExtension(req, res, method === 'GET' ? undefined : method === 'POST' ? 'contacts' : 'crm')
  if (!ctx) return
  const b = (req.body || {}) as Record<string, unknown>
  try {
    if (method === 'GET') {
      const phone = chatPhone(req.query.phone)
      if (!phone) return res.status(400).json({ error: 'Type the number with its country code, for example +966 50 123 4567', code: 'invalid_phone' })
      if (!ctx.can('contacts', 'view') && !ctx.can('crm', 'view')) return res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
      return res.status(200).json(await panelFor(ctx, phone))
    }
    if (method === 'POST') {
      const phone = chatPhone(b.phone)
      if (!phone) return res.status(400).json({ error: 'Type the number with its country code, for example +966 50 123 4567', code: 'invalid_phone' })
      const existing = async () => {
        const c = await findContactByPhone(ctx, phone)
        if (!c) return false
        if (await recordVisible(ctx.access, 'contact', c.id)) res.status(200).json({ contact: c, created: false })
        else res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden' })
        return true
      }
      if (await existing()) return
      const limit = await checkPlanLimit(ctx.ownerId, 'contacts')
      if (!limit.allowed) return res.status(403).json({ error: 'Contact limit reached for your plan', code: 'contact_limit', limit: limit.limit })
      const name = String(b.name ?? '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 120) || null
      const row = { user_id: ctx.ownerId, phone, name, ...newContactFields(ctx.access) }
      const { data, error } = await ctx.db.from('contacts').insert({ ...row, source: 'manual', source_detail: { via: 'chrome_extension' } })
        .select('id, name, phone, email, tags, lifecycle_stage, lead_score, opted_out, created_at').single()
      if (error) {
        if ((error as { code?: string }).code === '23505' && await existing()) return
        // Older databases without contacts.source (migration 110).
        if (/source/.test(error.message || '')) {
          const r = await ctx.db.from('contacts').insert(row).select('id, name, phone, email, tags, opted_out, created_at').single()
          if (r.error) throw r.error
          await newContact(ctx.ownerId, r.data, 'extension')
          return res.status(201).json({ contact: r.data, created: true })
        }
        throw error
      }
      await newContact(ctx.ownerId, data, 'extension')
      return res.status(201).json({ contact: data, created: true })
    }
    const id = String(b.contact_id || '')
    if (!UUID_RE.test(id)) return res.status(400).json({ error: 'contact_id required' })
    if (!isLifecycleStage(b.lifecycle_stage)) return res.status(400).json({ error: 'Invalid lifecycle stage', code: 'invalid_stage' })
    const { data: own } = await ctx.db.from('contacts').select('id').eq('user_id', ctx.ownerId).eq('id', id).maybeSingle()
    if (!own || !(await recordVisible(ctx.access, 'contact', id))) return res.status(404).json({ error: 'Contact not found' })
    await setLifecycle(ctx.db, ctx.ownerId, [id], b.lifecycle_stage, ctx.actorId, 'manual')
    return res.status(200).json({ ok: true })
  } catch (e) {
    return sendError(res, e)
  }
}
