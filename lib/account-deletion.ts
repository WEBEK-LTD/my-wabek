// Account deletion request (web: /api/settings/delete-account, app:
// /api/mobile/delete-account). The owner confirms with their password
// (accounts created with Google / Apple / … without a password: the active
// session is the proof); the account is suspended immediately, every session
// is revoked, app push tokens are removed and the admins are told to complete
// the deletion (subscription, data). Team members cannot delete the owner's
// account.
import type { NextApiRequest, NextApiResponse } from 'next'
import { comparePassword, bumpTokenVersion, type JWTPayload } from './auth'
import { supabaseAdmin } from './supabase'
import { hitRateLimit, logAction, getClientIp } from './middleware'
import { sendAdminPush } from './mobile-push'

export async function handleAccountDeletion(
  req: NextApiRequest,
  res: NextApiResponse,
  user: JWTPayload,
  source: 'web' | 'mobile',
): Promise<void> {
  if (user.actualUserId) {
    res.status(403).json({ error: 'Only the account owner can delete the account', code: 'owner_only' })
    return
  }

  const { password, confirm } = (req.body || {}) as { password?: unknown; confirm?: unknown }
  if (confirm !== 'DELETE') {
    res.status(400).json({ error: 'Confirmation missing', code: 'confirm_required' })
    return
  }
  if (!(await hitRateLimit(`delete-account:${user.userId}`, 5, 15 * 60))) {
    res.status(429).json({ error: 'Too many attempts. Please try again later.', code: 'rate_limited' })
    return
  }

  const db = supabaseAdmin()
  const { data: row, error: rowErr } = await db.from('users').select('id, email, password_hash').eq('id', user.userId).maybeSingle()
  if (rowErr) {
    console.error('[delete-account] lookup failed:', rowErr.message)
    res.status(500).json({ error: 'Could not delete the account. Please contact support.', code: 'server_error' })
    return
  }
  if (!row) {
    res.status(404).json({ error: 'Account not found', code: 'not_found' })
    return
  }
  if (row.password_hash && !(await comparePassword(String(password ?? ''), row.password_hash))) {
    res.status(400).json({ error: 'Wrong password', code: 'wrong_password' })
    return
  }

  const now = new Date().toISOString()
  let { error } = await db.from('users').update({ is_active: false, deletion_requested_at: now }).eq('id', user.userId)
  if (error && /deletion_requested_at/.test(error.message || '')) {
    ;({ error } = await db.from('users').update({ is_active: false }).eq('id', user.userId))
  }
  if (error) {
    console.error('[delete-account] failed:', error.message)
    res.status(500).json({ error: 'Could not delete the account. Please contact support.', code: 'server_error' })
    return
  }
  await bumpTokenVersion(user.userId)
  const { error: tokErr } = await db.from('mobile_push_tokens').delete().eq('user_id', user.userId)
  if (tokErr && !/mobile_push_tokens/.test(tokErr.message || '')) console.error('[delete-account] push tokens:', tokErr.message)

  const { data: admins } = await db.from('users').select('id').eq('role', 'admin').limit(20)
  if (admins?.length) {
    const where = source === 'web' ? 'the dashboard' : 'the mobile app'
    const { error: nErr } = await db.from('notifications').insert(admins.map(a => ({
      user_id: a.id,
      type: 'warning',
      title: 'Account deletion requested',
      body: `${row.email} asked to delete their account from ${where}. Cancel billing and remove the data.`,
      link: `/admin/users?search=${encodeURIComponent(row.email)}`,
      is_read: false,
    })))
    if (nErr) console.error('[delete-account] admin notification failed:', nErr.message)
  }
  await sendAdminPush('deletion_request', { email: row.email })
  await logAction({ userId: user.userId, action: 'account_deletion_requested', details: { source }, ipAddress: getClientIp(req) })
  // This browser's session cookie is no longer valid (token version bumped).
  if (source === 'web') {
    res.setHeader('Set-Cookie', `wabek_token=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
  }
  res.status(200).json({ success: true })
}
