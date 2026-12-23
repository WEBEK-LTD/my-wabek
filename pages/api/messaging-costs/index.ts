import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { monthStartInTz, dayKeyInTz } from '@/lib/tz-dates'
import { nhAccess } from '@/lib/number-health/server/access'
import { loadRates, ownerTz } from '@/lib/number-health/server/costs'
import { loadSettings } from '@/lib/number-health/server/settings'
import { budgetCheck, round6 } from '@/lib/number-health/pricing'
import { idsInAccess, recordAccess } from '@/lib/governance/scope'

// GET /api/messaging-costs?month=YYYY-MM — spend this month: total vs budget,
// per category, per campaign, per day and the top contacts. Pro+.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'send_quality')
  if (!user) return
  let access
  try { access = await nhAccess(user.userId) } catch { return res.status(500).json({ error: 'Failed to load plan' }) }
  if (!access.features.allow_messaging_cost) return res.status(200).json({ access, locked: true })

  const db = supabaseAdmin()
  const tz = await ownerTz(db, user.userId)
  const now = new Date()
  let start = monthStartInTz(now, tz)
  let end = now
  const month = dayKeyInTz(now, tz).slice(0, 7) // the account's month, not the server's
  let current = true
  const m = typeof req.query.month === 'string' ? req.query.month.match(/^(\d{4})-(\d{2})$/) : null
  if (m) {
    const back = (Number(month.slice(0, 4)) - Number(m[1])) * 12 + (Number(month.slice(5)) - Number(m[2]))
    if (back > 0 && back < 24) { current = false; start = monthStartInTz(now, tz, back); end = monthStartInTz(now, tz, back - 1) }
  }

  const rows: Array<{ campaign_id: string | null; contact_id: string | null; category: string | null; market: string | null; amount: number; billable: boolean; created_at: string }> = []
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db.from('message_costs').select('campaign_id, contact_id, category, market, amount, billable, created_at')
      .eq('user_id', user.userId).gte('created_at', start.toISOString()).lt('created_at', end.toISOString())
      .order('created_at').range(from, from + 999)
    if (error) {
      if (isMissingDbObject(error)) return res.status(200).json({ access, not_migrated: true })
      return res.status(500).json({ error: 'Failed to load costs' })
    }
    rows.push(...((data || []) as typeof rows))
    if (!data || data.length < 1000) break
  }

  const sum = (xs: typeof rows) => round6(xs.reduce((s, r) => s + (Number(r.amount) || 0), 0))
  const group = (key: (r: typeof rows[number]) => string | null) => {
    const g = new Map<string, { messages: number; billable: number; amount: number }>()
    for (const r of rows) {
      const k = key(r) || '—'
      const v = g.get(k) || { messages: 0, billable: 0, amount: 0 }
      v.messages++; if (r.billable) v.billable++; v.amount = round6(v.amount + (Number(r.amount) || 0))
      g.set(k, v)
    }
    return Array.from(g.entries()).map(([k, v]) => ({ key: k, ...v })).sort((a, b) => b.amount - a.amount)
  }
  const total = sum(rows)
  const byCampaign = group(r => r.campaign_id).slice(0, 20)
  const contactRows = group(r => r.contact_id).filter(r => r.key !== '—')
  const records = await recordAccess(user)
  const open = records.limited ? new Set(await idsInAccess(records, 'contact', contactRows.slice(0, 1000).map(r => r.key))) : null
  const byContact = contactRows.filter(r => !open || open.has(r.key)).slice(0, 10)
  const campaignIds = byCampaign.map(c => c.key).filter(k => k !== '—')
  const contactIds = byContact.map(c => c.key)
  const [{ data: camps }, { data: contacts }] = await Promise.all([
    campaignIds.length ? db.from('campaigns').select('id, name').eq('user_id', user.userId).in('id', campaignIds) : Promise.resolve({ data: [] as any[] }),
    contactIds.length ? db.from('contacts').select('id, name, phone').eq('user_id', user.userId).in('id', contactIds) : Promise.resolve({ data: [] as any[] }),
  ])
  const campName = new Map((camps || []).map((c: any) => [c.id, c.name]))
  const contactInfo = new Map((contacts || []).map((c: any) => [c.id, c]))

  const days: Record<string, number> = {}
  for (let t = start.getTime(); t < end.getTime(); t += 86400_000) days[dayKeyInTz(new Date(t), tz)] = 0
  for (const r of rows) { const k = dayKeyInTz(r.created_at, tz); days[k] = round6((days[k] || 0) + (Number(r.amount) || 0)) }

  const settings = await loadSettings(user.userId)
  const { fromDb, rates } = await loadRates()
  return res.status(200).json({
    access,
    period: { start: start.toISOString(), end: end.toISOString(), timezone: tz, month: dayKeyInTz(start, tz).slice(0, 7), current, this_month: month },
    total, messages: rows.length, billable: rows.filter(r => r.billable).length, currency: 'USD',
    budget: { amount: settings.monthly_budget, block: settings.budget_block, alert_pct: settings.budget_alert_pct, ...budgetCheck(settings.monthly_budget, total) },
    by_category: group(r => r.category),
    by_market: group(r => r.market).slice(0, 12),
    by_campaign: byCampaign.map(c => ({ ...c, campaign_id: c.key === '—' ? null : c.key, name: campName.get(c.key) || null })),
    by_contact: byContact.map(c => ({ ...c, contact_id: c.key, name: contactInfo.get(c.key)?.name || null, phone: contactInfo.get(c.key)?.phone || null })),
    daily: Object.entries(days).map(([day, amount]) => ({ day, amount })),
    rates_need_verify: rates.some(r => r.verify) || !fromDb,
  })
}
