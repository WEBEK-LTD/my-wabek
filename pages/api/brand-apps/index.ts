import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { brandKeyFor, readyToSubmit, slugify, validateBrandApp } from '@/lib/brand-apps/brand'
import { customerCanEdit, customerCanSubmit } from '@/lib/brand-apps/status'
import { addBrandEvent, brandAppGate, dbError, planError, withAssetUrls } from '@/lib/brand-apps/server'

// Branded mobile app request of the signed-in reseller (owner only).
//   GET                         → { allowed, request, events }
//   PUT  { …form }              → save (draft / changes requested)
//   POST { action: 'submit' }   → send to the WABEK team (status requested)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()
  try {
    const gate = await brandAppGate(user.userId)
    const { data: row, error } = await db.from('brand_app_requests').select('*').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) throw error

    if (req.method === 'GET') {
      const { data: events } = row
        ? await db.from('brand_app_events').select('id, kind, status, note, actor, created_at').eq('request_id', row.id).eq('internal', false).order('created_at', { ascending: false }).limit(50)
        : { data: [] }
      return res.status(200).json({ allowed: gate.allowed, request: row ? await withAssetUrls(row) : null, events: events || [] })
    }
    if (!gate.allowed) return res.status(403).json(planError('allow_branded_app'))

    if (req.method === 'PUT') {
      if (row && !customerCanEdit(row.status)) return res.status(409).json({ error: 'The request is with the WABEK team and cannot be edited now', code: 'locked' })
      if (!row && gate.max >= 0) {
        const { count } = await db.from('brand_app_requests').select('id', { count: 'exact', head: true }).eq('user_id', user.userId)
        if ((count || 0) >= gate.max) return res.status(403).json({ error: 'Your plan’s branded app limit is reached', code: 'limit_reached', max: gate.max })
      }
      const v = validateBrandApp({ ...req.body, slug: req.body?.slug || slugify(String(req.body?.app_name || '')) })
      if (!v.ok) return res.status(400).json({ error: 'Check the highlighted fields', code: 'invalid_fields', fields: v.fields })
      const now = new Date().toISOString()
      if (row) {
        const { data, error: upErr } = await db.from('brand_app_requests').update({ ...v.value, updated_at: now }).eq('id', row.id).eq('user_id', user.userId).select('*').single()
        if (upErr) throw upErr
        return res.status(200).json({ request: await withAssetUrls(data) })
      }
      let key = brandKeyFor(v.value.slug)
      const { data: clash } = await db.from('brand_app_requests').select('id').eq('brand_key', key).maybeSingle()
      if (clash) key = `${key.slice(0, 24)}_${Math.random().toString(36).slice(2, 7).toUpperCase()}`
      const { data, error: insErr } = await db.from('brand_app_requests').insert({ ...v.value, brand_key: key, user_id: user.userId, created_by: user.actualUserId || null }).select('*').single()
      if (insErr) throw insErr
      await addBrandEvent(db, { request_id: data.id, user_id: user.userId, kind: 'status', status: 'draft', actor: 'customer', actor_id: user.actualUserId || user.userId })
      return res.status(201).json({ request: await withAssetUrls(data) })
    }

    if (req.method === 'POST') {
      if (req.body?.action !== 'submit') return res.status(400).json({ error: 'Unknown action', code: 'invalid_input' })
      if (!row) return res.status(404).json({ error: 'Save the app details first', code: 'not_found' })
      if (!customerCanSubmit(row.status)) return res.status(409).json({ error: 'Already submitted', code: 'locked' })
      const missing = readyToSubmit(row)
      if (missing.length) return res.status(400).json({ error: 'Upload the icon and the splash image first', code: 'missing_assets', fields: missing })
      const v = validateBrandApp(row)
      if (!v.ok) return res.status(400).json({ error: 'Check the highlighted fields', code: 'invalid_fields', fields: v.fields })
      const now = new Date().toISOString()
      const { data, error: upErr } = await db.from('brand_app_requests').update({ status: 'requested', submitted_at: now, updated_at: now }).eq('id', row.id).eq('user_id', user.userId).select('*').single()
      if (upErr) throw upErr
      await addBrandEvent(db, { request_id: row.id, user_id: user.userId, kind: 'status', status: 'requested', actor: 'customer', actor_id: user.actualUserId || user.userId })
      await logAction({ userId: user.actualUserId || user.userId, action: 'brand_app_requested', resource: 'brand_app', details: { id: row.id } })
      return res.status(200).json({ request: await withAssetUrls(data) })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return dbError(res, e, 'request')
  }
}
