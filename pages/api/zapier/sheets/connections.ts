import type { NextApiRequest, NextApiResponse } from 'next'
import { requireChannels, chDbError } from '@/lib/channels/plan'
import { parseServiceAccount } from '@/lib/automation-hooks/sheets-core'
import { publicConnection, revokeConnection, saveConnection, sealCredentials, testServiceAccount, type ConnectionRow } from '@/lib/automation-hooks/sheets'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// POST   /api/zapier/sheets/connections { kind: 'service_account', key_json }  connect a service account
//        (the key is checked with a token request, then sealed; share the spreadsheet with its client_email)
// DELETE /api/zapier/sheets/connections?id=   disconnect (its sync jobs are deleted; Google grant revoked)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST' && req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireChannels(req, res, { area: 'integrations', feature: 'allow_google_sheets', write: true })
  if (!ctx) return
  try {
    if (req.method === 'DELETE') {
      const id = String(req.query.id || '')
      if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
      const { data: conn } = await ctx.db.from('google_sheets_connections').select('*').eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
      if (!conn) return res.status(404).json({ error: 'Connection not found' })
      await revokeConnection(conn as ConnectionRow)
      const { error } = await ctx.db.from('google_sheets_connections').delete().eq('id', id).eq('user_id', ctx.ownerId)
      if (error) throw error
      return res.status(200).json({ deleted: true })
    }
    const body = (req.body || {}) as Record<string, unknown>
    if (body.kind !== 'service_account') return res.status(400).json({ error: 'kind must be service_account', code: 'invalid_kind' })
    const sa = parseServiceAccount(body.key_json)
    if (!sa) return res.status(400).json({ error: 'This is not a Google service-account key file', code: 'invalid_key' })
    if (!(await testServiceAccount(sa))) return res.status(400).json({ error: 'Google refused this key', code: 'key_rejected' })
    const row = await saveConnection(ctx.db, ctx.ownerId, ctx.actorId, 'service_account', sa.client_email, sealCredentials(ctx.ownerId, 'service_account', sa))
    return res.status(201).json({ connection: publicConnection(row) })
  } catch (e) {
    return chDbError(res, e, 'sheets connection')
  }
}
