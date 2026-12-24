import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject, isMissingDbObjectNamed, warnMissingOnce } from '@/lib/db-compat'
import { logAction, getClientIp } from '@/lib/middleware'
import { insertCodedNotification } from '@/lib/notification-codes'
import { resellerPaymentModes } from '@/lib/reseller-stripe'

const PAYOUT_METHODS = ['bank_transfer', 'paypal', 'wise', 'crypto', 'stripe', 'other']
const RESELLER_STATUSES = ['pending', 'approved', 'rejected', 'revoked'] as const
type ResellerStatus = typeof RESELLER_STATUSES[number]

/**
 * Application status. Uses reseller_profiles.approval_status (migration 038)
 * when present; otherwise derives it: approved → approved, not approved but
 * approved before (approved_at kept on revoke) → revoked, else pending.
 */
function resellerStatus(r: Record<string, unknown>): ResellerStatus {
  if (r.is_approved) return 'approved'
  const s = r.approval_status
  if (typeof s === 'string' && (RESELLER_STATUSES as readonly string[]).includes(s) && s !== 'approved') return s as ResellerStatus
  return r.approved_at ? 'revoked' : 'pending'
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  // ── GET: all resellers ─────────────────────────────────
  if (req.method === 'GET') {
    const cols = 'id, user_id, payment_method, payout_schedule, payout_method, balance_pending, balance_paid, balance_total, payout_details, referral_commission_pct, is_approved, approved_at, notes, created_at, updated_at, stripe_connect_account_id, user:user_id(id, name, email)'
    let { data: resellers, error: rErr } = await db
      .from('reseller_profiles')
      .select(cols.replace('is_approved,', 'is_approved, approval_status,'))
      .order('created_at', { ascending: false })
    if (rErr && isMissingDbObjectNamed(rErr, 'approval_status')) {
      // Migration 038 not applied yet: derive the status from is_approved/approved_at.
      warnMissingOnce('reseller_profiles.approval_status', rErr)
      const retry = await db.from('reseller_profiles').select(cols).order('created_at', { ascending: false })
      resellers = retry.data as typeof resellers
      rErr = retry.error
    }
    if (rErr) {
      console.error('[payouts] resellers query failed:', rErr.message)
      return res.status(500).json({ error: 'Failed to load resellers' })
    }

    const { data: pendingPayouts } = await db
      .from('reseller_payouts')
      .select('*, reseller:reseller_id(name, email)')
      .eq('status', 'pending')
      .order('created_at')

    // How each reseller's customers are charged: own Stripe keys / Connect / platform.
    const modes = await resellerPaymentModes(db)
    return res.status(200).json({
      resellers: ((resellers || []) as unknown as Record<string, unknown>[]).map(r => {
        const m = modes.get(String(r.user_id))
        return {
          ...r,
          approval_status: resellerStatus(r),
          billing_mode: m?.mode || (r.stripe_connect_account_id && r.payment_method !== 'platform' ? 'connect' : 'platform'),
          own_stripe_status: m?.own_stripe_status || 'not_set',
        }
      }),
      pendingPayouts: pendingPayouts || [],
    })
  }

  // ── PATCH: approve / reject / revoke / update commission ──
  // Only the fields present in the body change; balances and payment method
  // are never touched here. `status` is one of approved | rejected | revoked |
  // pending; the legacy `is_approved` boolean is still accepted.
  // With `payout_id` + `decline: true` it declines a pending payout request.
  if (req.method === 'PATCH') {
    if (typeof req.body?.payout_id === 'string' && req.body.payout_id && req.body.decline === true) {
      const note = typeof req.body.note === 'string' ? req.body.note.slice(0, 500) : null
      const { data: declined, error } = await db.from('reseller_payouts')
        .update({ status: 'failed', admin_notes: note || 'Declined by admin' })
        .eq('id', req.body.payout_id).eq('status', 'pending')
        .select('id, reseller_id, amount').maybeSingle()
      if (error) {
        console.error('[payouts] decline failed:', error.message)
        return res.status(500).json({ error: 'Failed to decline the request' })
      }
      if (!declined) return res.status(409).json({ error: 'This request is no longer pending' })
      await insertCodedNotification({
        userId: declined.reseller_id, type: 'warning', code: 'payout_declined', params: { amount: `$${Number(declined.amount).toFixed(2)}`, note: note || '' }, title: 'Payout request declined',
        body: note || `Your payout request of $${Number(declined.amount).toFixed(2)} was declined.`,
        link: '/dashboard/reseller',
      })
      await logAction({
        userId: admin.userId, action: 'admin_decline_payout_request', resource: 'reseller_payout', resourceId: declined.id,
        details: { reseller_id: declined.reseller_id, amount: declined.amount, note }, ipAddress: getClientIp(req),
      })
      return res.status(200).json({ ok: true })
    }

    const { user_id } = req.body || {}
    if (typeof user_id !== 'string' || !user_id) return res.status(400).json({ error: 'user_id required' })

    let status: ResellerStatus | null = null
    if (typeof req.body.status === 'string') {
      if (!(RESELLER_STATUSES as readonly string[]).includes(req.body.status)) return res.status(400).json({ error: 'Invalid status' })
      status = req.body.status as ResellerStatus
    } else if (req.body.is_approved === true) {
      status = 'approved'
    }
    // is_approved=false without an explicit status is resolved below
    // (revoke an approved reseller, reject an applicant).
    const hasApproval = status !== null || req.body.is_approved === false

    const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (req.body.commission_pct !== undefined && req.body.commission_pct !== null) {
      const pct = Number(req.body.commission_pct)
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) return res.status(400).json({ error: 'commission_pct must be between 0 and 100' })
      update.referral_commission_pct = pct
    }
    if (!hasApproval && update.referral_commission_pct === undefined) {
      return res.status(400).json({ error: 'Nothing to update' })
    }

    const { data: target } = await db.from('users').select('id').eq('id', user_id).maybeSingle()
    if (!target) return res.status(404).json({ error: 'User not found' })

    const { data: existing } = await db.from('reseller_profiles').select('id, is_approved, approved_at').eq('user_id', user_id).maybeSingle()
    if (hasApproval) {
      if (status === null) status = existing?.is_approved ? 'revoked' : 'rejected'
      update.is_approved = status === 'approved'
      update.approval_status = status
      if (status === 'approved') update.approved_at = new Date().toISOString()
      // On revoke approved_at is kept: it records that the reseller had been
      // approved and lets the status be derived before migration 038.
      else if (status !== 'revoked') update.approved_at = null
    }

    // approval_status needs migration 038: retry without it when it is missing.
    type WriteResult = { data: unknown; error: { code?: string; message: string } | null }
    const write = async (op: (u: Record<string, unknown>) => PromiseLike<WriteResult>): Promise<WriteResult> => {
      const first = await op(update)
      if (first.error && 'approval_status' in update && isMissingDbObjectNamed(first.error, 'approval_status')) {
        warnMissingOnce('reseller_profiles.approval_status', first.error)
        const legacy = { ...update }
        delete legacy.approval_status
        return op(legacy)
      }
      return first
    }

    let profile: unknown = null
    if (existing) {
      const { data, error } = await write(u => db.from('reseller_profiles').update(u).eq('user_id', user_id).select().single())
      if (error) {
        console.error('[payouts] profile update failed:', error.message)
        return res.status(500).json({ error: 'Failed to update reseller' })
      }
      profile = data
    } else {
      // Create the profile only if it is missing (defaults for everything else).
      const { data, error } = await write(u => db.from('reseller_profiles').insert({ user_id, ...u }).select().single())
      if (error) {
        if (error.code === '23505') {
          const retry = await write(u => db.from('reseller_profiles').update(u).eq('user_id', user_id).select().single())
          profile = retry.data
        } else {
          console.error('[payouts] profile insert failed:', error.message)
          return res.status(500).json({ error: 'Failed to update reseller' })
        }
      } else {
        profile = data
      }
    }

    if (status === 'approved' && !existing?.is_approved) {
      await insertCodedNotification({
        userId: user_id,
        type: 'success',
        code: 'reseller_approved',
        title: '🎉 Reseller Account Approved!',
        body: 'Your reseller account has been approved. Start creating invite links and earn commissions!',
        link: '/dashboard/reseller',
      })
    }

    const ACTIONS: Record<ResellerStatus, string> = {
      approved: 'admin_approve_reseller', rejected: 'admin_reject_reseller', revoked: 'admin_revoke_reseller', pending: 'admin_reset_reseller',
    }
    await logAction({
      userId: admin.userId, action: status ? ACTIONS[status] : 'admin_update_reseller', resource: 'reseller_profile', resourceId: user_id,
      details: { status, is_approved: update.is_approved, referral_commission_pct: update.referral_commission_pct },
      ipAddress: getClientIp(req),
    })
    const out = profile as Record<string, unknown> | null
    return res.status(200).json({ profile: out ? { ...out, approval_status: resellerStatus(out) } : null })
  }

  // ── POST: record payout ────────────────────────────────
  if (req.method === 'POST') {
    const { reseller_id, method, reference, period_start, period_end, idempotency_key } = req.body || {}
    const amount = Math.round(Number(req.body?.amount) * 100) / 100
    if (typeof reseller_id !== 'string' || !reseller_id) return res.status(400).json({ error: 'reseller_id and amount required' })
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be greater than 0' })
    const payMethod = typeof method === 'string' && PAYOUT_METHODS.includes(method) ? method : 'bank_transfer'
    const toDate = (v: unknown) => {
      if (!v) return null
      const d = new Date(String(v))
      return isNaN(d.getTime()) ? null : d.toISOString()
    }
    const idemKey = typeof idempotency_key === 'string' && idempotency_key ? idempotency_key.slice(0, 128) : null

    if (idemKey) {
      const { data: prior, error: priorErr } = await db.from('reseller_payouts').select('*').eq('idempotency_key', idemKey).maybeSingle()
      if (priorErr && isMissingDbObject(priorErr)) warnMissingOnce('reseller_payouts.idempotency_key', priorErr)
      if (prior) return res.status(200).json({ payout: prior, duplicate: true })
    }

    const { data: rp } = await db.from('reseller_profiles').select('balance_pending').eq('user_id', reseller_id).maybeSingle()
    if (!rp) return res.status(404).json({ error: 'Reseller not found' })

    // Paying a reseller's pending request: that request row becomes the paid
    // payout (no second row is created).
    if (typeof req.body?.payout_id === 'string' && req.body.payout_id) {
      const requestId = req.body.payout_id as string
      const { data: reqRow } = await db.from('reseller_payouts').select('id, reseller_id, status').eq('id', requestId).maybeSingle()
      if (!reqRow || reqRow.reseller_id !== reseller_id) return res.status(404).json({ error: 'Payout request not found' })
      if (reqRow.status === 'paid') {
        const { data: prior } = await db.from('reseller_payouts').select('*').eq('id', requestId).single()
        return res.status(200).json({ payout: prior, duplicate: true })
      }
      // Claim the request so a double click / second admin cannot pay it twice.
      const { data: claimed } = await db.from('reseller_payouts').update({ status: 'processing' })
        .eq('id', requestId).eq('status', 'pending').select('id')
      if (!claimed?.length) return res.status(409).json({ error: 'This request is no longer pending' })

      // Compare-and-set balance move (pending → paid); a few retries on contention.
      let moved = false
      let pendingNow = 0
      for (let attempt = 0; attempt < 3 && !moved; attempt++) {
        const { data: bal } = await db.from('reseller_profiles').select('balance_pending, balance_paid').eq('user_id', reseller_id).maybeSingle()
        pendingNow = Number(bal?.balance_pending || 0)
        if (!bal || pendingNow < amount) break
        const { data: ok } = await db.from('reseller_profiles').update({
          balance_pending: Math.round((pendingNow - amount) * 100) / 100,
          balance_paid: Math.round((Number(bal.balance_paid || 0) + amount) * 100) / 100,
          updated_at: new Date().toISOString(),
        }).eq('user_id', reseller_id).eq('balance_pending', bal.balance_pending).select('user_id')
        moved = !!ok?.length
      }
      if (!moved) {
        await db.from('reseller_payouts').update({ status: 'pending' }).eq('id', requestId).eq('status', 'processing')
        return res.status(pendingNow < amount ? 400 : 409).json({
          error: pendingNow < amount ? 'Amount exceeds the pending balance ($' + pendingNow.toFixed(2) + ')' : 'Balance changed, please retry',
        })
      }

      const paidFields: Record<string, unknown> = {
        status: 'paid', amount, method: payMethod, paid_at: new Date().toISOString(),
        reference: typeof reference === 'string' ? reference.slice(0, 200) : null,
        period_start: toDate(period_start), period_end: toDate(period_end),
      }
      let { data: payout, error: payErr } = await db.from('reseller_payouts')
        .update(idemKey ? { ...paidFields, idempotency_key: idemKey } : paidFields).eq('id', requestId).select('*').single()
      if (payErr && idemKey && isMissingDbObject(payErr)) {
        const retry = await db.from('reseller_payouts').update(paidFields).eq('id', requestId).select('*').single()
        payout = retry.data
        payErr = retry.error
      }
      if (payErr) {
        // The balance already moved; leave the row as "processing" for follow-up.
        console.error('[payouts] could not mark request as paid:', payErr.message)
        return res.status(500).json({ error: 'Payout recorded but the request could not be closed' })
      }

      await insertCodedNotification({
        userId: reseller_id, type: 'success', code: 'payout_sent', params: { amount: `$${amount.toFixed(2)}` }, title: '💸 Payout Processed!',
        body: `$${amount.toFixed(2)} has been sent via ${payMethod.replace('_', ' ')}.`, link: '/dashboard/reseller',
      })
      await logAction({
        userId: admin.userId, action: 'admin_record_payout', resource: 'reseller_payout', resourceId: requestId,
        details: { reseller_id, amount, method: payMethod, request_id: requestId, idempotency_key: idemKey },
        ipAddress: getClientIp(req),
      })
      return res.status(200).json({ payout })
    }

    // Atomic: decrements balance_pending only if it covers the amount, and
    // inserts the payout row in the same transaction.
    const { data: payoutId, error: rpcErr } = await db.rpc('reseller_record_payout', {
      p_user: reseller_id,
      p_amount: amount,
      p_method: payMethod,
      p_reference: typeof reference === 'string' ? reference.slice(0, 200) : null,
      p_period_start: toDate(period_start),
      p_period_end: toDate(period_end),
      p_idempotency_key: idemKey,
    })

    let resolvedPayoutId: unknown = payoutId
    if (rpcErr && isMissingDbObject(rpcErr)) {
      // Migration 028 not applied yet: previous (non-atomic) behaviour, but
      // the balance check is kept and the decrement is compare-and-set.
      warnMissingOnce('reseller_record_payout()', rpcErr)
      const { data: bal } = await db.from('reseller_profiles')
        .select('balance_pending, balance_paid').eq('user_id', reseller_id).maybeSingle()
      const pending = Number(bal?.balance_pending || 0)
      if (!bal || pending < amount) {
        return res.status(400).json({ error: 'Amount exceeds the pending balance ($' + pending.toFixed(2) + ')' })
      }
      const { data: moved, error: balErr } = await db.from('reseller_profiles').update({
        balance_pending: Math.round((pending - amount) * 100) / 100,
        balance_paid: Math.round((Number(bal.balance_paid || 0) + amount) * 100) / 100,
        updated_at: new Date().toISOString(),
      }).eq('user_id', reseller_id).eq('balance_pending', bal.balance_pending).select('user_id')
      if (balErr || !moved?.length) {
        return res.status(409).json({ error: 'Balance changed, please retry' })
      }
      const { data: ins, error: insErr } = await db.from('reseller_payouts').insert({
        reseller_id, amount, currency: 'USD', method: payMethod,
        reference: typeof reference === 'string' ? reference.slice(0, 200) : null,
        status: 'paid', period_start: toDate(period_start), period_end: toDate(period_end),
        paid_at: new Date().toISOString(),
      }).select('id').single()
      if (insErr || !ins) {
        console.error('[payouts] legacy payout insert failed:', insErr?.message)
        return res.status(500).json({ error: 'Failed to record payout' })
      }
      resolvedPayoutId = ins.id
    } else if (rpcErr) {
      // Concurrent request with the same idempotency key → return that payout.
      if (rpcErr.code === '23505' && idemKey) {
        const { data: prior } = await db.from('reseller_payouts').select('*').eq('idempotency_key', idemKey).maybeSingle()
        if (prior) return res.status(200).json({ payout: prior, duplicate: true })
      }
      console.error('[payouts] reseller_record_payout failed (is migration 028 applied?):', rpcErr.message)
      return res.status(500).json({ error: 'Failed to record payout' })
    }
    if (!resolvedPayoutId) {
      return res.status(400).json({ error: `Amount exceeds the pending balance ($${Number(rp.balance_pending || 0).toFixed(2)})` })
    }

    const { data: payout } = await db.from('reseller_payouts').select('*').eq('id', resolvedPayoutId as string).single()

    await insertCodedNotification({
      userId: reseller_id,
      type: 'success',
      code: 'payout_sent',
      params: { amount: `$${amount.toFixed(2)}` },
      title: '💸 Payout Processed!',
      body: `$${amount.toFixed(2)} has been sent via ${payMethod.replace('_', ' ')}.`,
      link: '/dashboard/reseller',
    })

    await logAction({
      userId: admin.userId, action: 'admin_record_payout', resource: 'reseller_payout', resourceId: String(resolvedPayoutId),
      details: { reseller_id, amount, method: payMethod, idempotency_key: idemKey },
      ipAddress: getClientIp(req),
    })

    return res.status(201).json({ payout })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
