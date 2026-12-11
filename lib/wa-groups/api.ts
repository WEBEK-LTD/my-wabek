// Shared bits of the /api/wa-groups routes.
import type { NextApiResponse } from 'next'
import type { ChCtx } from '@/lib/channels/plan'
import { chDbError } from '@/lib/channels/plan'
import { usableInstance, type GroupRow } from './server'

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const GROUP_COLS = 'id, user_id, instance_id, jid, subject, description, size, is_admin, announce, inbox_enabled, unread, last_message_at, last_message_preview, synced_at, left_at'

/** A group of the owner on a number the acting person may use; writes 400/404 itself. */
export async function loadGroup(ctx: ChCtx, res: NextApiResponse, id: unknown): Promise<(GroupRow & Record<string, unknown>) | null> {
  if (typeof id !== 'string' || !UUID_RE.test(id)) { res.status(400).json({ error: 'Invalid group id', code: 'invalid_id' }); return null }
  const { data, error } = await ctx.db.from('wa_groups').select(GROUP_COLS).eq('id', id).eq('user_id', ctx.ownerId).maybeSingle()
  if (error) { chDbError(res, error, 'load group'); return null }
  if (!data || !(await usableInstance(ctx.db, ctx.ownerId, ctx.actorId, data.instance_id))) { res.status(404).json({ error: 'Group not found' }); return null }
  return data as unknown as GroupRow & Record<string, unknown>
}

/** Errors of the Baileys server, as a stable code for the dashboard. */
export function waServerError(res: NextApiResponse, e: unknown) {
  const msg = (e as Error)?.message || ''
  if (/not configured/i.test(msg)) return res.status(503).json({ error: 'WhatsApp Web server is not configured', code: 'wa_server_missing' })
  if (/not connected/i.test(msg)) return res.status(409).json({ error: 'This number is not connected', code: 'not_connected' })
  if (/Instance not found/i.test(msg)) return res.status(409).json({ error: 'This number has no live session', code: 'session_missing' })
  if (/\(404\)/.test(msg)) return res.status(502).json({ error: 'The WhatsApp Web server does not support groups yet', code: 'wa_server_outdated' })
  console.error('[wa-groups] server error:', msg)
  return res.status(502).json({ error: 'The WhatsApp Web server did not answer', code: 'wa_server_error' })
}

export const SEND_ERRORS: Record<string, number> = {
  not_in_group: 409, admins_only: 409, daily_cap: 429, not_connected: 409, session_missing: 409, send_failed: 502,
}

/** True for errors raised by lib/wa-web callWAServer (vs database errors). */
export const isWaServerError = (e: unknown) => /\[wa-web\]|WA_WEB_SERVER|WA Web server/.test((e as Error)?.message || '')
