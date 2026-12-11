// /api/admin/affiliates — platform admin.
//   GET  program settings, affiliates (with stats), recent + flagged commissions,
//        payout requests (payout details decrypted for paying them)
//   PUT  save program settings
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { decryptSecret } from '@/lib/secret-box'
import { logAction, getClientIp } from '@/lib/middleware'
import { allowMethods, dbFail, fail } from '@/lib/platform-growth/http'
import { balances } from '@/lib/platform-growth/affiliates/core'
import { getProgramSettings, saveProgramSettings } from '@/lib/platform-growth/affiliates/settings'

type U = { name?: string | null; email?: string | null } | null

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'PUT'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  if (req.method === 'PUT') {
    const { settings, error } = await saveProgramSettings(req.body?.settings ?? req.body, admin.userId)
    if (error) return fail(res, 500, 'server_error', 'Could not save the settings')
    await logAction({ userId: admin.userId, action: 'admin_affiliate_settings', details: settings as unknown as Record<string, unknown>, ipAddress: getClientIp(req) })
    return res.status(200).json({ settings })
  }

  const [settings, affs, comms, pays, refs, clicks] = await Promise.all([
    getProgramSettings(),
    db.from('affiliate_profiles').select('id, user_id, code, status, website, channels, payout_method, rate_override_pct, admin_note, approved_at, created_at, user:user_id(name, email)').order('created_at', { ascending: false }).limit(500),
    db.from('affiliate_commissions').select('id, affiliate_id, referral_id, period_index, gross_amount, currency, rate_pct, amount, reversed_amount, status, available_at, reversal_reason, payment_ref, created_at, referred:referred_user_id(email)').order('created_at', { ascending: false }).limit(500),
    db.from('affiliate_payouts').select('id, affiliate_id, amount, currency, method, status, reference, admin_note, requested_at, decided_at, paid_at').order('requested_at', { ascending: false }).limit(300),
    db.from('affiliate_referrals').select('id, affiliate_id, status, fraud_flags, first_paid_at').limit(5000),
    db.from('affiliate_clicks').select('affiliate_id').gte('created_at', new Date(Date.now() - 30 * 86400_000).toISOString()).limit(20000),
  ])
  const err = affs.error || comms.error || pays.error || refs.error || clicks.error
  if (err) return dbFail(res, 'admin affiliates', err)

  const profiles = affs.data || []
  const detailsById = new Map<string, string | null>()
  const needDetails = new Set((pays.data || []).filter(p => p.status === 'requested' || p.status === 'approved').map(p => p.affiliate_id))
  if (needDetails.size) {
    const { data: secret } = await db.from('affiliate_profiles').select('id, payout_details').in('id', [...needDetails])
    for (const s of secret || []) detailsById.set(s.id, decryptSecret(s.payout_details, `affiliate:${s.id}`))
  }
  const byAff = <T extends { affiliate_id: string }>(rows: T[] | null) => {
    const m = new Map<string, T[]>()
    for (const r of rows || []) { const l = m.get(r.affiliate_id) || []; l.push(r); m.set(r.affiliate_id, l) }
    return m
  }
  const commBy = byAff(comms.data), payBy = byAff(pays.data), refBy = byAff(refs.data), clickBy = byAff(clicks.data as { affiliate_id: string }[])
  const info = new Map(profiles.map(p => [p.id, { code: p.code, name: (p.user as U)?.name || null, email: (p.user as U)?.email || null }]))
  const refFlags = new Map((refs.data || []).map(r => [r.id, r.fraud_flags as string[]]))

  return res.status(200).json({
    settings,
    affiliates: profiles.map(p => ({
      id: p.id, user_id: p.user_id, code: p.code, status: p.status, website: p.website, channels: p.channels,
      payout_method: p.payout_method, rate_override_pct: p.rate_override_pct === null ? null : Number(p.rate_override_pct),
      admin_note: p.admin_note, approved_at: p.approved_at, created_at: p.created_at,
      name: (p.user as U)?.name || null, email: (p.user as U)?.email || null,
      clicks_30d: clickBy.get(p.id)?.length || 0,
      signups: refBy.get(p.id)?.length || 0,
      paid: (refBy.get(p.id) || []).filter(r => r.first_paid_at && r.status !== 'rejected').length,
      flagged: (refBy.get(p.id) || []).filter(r => r.status === 'flagged').length,
      balances: balances(commBy.get(p.id) || [], payBy.get(p.id) || []),
    })),
    commissions: (comms.data || []).map(c => ({
      ...c, referred: undefined, referred_email: (c.referred as U)?.email || null,
      affiliate: info.get(c.affiliate_id) || null, fraud_flags: refFlags.get(c.referral_id) || [],
    })),
    payouts: (pays.data || []).map(p => ({
      ...p, affiliate: info.get(p.affiliate_id) || null,
      payout_details: detailsById.has(p.affiliate_id) ? detailsById.get(p.affiliate_id) : null,
    })),
  })
}
