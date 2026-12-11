// POST /api/field/sync { ops: [{ op_id, kind: 'visit.create' | 'visit.update' | 'note.create' | 'location.set', … }] }
// Offline queue of the mobile app, applied in order, each op once. → { results: [{ op_id, ok, … }] }
import type { NextApiRequest, NextApiResponse } from 'next'
import { applySyncOps } from '@/lib/field-team/visits'
import { body, requireField, sendError } from '@/lib/field-team/server'

export const config = { api: { bodyParser: { sizeLimit: '2mb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const ctx = await requireField(req, res, 'map', { write: true })
  if (!ctx) return
  try {
    return res.status(200).json({ results: await applySyncOps(ctx, body(req).ops), server_time: new Date().toISOString() })
  } catch (e) {
    return sendError(res, e, 'field/sync')
  }
}
