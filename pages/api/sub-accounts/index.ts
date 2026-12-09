import { NextApiRequest, NextApiResponse } from 'next'
import crypto from 'crypto'
import { requireOwnerOrRole, hashPassword, generateApiKey } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getSetting } from '@/lib/settings'
import { checkPlanLimit, getSubAccountLink, hitRateLimit, ownerSubAccountCaps, parseSubAccountLimits, SubAccountLimits } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { sendEmail } from '@/lib/email'
import { renderEmail, getUserEmailLang } from '@/lib/email-templates'
import { v4 as uuidv4 } from 'uuid'

const PUBLIC_USER_FIELDS = 'id, name, email, is_active, is_verified, created_at'
const SET_PASSWORD_TTL_MS = 60 * 60 * 1000 // the password_reset email says "1 hour"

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

/**
 * Emails the new client a one-time link to choose their password (the same
 * token flow and email template as "forgot password"). The account stays
 * unverified until they sign in and confirm the emailed code, so an owner
 * cannot create a working login on someone else's address.
 */
async function sendSetPasswordLink(db: DB, newUser: { id: string; email: string; name: string | null }, ownerId: string): Promise<boolean> {
  try {
    const token = crypto.randomBytes(32).toString('hex')
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
    const { error } = await db.from('system_logs').insert({
      user_id: newUser.id,
      action: 'password_reset_token',
      resource: 'token_hash',
      resource_id: tokenHash,
      details: { expires_at: new Date(Date.now() + SET_PASSWORD_TTL_MS).toISOString(), reason: 'sub_account_created' },
    })
    if (error) {
      console.error('[sub-accounts] set-password token failed:', error.message)
      return false
    }
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com'
    const url = `${appUrl}/auth/reset-password?token=${token}`
    const mail = await renderEmail('password_reset', await getUserEmailLang(ownerId), { name: newUser.name || '', url })
    return await sendEmail({ to: newUser.email, subject: mail.subject, html: mail.html, text: mail.text })
  } catch (e) {
    console.error('[sub-accounts] set-password email failed:', e)
    return false
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()

  // The most this owner may give one sub-account (its own plan); none for platform admins.
  let caps: SubAccountLimits | null = null
  if (user.role !== 'admin') {
    try {
      caps = await ownerSubAccountCaps(user.userId)
    } catch (e) {
      console.error('[sub-accounts] plan lookup failed:', e)
      return res.status(500).json({ error: 'Could not load your plan', code: 'server_error' })
    }
  }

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
    // caps: -1 = unlimited; null = no cap at all (platform admin).
    return res.status(200).json({ accounts, limit: lim.limit, can_create: lim.allowed, caps })
  }

  if (req.method === 'POST') {
    const body = (req.body || {}) as Record<string, unknown>
    const { name, email, password } = body
    if (typeof name !== 'string' || typeof email !== 'string' || !name.trim() || !email) {
      return res.status(400).json({ error: 'name and email required', code: 'invalid_input' })
    }
    const cleanEmail = email.toLowerCase().trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 254) return res.status(400).json({ error: 'Invalid email', code: 'invalid_email' })
    // Optional (older clients send one): the client can always choose their own from the emailed link.
    if (password !== undefined && password !== null && password !== '') {
      if (typeof password !== 'string' || password.length < 8 || password.length > 256) {
        return res.status(400).json({ error: 'Password must be at least 8 characters', code: 'password_too_short' })
      }
    }

    const limits = parseSubAccountLimits(body, caps, true)
    if (!limits.ok) {
      const { ok: _ok, ...err } = limits
      return res.status(400).json(err)
    }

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
    // Each creation emails a stranger: keep it bounded.
    if (!(await hitRateLimit(`sub-create:${user.userId}`, 20, 60 * 60))) {
      return res.status(429).json({ error: 'Too many accounts created. Please try again later.', code: 'rate_limited' })
    }

    const { data: existing, error: existingErr } = await db.from('users').select('id').eq('email', cleanEmail).maybeSingle()
    if (existingErr) {
      console.error('[sub-accounts] email lookup failed:', existingErr.message)
      return res.status(500).json({ error: 'Could not create sub-account', code: 'server_error' })
    }
    if (existing) return res.status(409).json({ error: 'Email already registered', code: 'email_taken' })

    const passwordHash = await hashPassword(typeof password === 'string' && password ? password : crypto.randomBytes(32).toString('hex'))
    const { key: apiKey } = generateApiKey()

    // Unverified until the client confirms their email (code sent at first sign-in).
    const { data: newUser, error: userError } = await db.from('users').insert({
      id: uuidv4(), email: cleanEmail, name: name.trim().slice(0, 100),
      password_hash: passwordHash, role: 'user',
      api_key: apiKey, is_active: true, is_verified: false,
    }).select(PUBLIC_USER_FIELDS).single()

    if (userError || !newUser) {
      console.error('[sub-accounts] user insert failed:', userError?.message)
      if (userError?.code === '23505') return res.status(409).json({ error: 'Email already registered', code: 'email_taken' })
      return res.status(500).json({ error: 'Could not create sub-account', code: 'server_error' })
    }

    const { data: subAccount, error: subError } = await db.from('sub_accounts').insert({
      id: uuidv4(), owner_id: user.userId, parent_id: user.userId, user_id: newUser.id,
      ...limits.values,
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

    const inviteSent = await sendSetPasswordLink(db, newUser as { id: string; email: string; name: string | null }, user.userId)
    return res.status(201).json({ account: { ...subAccount, user: newUser }, invite_sent: inviteSent })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
