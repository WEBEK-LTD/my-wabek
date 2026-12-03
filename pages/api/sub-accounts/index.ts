import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole, hashPassword, generateApiKey } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getSetting } from '@/lib/settings'
import { checkPlanLimit, getSubAccountLink } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { v4 as uuidv4 } from 'uuid'

const PUBLIC_USER_FIELDS = 'id, name, email, is_active, created_at'

function limitInt(v: unknown, def: number): number {
  if (v === undefined || v === null || v === '') return def
  const n = parseInt(String(v), 10)
  if (!Number.isFinite(n) || n < -1) return def
  return Math.min(n, 10_000_000)
}

type DB = ReturnType<typeof supabaseAdmin>

/** The owner's sub-accounts (owner_id; parent_id before migration 043). */
async function listSubAccounts(db: DB, ownerId: string) {
  const sel = `*, user:user_id(${PUBLIC_USER_FIELDS})`
  let r = await db.from('sub_accounts').select(sel).eq('owner_id', ownerId).order('created_at')
  if (r.error && isMissingDbObject(r.error)) {
    r = await db.from('sub_accounts').select(sel).eq('parent_id', ownerId).order('created_at')
  }
  return r
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await listSubAccounts(db, user.userId)
    if (error) {
      console.error('[sub-accounts] list failed:', error.message)
      return res.status(500).json({ error: 'Could not load sub-accounts', code: 'load_failed' })
    }
    const accounts = ((data || []) as unknown as Record<string, unknown>[]).map(a => ({
      ...a,
      is_active: a.is_active !== false && a.status !== 'suspended',
    }))
    const lim = user.role === 'admin' ? { allowed: true, limit: -1, current: 0 } : await checkPlanLimit(user.userId, 'sub_accounts')
    return res.status(200).json({ accounts, limit: lim.limit, can_create: lim.allowed })
  }

  if (req.method === 'POST') {
    const { name, email, password, max_contacts, max_instances, max_messages_month, max_campaigns } = req.body || {}
    if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string' || !name.trim() || !email || !password) {
      return res.status(400).json({ error: 'name, email, password required', code: 'invalid_input' })
    }
    const cleanEmail = email.toLowerCase().trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 254) return res.status(400).json({ error: 'Invalid email', code: 'invalid_email' })
    if (password.length < 8 || password.length > 256) return res.status(400).json({ error: 'Password must be at least 8 characters', code: 'password_too_short' })

    // A sub-account cannot create sub-accounts of its own.
    if (await getSubAccountLink(user.userId)) {
      return res.status(403).json({ error: 'Sub-accounts cannot create sub-accounts', code: 'sub_account_nested' })
    }

    // Plan: max_sub_accounts (platform admins are not limited)
    if (user.role !== 'admin') {
      const lim = await checkPlanLimit(user.userId, 'sub_accounts')
      if (!lim.allowed) {
        return res.status(403).json({
          error: lim.limit > 0
            ? `Your plan allows ${lim.limit} sub-account(s). Upgrade your plan to add more.`
            : 'Sub-accounts are not included in your plan.',
          code: lim.limit > 0 ? 'sub_account_limit' : 'sub_accounts_not_in_plan',
          upgrade_required: true, limit: lim.limit, current: lim.current,
        })
      }
    }

    const allowReg = await getSetting('allow_registration', 'true')
    if (allowReg === 'false' || allowReg === false) {
      return res.status(403).json({ error: 'Creating new accounts is currently disabled', code: 'registration_disabled' })
    }

    const { data: existing, error: existingErr } = await db.from('users').select('id').eq('email', cleanEmail).maybeSingle()
    if (existingErr) {
      console.error('[sub-accounts] email lookup failed:', existingErr.message)
      return res.status(500).json({ error: 'Could not create sub-account', code: 'server_error' })
    }
    if (existing) return res.status(409).json({ error: 'Email already registered', code: 'email_taken' })

    const passwordHash = await hashPassword(password)
    const { key: apiKey } = generateApiKey()

    const { data: newUser, error: userError } = await db.from('users').insert({
      id: uuidv4(), email: cleanEmail, name: name.trim().slice(0, 100),
      password_hash: passwordHash, role: 'user',
      api_key: apiKey, is_active: true, is_verified: true,
    }).select(PUBLIC_USER_FIELDS).single()

    if (userError || !newUser) {
      console.error('[sub-accounts] user insert failed:', userError?.message)
      if (userError?.code === '23505') return res.status(409).json({ error: 'Email already registered', code: 'email_taken' })
      return res.status(500).json({ error: 'Could not create sub-account', code: 'server_error' })
    }

    const { data: subAccount, error: subError } = await db.from('sub_accounts').insert({
      id: uuidv4(), owner_id: user.userId, parent_id: user.userId, user_id: newUser.id,
      max_contacts: limitInt(max_contacts, -1),
      max_instances: limitInt(max_instances, 1),
      max_messages_month: limitInt(max_messages_month, 1000),
      max_campaigns: limitInt(max_campaigns, -1),
      is_active: true,
    }).select().single()

    if (subError || !subAccount) {
      console.error('[sub-accounts] insert failed:', subError?.message)
      // Roll back the login so the email is not left taken by an orphan user.
      const { error: rbErr } = await db.from('users').delete().eq('id', newUser.id)
      if (rbErr) console.error('[sub-accounts] rollback of user', newUser.id, 'failed:', rbErr.message)
      if (subError && isMissingDbObject(subError)) {
        return res.status(503).json({ error: 'Sub-accounts need database migration 043. Ask the platform admin to apply it.', code: 'migration_required' })
      }
      return res.status(500).json({ error: 'Could not create sub-account', code: 'server_error' })
    }
    return res.status(201).json({ account: { ...subAccount, user: newUser } })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
