import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { sendError, str } from '@/lib/integrations/api'
import { importAuth } from '@/lib/integrations/import-server'
import { listHubspotContacts, verifyHubspot } from '@/lib/integrations/providers/hubspot'
import { CRM_CONNECTORS } from '@/lib/integrations/providers'
import { contextFor, getConnection } from '@/lib/integrations/server'
import { fetchHttp } from '@/lib/integrations/util'
import { ConnectorError, type NormalizedCustomer } from '@/lib/integrations/types'
import { IMPORT_HEADERS, fetchRestPage, isRestSource } from '@/lib/integrations/importers'

export const SOURCE_HEADERS = ['First name', 'Last name', 'Full name', 'Phone', 'Email', 'Company']

const toRow = (c: NormalizedCustomer & { company?: string }) => ({
  'First name': c.firstName || '', 'Last name': c.lastName || '', 'Full name': c.firstName || c.lastName ? '' : c.name,
  Phone: c.phone, Email: c.email || '', Company: c.company || '',
})

// POST /api/integrations/import/source — one page of contacts from an import source.
//   { source: 'hubspot', token, cursor? }      private-app token, used for this request only (never stored)
//   { source: 'zoho_crm', connection_id, cursor? }
//   { source: 'pipedrive', token }  · { source: 'salesforce', token, instance_url }  · { source: 'bitrix24', webhook_url }
//   { source: 'kommo', token, account }  · { source: 'zoho_bigin', token, dc }       (#130 — used for this request only, never stored)
// → { headers, rows, next } — the wizard calls again with `next` until it is null.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const user = await importAuth(req, res, db, false)
  if (!user) return
  try {
    const source = str(req.body?.source, 20)
    const cursor = str(req.body?.cursor, 500) || null
    if (source === 'hubspot') {
      const token = str(req.body?.token, 300)
      if (!token) return res.status(400).json({ error: 'Token required', code: 'missing_fields', fields: ['token'] })
      if (!cursor) await verifyHubspot(fetchHttp, token)
      const rows: Record<string, string>[] = []
      let next: string | null = cursor
      for (let i = 0; i < 10; i++) { // ≤ 1,000 per call
        const page = await listHubspotContacts(fetchHttp, token, next)
        rows.push(...page.items.map(toRow))
        next = page.next || null
        if (!next) break
      }
      return res.status(200).json({ headers: SOURCE_HEADERS, rows, next })
    }
    if (source === 'zoho_crm') {
      const row = await getConnection(user.userId, str(req.body?.connection_id, 40), db)
      if (!row || row.provider !== 'zoho_crm' || row.status === 'disconnected') return res.status(404).json({ error: 'Connect Zoho CRM first', code: 'not_found' })
      const ctx = await contextFor(row, db)
      const rows: Record<string, string>[] = []
      let next: string | null = cursor
      for (let i = 0; i < 5; i++) { // ≤ 1,000 per call
        const page = await CRM_CONNECTORS.zoho_crm!.listContacts(ctx, next, null)
        rows.push(...page.items.map(toRow))
        next = page.next || null
        if (!next) break
      }
      return res.status(200).json({ headers: SOURCE_HEADERS, rows, next })
    }
    if (isRestSource(source)) {
      const creds = {
        token: str(req.body?.token, 2000) || undefined, instance_url: str(req.body?.instance_url, 300) || undefined,
        webhook_url: str(req.body?.webhook_url, 300) || undefined, account: str(req.body?.account, 200) || undefined, dc: str(req.body?.dc, 10) || undefined,
      }
      const page = await fetchRestPage(source, fetchHttp, creds, cursor)
      return res.status(200).json({ headers: IMPORT_HEADERS, rows: page.rows, next: page.next, total: page.total ?? null })
    }
    return res.status(400).json({ error: 'Unknown source', code: 'invalid_input' })
  } catch (e) {
    if (e instanceof ConnectorError && e.code === 'missing_fields') return res.status(400).json({ error: e.message, code: 'missing_fields', fields: (e.detail as { fields?: string[] })?.fields })
    return sendError(res, e, 'import.source')
  }
}
