// Shared helpers for the /api/integrations/* routes (server-only).
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess, type JWTPayload } from '../auth'
import { isMissingDbObject } from '../db-compat'
import { errorText } from './server'
import { ConnectorError } from './types'

/** Session + team permission on the "connectors" section (view for GET, edit otherwise). */
export async function connectorAuth(req: NextApiRequest, res: NextApiResponse, opts: { write?: boolean } = {}): Promise<JWTPayload | null> {
  return requireMemberAccess(req, res, 'connectors', opts)
}

/** Uniform error answer: missing migration → 503, provider errors → 400/502 with a stable code. */
export function sendError(res: NextApiResponse, err: unknown, where: string) {
  if (isMissingDbObject(err)) {
    return res.status(503).json({ error: 'Connectors are not available yet (database migration 150 pending).', code: 'not_migrated' })
  }
  if (err instanceof ConnectorError) {
    const client = ['auth_failed', 'forbidden', 'not_supported', 'invalid_url', 'oauth_not_configured', 'invalid_input', 'not_found'].includes(err.code)
    return res.status(client ? 400 : 502).json({ error: errorText(err), code: err.code })
  }
  console.error(`[integrations] ${where}:`, (err as Error)?.message || err)
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' })
}

export const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
