import { NextApiRequest, NextApiResponse } from 'next'
import { requireOwnerOrRole } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { checkPlanFeature } from '@/lib/middleware'
import { RESELLER_CURRENCY, basePlanPrice, type BillingCycle } from '@/lib/stripe'
import { loadOwnStripeRow, ownStripeState } from '@/lib/reseller-stripe'
import { resolvePlanLimits } from '@/lib/plan-limits'

type DB = ReturnType<typeof supabaseAdmin>

function money(v: unknown): number | null {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) && n >= 0 && n <= 1_000_000 ? Math.round(n * 100) / 100 : null
}

/** Whether the reseller's customers pay with the reseller's own Stripe keys (no platform price floor). */
async function ownKeysActive(db: DB, userId: string): Promise<boolean> {
  try {
    const { row, migrated } = await loadOwnStripeRow(db, { userId })
    return ownStripeState(row, migrated).active
  } catch {
    return false
  }
}

/**
 * On platform billing the platform keeps its base price and the reseller
 * earns the difference, so a reseller price may never be below the base
 * price (USD). Own-keys resellers bill on their own account: no floor.
 * Returns the 400 body to send, or null when the price is fine.
 */
function belowBase(base: Record<string, unknown> | null | undefined, cycle: BillingCycle, price: number | null) {
  if (price === null) return null
  const min = basePlanPrice(base, cycle)
  if (price >= min) return null
  return {
    error: `The ${cycle} price must be at least ${min.toFixed(2)} ${RESELLER_CURRENCY} (the platform price of this plan).`,
    code: 'price_below_base', field: cycle === 'yearly' ? 'custom_price_yearly' : 'custom_price_monthly', min, max: min.toFixed(2),
  }
}

