// /api/platform-growth/affiliates/me — the signed-in owner's affiliate account.
//   GET  program terms, profile (payout details masked) and, once approved,
//        link, stats, balances, referrals (masked e-mails), commissions, payouts
//   POST apply { website?, channels, payout_method, payout_details? }
//   PUT  update { website?, channels?, payout_method?, payout_details? }
// Team members cannot use it: the program pays the account owner personally.
import type { NextApiRequest, NextApiResponse } from 'next'
import { randomUUID } from 'node:crypto'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { encryptSecret, decryptSecret } from '@/lib/secret-box'
import { hitRateLimit, logAction, getClientIp } from '@/lib/middleware'
import { allowMethods, dbFail, fail } from '@/lib/platform-growth/http'
import { maskDetail } from '@/lib/platform-growth/affiliates/core'
import { parseAffiliateInput } from '@/lib/platform-growth/affiliates/input'
import { getProgramSettings, publicTerms } from '@/lib/platform-growth/affiliates/settings'
import { dashboardData, deviceHash, ipHashOf, uniqueCode, type AffiliateProfile } from '@/lib/platform-growth/affiliates/server'

const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')

function publicProfile(p: AffiliateProfile) {
  const details = decryptSecret(p.payout_details, `affiliate:${p.id}`)
  return {
    id: p.id, code: p.code, status: p.status, website: p.website, channels: p.channels, payout_method: p.payout_method,
    payout_details_masked: maskDetail(details), has_payout_details: !!details,
    rate_override_pct: p.rate_override_pct === null ? null : Number(p.rate_override_pct),
    approved_at: p.approved_at, created_at: p.created_at,
    link: `${appUrl()}/a/${p.code}`,
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'POST', 'PUT'])) return
  const user = await requireAuth(req, res)
  if (!user) return
  if (user.actualUserId) return fail(res, 403, 'member_forbidden', 'Only the account owner can use the affiliate program')
  const db = supabaseAdmin()
  const settings = await getProgramSettings()

  const { data: row, error } = await db.from('affiliate_profiles').select('*').eq('user_id', user.userId).maybeSingle()
  if (error) return dbFail(res, 'affiliate_profiles', error)
  const profile = row as AffiliateProfile | null

  if (req.method === 'GET') {
    if (!profile) return res.status(200).json({ program: publicTerms(settings), profile: null })
    const out: Record<string, unknown> = { program: publicTerms(settings), profile: publicProfile(profile) }
    if (profile.status === 'approved' || profile.status === 'suspended') {
      const d = await dashboardData(db, profile, settings)
      if ('error' in d) return dbFail(res, 'affiliate dashboard', d.error)
      Object.assign(out, d)
    }
    return res.status(200).json(out)
  }

  if (req.method === 'POST') {
    if (profile) return fail(res, 409, 'already_applied', 'You have already applied')
    if (!settings.enabled) return fail(res, 403, 'program_off', 'The affiliate program is not open right now')
    if (!(await hitRateLimit(`aff-apply:${user.userId}`, 5, 3600))) return fail(res, 429, 'rate_limited', 'Too many attempts')
    const parsed = parseAffiliateInput(req.body, settings.payout_methods, false)
    if (!parsed.ok) return fail(res, 400, parsed.code, parsed.error)
    const id = randomUUID()
    let enc: string | null = null
    try { enc = parsed.value.payout_details ? encryptSecret(parsed.value.payout_details, `affiliate:${id}`) : null } catch {
      return fail(res, 503, 'not_configured', 'Payout details cannot be stored securely right now')
    }
    const { data: created, error: insErr } = await db.from('affiliate_profiles').insert({
      id, user_id: user.userId, code: await uniqueCode(db), status: 'pending',
      website: parsed.value.website ?? null, channels: parsed.value.channels ?? null,
      payout_method: parsed.value.payout_method, payout_details: enc,
      signup_ip_hash: ipHashOf(req) || null, signup_device_hash: deviceHash(req.headers) || null,
    }).select('*').single()
    if (insErr) return insErr.code === '23505' ? fail(res, 409, 'already_applied', 'You have already applied') : dbFail(res, 'affiliate apply', insErr)
    await logAction({ userId: user.userId, action: 'affiliate_apply', resource: 'affiliate_profile', resourceId: id, ipAddress: getClientIp(req) })
    return res.status(201).json({ profile: publicProfile(created as AffiliateProfile) })
  }

  // PUT
  if (!profile) return fail(res, 404, 'not_affiliate', 'You are not an affiliate yet')
  if (profile.status === 'rejected') return fail(res, 403, 'rejected', 'Your application was not accepted')
  if (!(await hitRateLimit(`aff-update:${user.userId}`, 20, 3600))) return fail(res, 429, 'rate_limited', 'Too many attempts')
  const body = { ...(req.body || {}) }
  if ('payout_details' in body && !('payout_method' in body)) body.payout_method = profile.payout_method
  const parsed = parseAffiliateInput(body, settings.payout_methods, true)
  if (!parsed.ok) return fail(res, 400, parsed.code, parsed.error)
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if ('website' in parsed.value) update.website = parsed.value.website
  if ('channels' in parsed.value) update.channels = parsed.value.channels
  if (parsed.value.payout_method) update.payout_method = parsed.value.payout_method
  if ('payout_details' in parsed.value) {
    try { update.payout_details = parsed.value.payout_details ? encryptSecret(parsed.value.payout_details, `affiliate:${profile.id}`) : null } catch {
      return fail(res, 503, 'not_configured', 'Payout details cannot be stored securely right now')
    }
  }
  const { data: saved, error: upErr } = await db.from('affiliate_profiles').update(update).eq('id', profile.id).select('*').single()
  if (upErr) return dbFail(res, 'affiliate update', upErr)
  if ('payout_details' in update || 'payout_method' in update) {
    await logAction({ userId: user.userId, action: 'affiliate_payout_method_changed', resource: 'affiliate_profile', resourceId: profile.id, ipAddress: getClientIp(req) })
  }
  return res.status(200).json({ profile: publicProfile(saved as AffiliateProfile) })
}
