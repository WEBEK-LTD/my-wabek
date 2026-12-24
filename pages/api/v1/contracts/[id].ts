// GET /api/v1/contracts/:id — status of a contract, its audit trail and, once
// signed, a 5-minute download URL of the signed PDF.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isUuid } from '@/lib/crm-support/server'
import { v1ContractsAuth } from '@/lib/crm-support/contracts-api'
import { signedCrmUrl } from '@/lib/crm-support/crm-storage'
import { contractSummary, type ContractRow } from '@/lib/crm-support/contracts'
import { recordVisible } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') return res.status(405).json({ error: 'Method not allowed' })
  const auth = await v1ContractsAuth(req, res, 'contacts:read')
  if (!auth) return
  if (!isUuid(req.query.id)) return res.status(404).json({ error: 'Contract not found' })
  const db = supabaseAdmin()
  const { data, error } = await db.from('contracts').select('*').eq('id', req.query.id).eq('user_id', auth.ownerId).maybeSingle()
  if (error) { console.error('[v1:contracts] get failed:', error.message); return res.status(500).json({ error: 'Could not load the contract' }) }
  if (!data || !(await recordVisible(auth.access, 'contract', data.id))) return res.status(404).json({ error: 'Contract not found' })
  const c = data as ContractRow
  const { data: events } = await db.from('contract_events').select('type, ip, created_at').eq('contract_id', c.id).order('created_at')
  const pdfUrl = c.status === 'signed' && c.signed_pdf_path ? await signedCrmUrl(c.signed_pdf_path, 300, 'contract-signed.pdf') : null
  return res.status(200).json({ contract: contractSummary(c), events: events || [], signed_pdf_url: pdfUrl })
}
