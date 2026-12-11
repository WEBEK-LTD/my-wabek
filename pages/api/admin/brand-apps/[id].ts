import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { logAction } from '@/lib/middleware'
import { brandJson } from '@/lib/brand-apps/brand'
import { adminCanMove } from '@/lib/brand-apps/status'
import { addBrandEvent, buildConfigured, dbError, dispatchBuild, withAssetUrls } from '@/lib/brand-apps/server'

const storeUrl = (v: unknown, host: RegExp) => (typeof v === 'string' && v.trim() ? (host.test(v.trim()) ? v.trim().slice(0, 300) : undefined) : null)

// GET   /api/admin/brand-apps/:id                     → request (+ asset URLs), events, brand JSON
// PATCH /api/admin/brand-apps/:id { status?, note?, internal?, ios_store_url?, android_store_url? }
// POST  /api/admin/brand-apps/:id { action: 'build', platform, upload } → runs .github/workflows/mobile-brand-build.yml
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const id = String(req.query.id || '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid id' })
  const db = supabaseAdmin()
  try {
    const { data: row, error } = await db.from('brand_app_requests').select('*, owner:user_id(email, name)').eq('id', id).maybeSingle()
    if (error) throw error
    if (!row) return res.status(404).json({ error: 'Not found' })

    if (req.method === 'GET') {
      const { data: events } = await db.from('brand_app_events').select('*').eq('request_id', id).order('created_at', { ascending: false }).limit(100)
      return res.status(200).json({ request: await withAssetUrls(row), events: events || [], brand_json: brandJson(row), build: buildConfigured() })
    }

    if (req.method === 'PATCH') {
      const b = req.body || {}
      const now = new Date().toISOString()
      const patch: Record<string, unknown> = { updated_at: now }
      const status = typeof b.status === 'string' && b.status !== row.status ? b.status : null
      if (status) {
        if (!adminCanMove(row.status, status)) return res.status(409).json({ error: `Cannot move from ${row.status} to ${status}`, code: 'invalid_transition' })
        patch.status = status
        if (status === 'live') patch.live_at = now
      }
      const note = typeof b.note === 'string' ? b.note.trim().slice(0, 2000) : ''
      const internal = b.internal === true
      if (note && !internal) patch.status_note = note
      for (const [k, host] of [['ios_store_url', /^https:\/\/apps\.apple\.com\//], ['android_store_url', /^https:\/\/play\.google\.com\//]] as const) {
        if (b[k] === undefined) continue
        const v = storeUrl(b[k], host)
        if (v === undefined) return res.status(400).json({ error: `Invalid ${k}`, code: 'invalid_fields', fields: [k] })
        patch[k] = v
      }
      const { data, error: upErr } = await db.from('brand_app_requests').update(patch).eq('id', id).select('*, owner:user_id(email, name)').single()
      if (upErr) throw upErr
      if (status) await addBrandEvent(db, { request_id: id, user_id: row.user_id, kind: 'status', status, note: internal ? null : note || null, actor: 'admin', actor_id: admin.userId })
      else if (note) await addBrandEvent(db, { request_id: id, user_id: row.user_id, kind: 'note', note, internal, actor: 'admin', actor_id: admin.userId })
      await logAction({ userId: admin.userId, action: 'admin_brand_app_updated', resource: 'brand_app', details: { id, status } })
      return res.status(200).json({ request: await withAssetUrls(data) })
    }

    if (req.method === 'POST') {
      if (req.body?.action !== 'build') return res.status(400).json({ error: 'Unknown action' })
      if (!['requested', 'building', 'in_review', 'live'].includes(row.status)) return res.status(409).json({ error: 'Only submitted apps can be built', code: 'invalid_state' })
      if (!buildConfigured().dispatch || !buildConfigured().secret) return res.status(503).json({ error: 'Builds are not configured (BRAND_BUILD_GITHUB_TOKEN / BRAND_BUILD_SECRET)', code: 'build_not_configured' })
      const platform = ['both', 'android', 'ios'].includes(String(req.body?.platform)) ? (req.body.platform as 'both' | 'android' | 'ios') : 'both'
      const r = await dispatchBuild({ brandId: id, platform, upload: req.body?.upload === true })
      if (!r.ok) return res.status(502).json({ error: r.message, code: 'dispatch_failed' })
      await addBrandEvent(db, { request_id: id, user_id: row.user_id, kind: 'build', note: `dispatched (${platform})`, internal: true, actor: 'admin', actor_id: admin.userId })
      await logAction({ userId: admin.userId, action: 'admin_brand_app_build', resource: 'brand_app', details: { id, platform } })
      return res.status(202).json({ ok: true, actions_url: r.actionsUrl })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) {
    return dbError(res, e, 'admin.item')
  }
}
