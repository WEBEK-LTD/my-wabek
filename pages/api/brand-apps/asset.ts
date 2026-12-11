import type { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { uploadCrmFile, removeCrmFile } from '@/lib/crm-support/crm-storage'
import { checkAsset, type AssetKind } from '@/lib/brand-apps/assets'
import { customerCanEdit } from '@/lib/brand-apps/status'
import { brandAppGate, dbError, planError, withAssetUrls } from '@/lib/brand-apps/server'

export const config = { api: { bodyParser: { sizeLimit: '4mb' } } }

// POST /api/brand-apps/asset { kind: 'icon' | 'splash', file_base64 } — checked
// (format, size, dimensions, transparency) and stored in the private crm-files bucket.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()
  try {
    if (!(await brandAppGate(user.userId)).allowed) return res.status(403).json(planError('allow_branded_app'))
    const kind = req.body?.kind === 'icon' || req.body?.kind === 'splash' ? (req.body.kind as AssetKind) : null
    if (!kind) return res.status(400).json({ error: 'kind must be icon or splash', code: 'invalid_input' })
    const { data: row, error } = await db.from('brand_app_requests').select('*').eq('user_id', user.userId).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) throw error
    if (!row) return res.status(404).json({ error: 'Save the app details first', code: 'not_found' })
    if (!customerCanEdit(row.status)) return res.status(409).json({ error: 'The request is with the WABEK team and cannot be edited now', code: 'locked' })
    const buf = Buffer.from(String(req.body?.file_base64 || ''), 'base64')
    if (!buf.length) return res.status(400).json({ error: 'Empty file', code: 'asset_invalid', errors: ['not_image'] })
    const { info, errors } = checkAsset(kind, new Uint8Array(buf))
    if (errors.length || !info) return res.status(400).json({ error: 'The image does not meet the requirements', code: 'asset_invalid', errors })
    const path = `${user.userId}/brand-app/${kind}-${Date.now()}.png`
    if (!(await uploadCrmFile(path, buf, 'image/png'))) return res.status(500).json({ error: 'Upload failed', code: 'upload_failed' })
    const old = row[`${kind}_path`] as string | null
    const meta = { width: info.width, height: info.height, bytes: buf.length, mime: info.mime, alpha: info.alpha }
    const { data, error: upErr } = await db.from('brand_app_requests').update({ [`${kind}_path`]: path, [`${kind}_meta`]: meta, updated_at: new Date().toISOString() })
      .eq('id', row.id).eq('user_id', user.userId).select('*').single()
    if (upErr) throw upErr
    if (old && old !== path) await removeCrmFile(old)
    return res.status(200).json({ request: await withAssetUrls(data) })
  } catch (e) {
    return dbError(res, e, 'asset')
  }
}
