/**
 * Safe message insert helper.
 *
 * Tries to insert with all fields (including media_mime_type / media_filename
 * which were added in migration 020). If Supabase rejects because the
 * columns don't exist yet (migration not run), falls back to inserting
 * without those columns so the message is never lost.
 *
 * This makes the code forward-compatible with the migration and
 * backward-compatible with databases where it hasn't been run yet.
 */

import { supabaseAdmin } from './supabase'
import { v4 as uuidv4 } from 'uuid'

export interface MessageRow {
  id?: string
  user_id: string
  /** Null only for non-WhatsApp channels (migration 250). */
  instance_id: string | null
  contact_id: string | null
  wa_message_id: string | null
  direction: 'inbound' | 'outbound'
  type: string
  content: string
  status: string
  media_url?: string | null
  media_mime_type?: string | null
  media_filename?: string | null
  campaign_id?: string | null
  /** Recipient of an outbound message (messages.to_phone, 009); dropped by the fallback insert. */
  to_phone?: string | null
  meta?: Record<string, unknown>
  /** When it was written, for a message that arrived late (default: now). */
  created_at?: string
  /** Unified inbox (lib/channels, migration 250): set only for non-WhatsApp messages. */
  channel?: string
  channel_account_id?: string | null
}

function isUniqueViolation(error: { code?: string; message?: string } | null | undefined): boolean {
  return !!error && (error.code === '23505' || /duplicate key/i.test(error.message || ''))
}

// messages.type has a CHECK constraint (migration 020). Providers send more
// kinds than it allows (location, contacts, reaction, poll, button, order,
// unsupported…); inserting those raw failed and the message was lost. Map
// known aliases, store anything else as text and keep the original kind in
// meta.original_type so nothing is dropped.
export const STORED_MESSAGE_TYPES = ['text', 'image', 'video', 'audio', 'document', 'sticker', 'ptt', 'template', 'interactive', 'ai_reply'] as const
const TYPE_ALIASES: Record<string, string> = { voice: 'ptt', file: 'document', gif: 'video', button: 'interactive', list: 'interactive', buttons: 'interactive', nfm_reply: 'interactive' }

export function storedMessageType(raw: string | null | undefined): { type: string; original?: string } {
  const t = String(raw || 'text').trim().toLowerCase()
  if ((STORED_MESSAGE_TYPES as readonly string[]).includes(t)) return { type: t }
  const alias = TYPE_ALIASES[t]
  if (alias) return { type: alias, original: t }
  return { type: 'text', original: t }
}

/**
 * Insert a message row. `duplicate: true` means a row with the same
 * wa_message_id already exists (unique index) — callers processing inbound
 * webhooks use it to skip re-processing a redelivered message.
 */
export async function insertMessage(row: MessageRow): Promise<{ id: string; error?: string; duplicate?: boolean }> {
  const db = supabaseAdmin()
  const id = row.id || uuidv4()
  const kind = storedMessageType(row.type)
  if (kind.original) row = { ...row, type: kind.type, meta: { ...(row.meta || {}), original_type: kind.original } }

  // Full insert (migration 020 applied — columns exist)
  const full = {
    id,
    user_id:        row.user_id,
    instance_id:    row.instance_id,
    contact_id:     row.contact_id,
    wa_message_id:  row.wa_message_id,
    direction:      row.direction,
    type:           row.type || 'text',
    content:        row.content,
    status:         row.status,
    media_url:      row.media_url ?? null,
    media_mime_type: row.media_mime_type ?? null,
    media_filename: row.media_filename ?? null,
    ...(row.campaign_id ? { campaign_id: row.campaign_id } : {}),
    ...(row.to_phone ? { to_phone: row.to_phone } : {}),
    ...(row.created_at ? { created_at: row.created_at } : {}),
    ...(row.meta ? { meta: row.meta } : {}),
    ...(row.channel && row.channel !== 'whatsapp' ? { channel: row.channel, channel_account_id: row.channel_account_id ?? null } : {}),
  }

  const { error } = await db.from('messages').insert(full)

  if (!error) return { id }
  if (isUniqueViolation(error)) return { id, error: 'duplicate', duplicate: true }

  // If the error is about missing columns (migration not run yet),
  // retry without the new media columns so the message is never lost.
  const isColumnError =
    error.message?.includes('media_filename') ||
    error.message?.includes('media_mime_type') ||
    error.message?.includes('column') ||
    error.message?.includes('schema cache')

  if (isColumnError) {
    console.warn('[message-insert] media columns not in schema yet, retrying without them:', error.message)
    const fallback = {
      id,
      user_id:       row.user_id,
      instance_id:   row.instance_id,
      contact_id:    row.contact_id,
      wa_message_id: row.wa_message_id,
      direction:     row.direction,
      type:          row.type || 'text',
      content:       row.content,
      status:        row.status,
      media_url:     row.media_url ?? null,
      ...(row.campaign_id ? { campaign_id: row.campaign_id } : {}),
      ...(row.created_at ? { created_at: row.created_at } : {}),
      ...(row.meta ? { meta: row.meta } : {}),
      ...(row.channel && row.channel !== 'whatsapp' ? { channel: row.channel, channel_account_id: row.channel_account_id ?? null } : {}),
    }
    const { error: fallbackErr } = await db.from('messages').insert(fallback)
    if (fallbackErr) {
      if (isUniqueViolation(fallbackErr)) return { id, error: 'duplicate', duplicate: true }
      console.error('[message-insert] fallback insert also failed:', fallbackErr.message)
      return { id, error: fallbackErr.message }
    }
    return { id }
  }

  console.error('[message-insert] insert failed:', error.message)
  return { id, error: error.message }
}
