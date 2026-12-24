import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth, hasPassword, getAuthUser, appendSetCookie } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'

// Never returned: password_hash, api_key, tokens or any other secret.
// Tried in order: a column missing from an older database (avatar_url before
// migration 043, language/timezone before 006) must not drop the others —
// otherwise Preferences always show en/UTC and the language reverts.
const BASE_COLUMNS = 'id, email, name, role, phone, otp_mode, is_verified, last_login_at, last_login_ip, last_login_device, created_at, sub_account_of'
const SELF_COLUMN_SETS = [
  `${BASE_COLUMNS}, language, timezone, avatar_url`,
  `${BASE_COLUMNS}, language, timezone`,
  BASE_COLUMNS,
]
const PLAN_COLUMNS = 'plan_id, trial_ends_at, plan_expires_at'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method === 'GET') {
    const user = await requireAuth(req, res)
    if (!user) return

    const db = supabaseAdmin()
    const selfId = user.actualUserId || user.userId

    let self: Record<string, unknown> | null = null
    let error: { message: string } | null = null
    for (const cols of SELF_COLUMN_SETS) {
      const r = await db.from('users').select(cols).eq('id', selfId).maybeSingle()
      self = r.data as Record<string, unknown> | null
      error = r.error
      if (!error || !isMissingDbObject(error)) break
    }
    if (error || !self) {
      if (error) console.error('[me] lookup failed:', error.message)
      return res.status(500).json({ error: 'Could not load profile' })
    }

    // Plan/feature state belongs to the account (the owner for team members).
    const { data: account } = await db.from('users')
      .select(`${PLAN_COLUMNS}, api_key`)
      .eq('id', user.userId)
      .maybeSingle()

    // Wix-origin accounts: looked up via the link table (users has no
    // wix_instance_id column). Used by the dashboard to redirect/hide
    // billing UI (Wix Internal Pricing requirement).
    const { data: wixLinks } = await db
      .from('wix_user_links')
      .select('wix_instance_id')
      .eq('user_id', user.userId)
      .order('connected_at', { ascending: false })

    // Whether this person can sign in with a password (OAuth sign-ups have
    // none until they set one in Settings → Security). The hash never leaves.
    const { data: pw } = await db.from('users').select('password_hash, phone, phone_verified').eq('id', selfId).maybeSingle()
    const passwordSet = hasPassword((pw as { password_hash?: string | null } | null)?.password_hash)

    const own = pw as { phone?: string | null; phone_verified?: string | null } | null
    const phoneVerified = !!own?.phone && own.phone === own.phone_verified

    const isOwner = !user.actualUserId
    const apiKey = (account as { api_key?: string | null } | null)?.api_key || null

    // Support access (admin "Log in as user"): what the dashboard banner shows.
    let impersonation: Record<string, unknown> | null = null
    if (user.impersonatedBy) {
      const { impersonationInfo } = await import('@/lib/impersonation/server')
      impersonation = await impersonationInfo(user)
    }

    res.setHeader('Cache-Control', 'no-store')
    return res.status(200).json({
      user: {
        ...self,
        role: user.role,
        plan_id: account?.plan_id ?? null,
        trial_ends_at: account?.trial_ends_at ?? null,
        plan_expires_at: account?.plan_expires_at ?? null,
        sub_account_of: user.actualUserId ? user.userId : null,
        member_role: user.memberRole || null,
        // Effective per-section levels (none/view/edit) — the dashboard hides what is 'none'.
        member_permissions: user.actualUserId ? (user.memberPermissions || null) : null,
        // The default API key itself is only available to the owner via
        // GET /api/settings/default-api-key.
        has_api_key: isOwner ? !!apiKey : undefined,
        api_key_prefix: isOwner && apiKey ? apiKey.slice(0, 12) : undefined,
        wix_instance_id: wixLinks?.[0]?.wix_instance_id || null,
        has_password: passwordSet,
        phone_verified: phoneVerified,
        impersonation,
      },
    })
  }

  if (req.method === 'POST') {
    // Sign-out also ends this session in the session list (governance; best effort).
    try {
      const r = await getAuthUser(req)
      if (r.ok && r.payload.impersonatedBy) {
        // Signing out of a support session ends it (audited) and drops the stored admin token.
        const { endOnSignOut } = await import('@/lib/impersonation/server')
        await endOnSignOut(req, res, r.payload)
      } else if (r.ok && r.payload.sid) {
        const { revokeSessions } = await import('@/lib/governance/sessions')
        const who = r.payload.actualUserId || r.payload.userId
        await revokeSessions({ ids: [r.payload.sid], userId: who, by: who })
      }
    } catch { /* the cookie is cleared either way */ }
    appendSetCookie(res, `wabek_token=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