/** Reseller plans are priced in USD only (no FX conversion anywhere in billing). */
function currencyError(currency: unknown) {
  if (currency === undefined || currency === null || currency === '') return null
  if (typeof currency === 'string' && currency.trim().toUpperCase() === RESELLER_CURRENCY) return null
  return { error: 'Reseller plans are priced in US dollars (USD) only.', code: 'currency_not_supported' }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireOwnerOrRole(req, res)
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const [{ data: resellerPlans, error: ownErr }, { data: basePlans, error: baseErr }] = await Promise.all([
      db.from('reseller_plans').select('*, base_plan:base_plan_id(*)').eq('reseller_id', user.userId).order('created_at'),
      db.from('plans').select('*').eq('is_active', true).order('sort_order'),
    ])
    if (ownErr || baseErr) {
      console.error('[reseller/plans] could not be read:', (ownErr || baseErr)!.message)
      return res.status(500).json({ error: 'Could not load the plans', code: 'server_error' })
    }
    return res.status(200).json({
      plans: (resellerPlans || []).map(p => (p.base_plan ? { ...p, base_plan: resolvePlanLimits(p.base_plan) } : p)),
      basePlans: (basePlans || []).map(resolvePlanLimits),
    })
  }

  if (req.method === 'POST') {
    // Only approved resellers on a plan that allows reselling.
    const { data: profile, error: profileErr } = await db.from('reseller_profiles').select('is_approved').eq('user_id', user.userId).maybeSingle()
    if (profileErr) {
      console.error('[reseller/plans] profile lookup failed:', profileErr.message)
      return res.status(500).json({ error: 'Could not save plan', code: 'server_error' })
    }
    if (!profile?.is_approved) return res.status(403).json({ error: 'Your reseller account has not been approved yet', code: 'reseller_not_approved' })
    if (!(await checkPlanFeature(user.userId, 'allow_reseller'))) {
      return res.status(403).json({ error: 'Your plan does not include reselling', code: 'feature_not_in_plan' })
    }

    const { base_plan_id, custom_name, custom_price_monthly, custom_price_yearly, currency } = req.body || {}
    const priceMonthly = money(custom_price_monthly)
    if (typeof base_plan_id !== 'string' || !base_plan_id || priceMonthly === null || priceMonthly <= 0) {
      return res.status(400).json({ error: 'base_plan_id and custom_price_monthly required', code: 'invalid_price' })
    }
    const priceYearly = custom_price_yearly === undefined || custom_price_yearly === null || custom_price_yearly === '' ? null : money(custom_price_yearly)
    if (custom_price_yearly && priceYearly === null) return res.status(400).json({ error: 'Invalid yearly price', code: 'invalid_price' })
    if (custom_name !== undefined && custom_name !== null && (typeof custom_name !== 'string' || custom_name.length > 100)) {
      return res.status(400).json({ error: 'Invalid name', code: 'invalid_name' })
    }
    const curErr = currencyError(currency)
    if (curErr) return res.status(400).json(curErr)
    const cur = RESELLER_CURRENCY

    // The base plan must exist and be active (resellable).
    const { data: basePlan } = await db.from('plans').select('id, is_active, price_monthly, price_yearly').eq('id', base_plan_id).maybeSingle()
    if (!basePlan || basePlan.is_active === false) return res.status(400).json({ error: 'This plan cannot be resold', code: 'plan_not_found' })
    if (!(await ownKeysActive(db, user.userId))) {
      const floor = belowBase(basePlan, 'monthly', priceMonthly) || belowBase(basePlan, 'yearly', priceYearly)
      if (floor) return res.status(400).json(floor)
    }

    // One plan per platform plan. A second one is refused: it used to replace the
    // name and the prices of the first without a word.
    const { data, error } = await db.from('reseller_plans').insert({
      reseller_id: user.userId,
      base_plan_id: basePlan.id,
      custom_name: custom_name || null,
      custom_price_monthly: priceMonthly,
      custom_price_yearly: priceYearly,
      currency: cur,
      is_active: true,
    }).select().single()

    if (error?.code === '23505') {
      return res.status(409).json({ error: 'You already have a plan based on this one. Edit that plan instead.', code: 'plan_base_taken' })
    }
    if (error) {
      console.error('[reseller/plans] insert failed:', error.message)
      return res.status(500).json({ error: 'Could not save plan', code: 'server_error' })
    }
    return res.status(201).json({ plan: data })
  }

  if (req.method === 'PUT') {
    // Edit / (de)activate one of the reseller's own plans. Prices apply to new
    // checkouts; running subscriptions keep their price.
    const { id, custom_name, custom_price_monthly, custom_price_yearly, is_active, currency } = req.body || {}
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ error: 'Invalid plan', code: 'invalid_input' })
    const currencyErr = currencyError(currency)
    if (currencyErr) return res.status(400).json(currencyErr)
    const { data: current, error: curErr } = await db.from('reseller_plans')
      .select('id, is_active, currency, custom_price_monthly, custom_price_yearly, base_plan:base_plan_id(price_monthly, price_yearly)')
      .eq('id', id).eq('reseller_id', user.userId).maybeSingle()
    if (curErr) {
      console.error('[reseller/plans] lookup failed:', curErr.message)
      return res.status(500).json({ error: 'Could not save plan', code: 'server_error' })
    }
    if (!current) return res.status(404).json({ error: 'Plan not found', code: 'plan_not_found' })

    const updates: Record<string, unknown> = {}
    if (custom_name !== undefined) {
      if (custom_name !== null && (typeof custom_name !== 'string' || custom_name.length > 100)) return res.status(400).json({ error: 'Invalid name', code: 'invalid_name' })
      updates.custom_name = custom_name ? String(custom_name).trim() || null : null
    }
    if (custom_price_monthly !== undefined) {
      const m = money(custom_price_monthly)
      if (m === null || m <= 0) return res.status(400).json({ error: 'Invalid monthly price', code: 'invalid_price' })
      updates.custom_price_monthly = m
    }
    if (custom_price_yearly !== undefined) {
      if (custom_price_yearly === null || custom_price_yearly === '') updates.custom_price_yearly = null
      else {
        const y = money(custom_price_yearly)
        if (y === null || y <= 0) return res.status(400).json({ error: 'Invalid yearly price', code: 'invalid_price' })
        updates.custom_price_yearly = y
      }
    }
    if (typeof is_active === 'boolean') {
      if (is_active && !(await checkPlanFeature(user.userId, 'allow_reseller'))) {
        return res.status(403).json({ error: 'Your plan does not include reselling', code: 'feature_not_in_plan' })
      }
      updates.is_active = is_active
    }
    // A plan saved in another currency before the USD-only rule is moved to
    // USD when its prices are edited (its old amounts are not converted: the
    // reseller re-enters them, and the price floor below applies).
    const curIsUsd = String(current.currency || RESELLER_CURRENCY).toUpperCase() === RESELLER_CURRENCY
    if (!curIsUsd) {
      if (custom_price_monthly === undefined) {
        if (updates.is_active === true) return res.status(400).json({ error: 'Reseller plans are priced in US dollars (USD) only. Enter the USD prices of this plan first.', code: 'currency_not_supported' })
      } else {
        updates.currency = RESELLER_CURRENCY
        if (custom_price_yearly === undefined) updates.custom_price_yearly = null
      }
    }
    if (('custom_price_monthly' in updates || 'custom_price_yearly' in updates || updates.is_active === true) && !(await ownKeysActive(db, user.userId))) {
      const base = (Array.isArray(current.base_plan) ? current.base_plan[0] : current.base_plan) as Record<string, unknown> | null
      const monthly = 'custom_price_monthly' in updates ? updates.custom_price_monthly as number : Number(current.custom_price_monthly)
      const yearlyRaw = 'custom_price_yearly' in updates ? updates.custom_price_yearly : current.custom_price_yearly
      const yearly = yearlyRaw === null || yearlyRaw === undefined ? null : Number(yearlyRaw)
      const floor = belowBase(base, 'monthly', monthly) || belowBase(base, 'yearly', yearly)
      if (floor) return res.status(400).json(floor)
    }
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update', code: 'invalid_input' })

    const { data, error } = await db.from('reseller_plans').update(updates).eq('id', id).eq('reseller_id', user.userId).select().single()
    if (error) {
      console.error('[reseller/plans] update failed:', error.message)
      return res.status(500).json({ error: 'Could not save plan', code: 'server_error' })
    }
    return res.status(200).json({ plan: data })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
