// Signed PDF of a contract — returns a 5-minute signed URL (private bucket).
// A missing PDF (e.g. generation failed at signing time) is rebuilt first.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, isUuid, requireCrm } from '@/lib/crm-support/server'
import { signedCrmUrl } from '@/lib/crm-support/crm-storage'
import { logContractEvent, regenerateSignedPdf, requestMeta, type ContractRow } from '@/lib/crm-support/contracts'
import { outOfScope } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const caller = await requireCrm(req, res, 'allow_esign', { write: false })
  if (!caller) return
  const { id } = req.query
  if (!isUuid(id)) return res.status(404).json({ error: 'Not found' })
  const { data, error } = await supabaseAdmin().from('contracts').select('*').eq('id', id).eq('user_id', caller.ownerId).maybeSingle()
  if (error) return dbFail(res, 'contract-download', error)
  if (!data || await outOfScope(caller.user, 'contract', id)) return res.status(404).json({ error: 'Not found' })
  const c = data as ContractRow
  if (c.status !== 'signed') return res.status(409).json({ error: 'The contract is not signed yet', code: 'not_signed' })
  let objectPath: string | null = c.signed_pdf_path || null
  if (!objectPath) {
    try { objectPath = (await regenerateSignedPdf(c))?.path || null } catch (e) { console.error('[contracts] regenerate failed:', e) }
  }
  if (!objectPath) return res.status(503).json({ error: 'The signed PDF is not available yet. Try again shortly.', code: 'pdf_unavailable' })
  const safeTitle = c.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 100) || 'contract'
  const url = await signedCrmUrl(objectPath, 300, `${safeTitle} (signed).pdf`)
  if (!url) return res.status(503).json({ error: 'The signed PDF is not available yet. Try again shortly.', code: 'pdf_unavailable' })
  await logContractEvent(c, 'downloaded', requestMeta(req), { by: caller.actorId })
  return res.status(200).json({ url, sha256: c.signed_pdf_hash })
}
