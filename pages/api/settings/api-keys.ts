import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrPermission, generateApiKey } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { API_KEY_PERMISSIONS, isValidApiKeyPermission } from '@/lib/api-key-auth'
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { v4 as uuidv4 } from 'uuid'
import { audit } from '@/lib/governance/audit'

// Named API keys of the account. Owner, team admin, or a member with edit
// rights on Integrations.
//   GET  → { keys: [{ …, created_by, created_by_name }], available_permissions }
//   POST { name, permissions? } → { key (shown once), record }
// api_keys.created_by (migration 048) records WHO created the key (the team
// member's own id, or the owner's), so the keys of a removed member can be
// revoked (lib/api-key-auth.ts revokeMemberCreatedKeys). Before 048 the
// column is absent and keys are listed / created without it.
const COLS = 'id, name, key_prefix, permissions, last_used_at, is_active, created_at'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrPermission(req, res, 'integrations', 'edit')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    let { data, error } = await db.from('api_keys').select(`${COLS}, created_by`).eq('user_id', user.userId).order('created_at', { ascending: false })
    if (error && isMissingDbObject(error)) {
      warnMissingOnce('api_keys.created_by (048)', error)
      ;({ data, error } = await db.from('api_keys').select(COLS).eq('user_id', user.userId).order('created_at', { ascending: false }) as unknown as { data: typeof data; error: typeof error })
    }
    if (error) {
      console.error('[api-keys] list failed:', error.message)
      return res.status(500).json({ error: 'Could not load API keys' })
    }
    const rows = (data || []) as Array<Record<string, unknown>>
    const creatorIds = Array.from(new Set(rows.map(r => r.created_by).filter((v): v is string => typeof v === 'string' && !!v)))
    const names = new Map<string, string>()
    if (creatorIds.length) {
      const { data: people } = await db.from('users').select('id, name, email').in('id', creatorIds)
      for (const p of people || []) names.set(p.id as string, String(p.name || p.email || ''))
    }
    const keys = rows.map(r => ({
      ...r,
      created_by: (r.created_by as string | null | undefined) ?? null,
      created_by_name: typeof r.created_by === 'string' ? names.get(r.created_by) || null : null,
      created_by_owner: r.created_by ? r.created_by === user.userId : null,
    }))
    return res.status(200).json({ keys, available_permissions: API_KEY_PERMISSIONS })
  }

  if (req.method === 'POST') {
    // Permissions: 'send', 'contacts:read', 'contacts:write', 'otp' (default: all)
    const { name, permissions = [...API_KEY_PERMISSIONS] } = req.body || {}
    if (typeof name !== 'string' || !name.trim() || name.length > 100) return res.status(400).json({ error: 'Name required' })
    if (!Array.isArray(permissions) || !permissions.length || permissions.length > 20 || permissions.some(p => !isValidApiKeyPermission(p))) {
      return res.status(400).json({ error: `Invalid permissions. Allowed: ${API_KEY_PERMISSIONS.join(', ')}` })
    }

    const { key, prefix, hash } = generateApiKey()
    const row = {
      id: uuidv4(),
      user_id: user.userId,
      name: name.trim(),
      key_hash: hash,
      key_prefix: prefix,
      permissions: Array.from(new Set(permissions as string[])),
      is_active: true,
    }
    let { data, error } = await db.from('api_keys').insert({ ...row, created_by: user.actualUserId || user.userId }).select().single()
    if (error && isMissingDbObject(error)) {
      warnMissingOnce('api_keys.created_by (048)', error)
      ;({ data, error } = await db.from('api_keys').insert(row).select().single())
    }

    if (error || !data) {
      console.error('[api-keys] insert failed:', error?.message)
      return res.status(500).json({ error: 'Could not create API key' })
    }
    await audit(req, user, { action: 'create', entity_type: 'api_key', entity_id: String(data.id), summary: row.name, after: { permissions: row.permissions } })
    const { key_hash: _omit, ...record } = data as Record<string, unknown>
    return res.status(201).json({ key, record })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
