import { NextApiRequest, NextApiResponse } from 'next'
import { randomBytes } from 'crypto'
import { requireOwnerOrRole, generateApiKey } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { hashApiKey } from '@/lib/api-key-auth'
import { isMissingDbObject } from '@/lib/db-compat'
import { logAction, getClientIp } from '@/lib/middleware'
import { audit } from '@/lib/governance/audit'

// The account's default API key (users.api_key) — the ACCOUNT OWNER only: it
// is a full-access key (it can even link a Wix store), it cannot be scoped,
// and it is not tied to a team member, so it would outlive their membership.
// Members manage their own named keys (/api/settings/api-keys). It is NOT
// part of /api/auth/me, so it is not persisted in the browser's auth store.
//
//   GET                       → { api_key | null, prefix, hashed, disabled }
//   POST { action:'rotate' }  → new key, shown ONCE; the old one stops working
//   POST { action:'disable' } → the default key stops working (rotate to get a new one)
//
// Storage: a key created by rotation is stored as a SHA-256 hash
// (users.api_key_hash, migration 042) and users.api_key keeps only a
// placeholder "<prefix>:h:<random>" (the column is NOT NULL UNIQUE). Keys
// never rotated stay in plaintext and keep working until rotated — they are
// shown here so existing integrations can be copied. lib/api-key-auth.ts
// checks the hash first, then the plaintext column, and never accepts a
// placeholder (real keys contain no ':').

function placeholder(prefix: string): string {
  return `${prefix}:h:${randomBytes(16).toString('hex')}`
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()
  res.setHeader('Cache-Control', 'no-store')

  if (req.method === 'GET') {
    const { data, error } = await db.from('users').select('api_key').eq('id', user.userId).maybeSingle()
    if (error) return res.status(500).json({ error: 'Could not load the key' })
    const stored = String(data?.api_key || '')
    const disabled = stored.startsWith('wbk_disabled:')
    const hashed = !disabled && stored.includes(':')
    return res.status(200).json({
      api_key: stored && !stored.includes(':') ? stored : null,
      prefix: stored && !disabled ? stored.split(':')[0].slice(0, 12) : null,
      hashed,
      disabled,
    })
  }

  if (req.method === 'POST') {
    const action = req.body?.action
    if (action !== 'rotate' && action !== 'disable') return res.status(400).json({ error: 'action must be rotate or disable' })

    if (action === 'disable') {
      const value = `wbk_disabled:${randomBytes(16).toString('hex')}`
      let { error } = await db.from('users').update({ api_key: value, api_key_hash: null }).eq('id', user.userId)
      if (error && isMissingDbObject(error)) ({ error } = await db.from('users').update({ api_key: value }).eq('id', user.userId))
      if (error) {
        console.error('[default-api-key] disable failed:', error.message)
        return res.status(500).json({ error: 'Could not disable the key' })
      }
      await logAction({ userId: user.actualUserId || user.userId, action: 'default_api_key_disabled', resource: 'user', resourceId: user.userId, ipAddress: getClientIp(req) })
      await audit(req, user, { action: 'disable', entity_type: 'api_key', summary: 'default key' })
      return res.status(200).json({ success: true, disabled: true })
    }

    const { key, prefix } = generateApiKey()
    let { error } = await db.from('users').update({
      api_key: placeholder(prefix),
      api_key_hash: hashApiKey(key),
      api_key_rotated_at: new Date().toISOString(),
    }).eq('id', user.userId)
    let hashed = true
    if (error && isMissingDbObject(error)) {
      // Migration 042 not applied yet: rotate anyway, stored as before.
      hashed = false
      ;({ error } = await db.from('users').update({ api_key: key }).eq('id', user.userId))
    }
    if (error) {
      console.error('[default-api-key] rotate failed:', error.message)
      return res.status(500).json({ error: 'Could not rotate the key' })
    }
    await logAction({ userId: user.actualUserId || user.userId, action: 'default_api_key_rotated', resource: 'user', resourceId: user.userId, ipAddress: getClientIp(req) })
    await audit(req, user, { action: 'create', entity_type: 'api_key', summary: 'default key' })
    return res.status(200).json({ api_key: key, prefix, hashed })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
