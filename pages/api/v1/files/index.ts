// Public API — a customer's file library (#79), read-only.
//   GET /api/v1/files?contact_id= | ?phone=   (contacts:read)
// Each file has a `download_url` valid for 10 minutes.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPlan, handleCors, rateLimitAsync, rateLimitByKey } from '@/lib/middleware'
import { authenticateApiKey, apiKeyHasPermission, apiPlanAllowed, PLAN_NO_API_ERROR, permissionDeniedError, MEMBER_FORBIDDEN_ERROR } from '@/lib/api-key-auth'
import { planAllows, PLAN_FEATURE_ERROR, isUuid } from '@/lib/crm-support/server'
import { effectivePermissions, levelAllows } from '@/lib/team-permissions'
import { normalizePhone } from '@/lib/crm-support/warranties'
import { signedFileUrl } from '@/lib/crm-support/files-storage'
import { listFiles } from '@/lib/crm-support/files'
import { getAllowedInstances } from '@/lib/inbox-access'
import { phoneVariants } from '@/lib/wa-smart-send'
import { apiOutOfScope } from '@/lib/governance/scope'

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (handleCors(req, res)) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await ipLimiter(req, res))) return
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1/files' })
  if (!auth) return res.status(401).json({ error: 'Invalid API key' })
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return
  if (!(await apiPlanAllowed(auth))) return res.status(403).json(PLAN_NO_API_ERROR)
  if (!apiKeyHasPermission(auth, 'contacts:read')) return res.status(403).json(permissionDeniedError('contacts:read'))
  if (auth.actualUserId && auth.memberRole !== 'admin') {
    const perms = auth.memberPermissions || effectivePermissions(auth.memberRole || 'viewer', null)
    if (!levelAllows(perms.support, 'view')) return res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' })
  }
  if (!planAllows(await getUserPlan(auth.userId), 'allow_contact_files')) return res.status(403).json(PLAN_FEATURE_ERROR('allow_contact_files'))

  const db = supabaseAdmin()
  let contactId: string | null = null
  if (req.query.contact_id !== undefined) {
    if (!isUuid(req.query.contact_id)) return res.status(400).json({ error: 'Invalid contact_id' })
    const { data } = await db.from('contacts').select('id').eq('id', req.query.contact_id).eq('user_id', auth.userId).maybeSingle()
    if (!data) return res.status(404).json({ error: 'Contact not found', code: 'contact_not_found' })
    contactId = data.id
  } else if (req.query.phone !== undefined) {
    const phone = normalizePhone(String(req.query.phone))
    if (!phone) return res.status(400).json({ error: 'Invalid phone (international format, digits only)' })
    const { data } = await db.from('contacts').select('id').eq('user_id', auth.userId).in('phone', phoneVariants(phone)).limit(1)
    if (!data?.[0]) return res.status(404).json({ error: 'Contact not found', code: 'contact_not_found' })
    contactId = data[0].id
  } else {
    return res.status(400).json({ error: 'contact_id or phone required' })
  }
  if (await apiOutOfScope(auth, 'contact', contactId!)) return res.status(404).json({ error: 'Contact not found', code: 'contact_not_found' })

  try {
    const rows = await listFiles(auth.userId, 'id, contact_id, name, mime_type, size_bytes, category, source, note, created_at, storage_path, external_url', {
      contactId, instances: await getAllowedInstances(db, auth.actualUserId || auth.userId, auth.userId), limit: 200,
    })
    const files = await Promise.all(rows.map(async ({ storage_path, external_url, ...f }) => ({
      ...f,
      download_url: storage_path ? await signedFileUrl(String(storage_path), { expiresIn: 600, download: String(f.name) }) : external_url,
    })))
    return res.status(200).json({ files })
  } catch (e) {
    console.error('[v1/files] list failed:', (e as Error)?.message)
    return res.status(500).json({ error: 'Could not load files' })
  }
}
