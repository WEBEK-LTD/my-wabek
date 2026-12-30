import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { getClientIp, hitRateLimit } from '@/lib/middleware'
import { isDevicePushToken, PUSH_LOCALES } from '@/lib/mobile-push'
import { isMissingDbObject } from '@/lib/db-compat'

// Mobile app push token.
//   POST   {token, provider: apns|fcm, platform, locale, prefs?}  → register / refresh (after sign-in, on app start)
//   PUT    {token, locale?, prefs?}           → language or notification switches changed
//   DELETE {token}                            → sign-out; needs no session, because the app also calls it when
//                                               its session has just ended (only the phone knows its own token)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = supabaseAdmin()
  const body = (req.body || {}) as Record<string, unknown>
  const token = body.token
  // POST names the provider; PUT / DELETE only identify an already-registered token.
  const provider = body.provider === 'apns' ? 'apns' : body.provider === 'fcm' ? 'fcm' : null
  const valid = req.method === 'POST'
    ? isDevicePushToken(token, provider)
    : typeof token === 'string' && (isDevicePushToken(token, 'apns') || isDevicePushToken(token, 'fcm'))

  if (req.method === 'DELETE' && valid) {
    if (!(await hitRateLimit(`push-unregister:${getClientIp(req)}`, 60, 15 * 60))) return res.status(429).json({ error: 'Too many requests. Please try again later.', code: 'rate_limited' })
    const { error } = await db.from('mobile_push_tokens').delete().eq('token', token)
    if (error && !isMissingDbObject(error)) {
      console.error('[mobile/push-token] delete failed:', error.message)
      return res.status(500).json({ error: 'Could not remove the push token' })
    }
    return res.status(200).json({ success: true })
  }

  const user = await requireAuth(req, res)
  if (!user) return
  if (!valid) return res.status(400).json({ error: 'Invalid push token' })

  // en / ar from the current app; fr / tr accepted for newer builds (lib/mobile-push.ts has all four).
  const locale = (PUSH_LOCALES as readonly unknown[]).includes(body.locale) ? (body.locale as string) : 'en'
  const prefs: Record<string, boolean> = {}
  if (body.prefs && typeof body.prefs === 'object') {
    // `reply`: this build answers from the notification (lib/mobile-push.ts).
    for (const k of ['messages', 'numbers', 'campaigns', 'reply']) {
      const v = (body.prefs as Record<string, unknown>)[k]
      if (typeof v === 'boolean') prefs[k] = v
    }
  }

  try {
    if (req.method === 'POST') {
      // The switches: what the app sends, then what this person chose on this phone before (older apps send none).
      const { data: row, error: rowErr } = await db.from('mobile_push_tokens').select('user_id, actual_user_id, prefs').eq('token', token).maybeSingle()
      if (rowErr) throw rowErr
      const same = !!row && row.user_id === user.userId && (row.actual_user_id || null) === (user.actualUserId || null)
      const platform = body.platform === 'ios' || body.platform === 'android' ? body.platform : 'unknown'
      const { error } = await db.from('mobile_push_tokens').upsert({
        token,
        provider,
        user_id: user.userId,
        actual_user_id: user.actualUserId || null,
        platform,
        locale,
        prefs: { messages: true, numbers: true, campaigns: true, ...(same ? (row.prefs as object || {}) : {}), ...prefs },
        last_seen_at: new Date().toISOString(),
      }, { onConflict: 'token' })
      if (error) throw error
      // The session it belongs to (lib/push-tokens.ts); on its own, as the column only exists from migration 400.
      const { error: linkErr } = await db.from('mobile_push_tokens').update({ session_id: user.sid || null }).eq('token', token)
      if (linkErr && !isMissingDbObject(linkErr)) throw linkErr
      return res.status(200).json({ success: true })
    }

    if (req.method === 'PUT') {
      const { data: row } = await db.from('mobile_push_tokens').select('prefs').eq('token', token).eq('user_id', user.userId).maybeSingle()
      if (!row) return res.status(404).json({ error: 'Token not registered' })
      const update: Record<string, unknown> = { last_seen_at: new Date().toISOString(), prefs: { ...(row.prefs as object || {}), ...prefs } }
      if (body.locale !== undefined) update.locale = locale
      const { error } = await db.from('mobile_push_tokens').update(update).eq('token', token).eq('user_id', user.userId)
      if (error) throw error
      return res.status(200).json({ success: true })
    }
  } catch (e) {
    if (isMissingDbObject(e)) return res.status(503).json({ error: 'Push notifications are not set up on the server yet', code: 'push_unavailable' })
    console.error('[mobile/push-token] failed:', e instanceof Error ? e.message : e)
    return res.status(500).json({ error: 'Could not save the push token' })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
