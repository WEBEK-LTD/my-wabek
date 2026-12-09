import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { authRateLimitAsync, hitRateLimit, getClientIp } from '@/lib/middleware'
import { sendPasswordResetLink } from '@/lib/auth-flows'

// Identical response whether or not the account exists (no enumeration).
const GENERIC = { success: true, message: 'If an account exists for this email, a reset link has been sent.' }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await authRateLimitAsync(req, res))) return

  const { email } = req.body || {}
  if (typeof email !== 'string' || !email.includes('@') || email.length > 254) {
    return res.status(400).json({ error: 'Email required' })
  }
  const normalized = email.toLowerCase().trim()

  const [ipOk, emailOk] = await Promise.all([
    hitRateLimit(`forgot:${getClientIp(req)}`, 10, 60 * 60),
    hitRateLimit(`forgot:${normalized}`, 3, 60 * 60),
  ])
  if (!ipOk || !emailOk) return res.status(200).json(GENERIC)

  try {
    const db = supabaseAdmin()
    const { data: user } = await db.from('users').select('id, email, name, is_active').eq('email', normalized).maybeSingle()
    if (!user || user.is_active === false) return res.status(200).json(GENERIC)

    // The link goes to the account's email address only. The phone number
    // stored on an account is never verified as belonging to its owner, so a
    // link that can take over the account is never sent there.
    await sendPasswordResetLink(user)
  } catch (err) {
    console.error('[forgot-password] error:', err)
  }

  return res.status(200).json(GENERIC)
}
