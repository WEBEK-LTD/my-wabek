// Ads / sources report and ROI (#24, #25, #28).
// Leads = contacts whose FIRST touch (crm_attributions.first_touch) falls in
// the period. Conversions = those leads who bought after that message and up to
// the end of the period (lib/crm-qw/sales.ts says what counts). Cost = manual /
// Meta spend, pro rata to the period. Different currencies are never added.
import axios from 'axios'
import { GRAPH_BASE_URL } from '@/lib/whatsapp'
import { accountTz, selectAll } from '@/lib/reports/server'
import { addDays, bucketsFor, localDay, parseRange, rangeBounds } from '@/lib/reports/core/dates'
import { proratedCost, moneyRoiRow, moneyTotals, type Money, type MoneyRoiRow } from './logic'
import { salesOf } from './sales'
import type { AdsSettings, DB } from './server'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

export type ReportGroup = 'source' | 'campaign' | 'channel'

export interface ReportRow extends MoneyRoiRow {
  kind: 'ad' | 'post' | 'link' | 'campaign' | 'channel'
  label: string
  sub: string | null
  ad_id?: string | null
  link_id?: string | null
  campaign_id?: string | null
  campaign_name?: string | null
  channel?: string | null
  source_url?: string | null
}

export interface Report {
  from: string; to: string; group: ReportGroup; currency: string
  totals: MoneyRoiRow
  rows: ReportRow[]
  daily: { date: string; ads: number; links: number }[]
  unattributedLeads: number
}

export interface AccountRange { from: string; to: string; tz: string; fromIso: string; toIso: string }

/** `days` (the last n days, today included) or from / to → days of the account's time zone and their exact bounds. */
export async function accountRange(db: DB, userId: string, q: { from?: unknown; to?: unknown; days?: unknown }): Promise<AccountRange> {
  const tz = await accountTz(db, userId)
  const today = localDay(Date.now(), tz)
  const days = Number(q.days)
  const r = Number.isInteger(days) && days >= 1 && days <= 731 ? { from: addDays(today, 1 - days), to: today } : parseRange(q, today)
  return { ...r, tz, ...rangeBounds(r, tz) }
}

export async function buildReport(db: DB, userId: string, opts: AccountRange & { group: ReportGroup; settings: AdsSettings }): Promise<Report> {
  const { fromIso, toIso } = opts
  const [touches, links, ads, costs] = await Promise.all([
    selectAll(db.from('crm_attributions').select('contact_id, kind, source_type, source_id, source_url, headline, link_id, source_label, channel, created_at')
      .eq('user_id', userId).eq('first_touch', true).gte('created_at', fromIso).lt('created_at', toIso).order('created_at').order('id')),
    selectAll(db.from('crm_wa_links').select('id, name, channel, source_label, code').eq('user_id', userId).order('id')),
    selectAll(db.from('crm_ads').select('ad_id, ad_name, campaign_id, campaign_name, adset_name').eq('user_id', userId).order('ad_id')),
    selectAll<{ source_key: string; period_start: string; period_end: string; amount: number | string; currency: string | null }>(db.from('crm_ad_costs').select('source_key, period_start, period_end, amount, currency').eq('user_id', userId)
      .lte('period_start', opts.to).gte('period_end', opts.from).order('id')),
  ])
  const linkById = new Map<string, Row>(links.map((l: Row) => [l.id, l]))
  const adById = new Map<string, Row>(ads.map((a: Row) => [a.ad_id, a]))

  // Sales of the period's leads, from their first message on
  const since = new Map<string, string>()
  for (const t of touches) if (t.contact_id && !since.has(t.contact_id)) since.set(t.contact_id, t.created_at)
  const sales = await salesOf(db, userId, since, { conversion: opts.settings.conversion, before: toIso })
  const salesByContact = new Map<string, Money[]>()
  for (const s of sales) salesByContact.set(s.contactId, [...(salesByContact.get(s.contactId) || []), s])
  // Without a currency in the settings: the one most of the money is in.
  const currency = opts.settings.currency || (moneyTotals(costs).find(m => m.currency) || moneyTotals(sales).find(m => m.currency))?.currency || ''

  // Group leads
  type Base = Omit<ReportRow, keyof MoneyRoiRow>
  type Acc = { row: Base; contacts: Set<string>; leads: number; spend: Money[] }
  const groups = new Map<string, Acc>()
  const keyOf = (t: Row): { key: string; base: Base } => {
    if (t.kind === 'wa_link') {
      const l = linkById.get(t.link_id) || {}
      if (opts.group === 'channel') return { key: `channel:${l.channel || t.channel || 'other'}`, base: { kind: 'channel', label: l.channel || t.channel || 'other', sub: null, channel: l.channel || t.channel } }
      return { key: `link:${t.link_id || `deleted:${t.source_label || ''}`}`, base: { kind: 'link', label: l.name || t.source_label || '—', sub: l.source_label || null, link_id: t.link_id, channel: l.channel || t.channel || null } }
    }
    const isPost = t.source_type === 'post'
    const ad = t.source_id ? adById.get(t.source_id) : null
    if (opts.group === 'channel') return { key: `channel:${isPost ? 'post' : 'ad'}`, base: { kind: 'channel', label: isPost ? 'ctwa_post' : 'ctwa_ad', sub: null, channel: isPost ? 'post' : 'ad' } }
    if (opts.group === 'campaign' && ad?.campaign_id) {
      return { key: `campaign:${ad.campaign_id}`, base: { kind: 'campaign', label: ad.campaign_name || ad.campaign_id, sub: null, campaign_id: ad.campaign_id, campaign_name: ad.campaign_name } }
    }
    if (isPost) return { key: `post:${t.source_url || t.source_id}`, base: { kind: 'post', label: t.headline || t.source_url || '—', sub: t.source_url || null, source_url: t.source_url } }
    return {
      key: `ad:${t.source_id || t.source_url}`,
      base: { kind: 'ad', label: ad?.ad_name || t.headline || t.source_id || '—', sub: ad?.campaign_name || null, ad_id: t.source_id, campaign_id: ad?.campaign_id || null, campaign_name: ad?.campaign_name || null, source_url: t.source_url },
    }
  }
  const daily = new Map<string, { ads: number; links: number }>()
  for (const d of bucketsFor(opts, 'day')) daily.set(d, { ads: 0, links: 0 })
  let unattributedLeads = 0
  for (const t of touches) {
    const { key, base } = keyOf(t)
    const acc = groups.get(key) || { row: base, contacts: new Set<string>(), leads: 0, spend: [] as Money[] }
    acc.leads++
    if (t.contact_id) acc.contacts.add(t.contact_id)
    else unattributedLeads++
    groups.set(key, acc)
    const dd = daily.get(localDay(t.created_at, opts.tz))
    if (dd) { if (t.kind === 'wa_link') dd.links++; else dd.ads++ }
  }

  // Costs
  for (const c of costs) {
    const amount = proratedCost(c, opts.from, opts.to)
    if (!amount) continue
    let key = String(c.source_key)
    if (key.startsWith('ad:')) {
      const ad = adById.get(key.slice(3))
      if (opts.group === 'campaign' && ad?.campaign_id) key = `campaign:${ad.campaign_id}`
      if (opts.group === 'channel') key = 'channel:ad'
    } else if (key.startsWith('link:') && opts.group === 'channel') {
      key = `channel:${linkById.get(key.slice(5))?.channel || 'other'}`
    } else if (key.startsWith('campaign:') && opts.group === 'channel') key = 'channel:ad'
    let acc = groups.get(key)
    if (!acc) {
      // spend without leads yet: still a row (shows the money spent)
      const id = key.split(':').slice(1).join(':')
      const ad = key.startsWith('ad:') ? adById.get(id) : null
      const link = key.startsWith('link:') ? linkById.get(id) : null
      const base: Base = key.startsWith('link:')
        ? { kind: 'link', label: link?.name || '—', sub: link?.source_label || null, link_id: id, channel: link?.channel || null }
        : key.startsWith('campaign:')
          ? { kind: 'campaign', label: ads.find((a: Row) => a.campaign_id === id)?.campaign_name || id, sub: null, campaign_id: id }
          : key.startsWith('channel:') ? { kind: 'channel', label: id === 'ad' ? 'ctwa_ad' : id, sub: null, channel: id }
            : { kind: 'ad', label: ad?.ad_name || id, sub: ad?.campaign_name || null, ad_id: id, campaign_id: ad?.campaign_id || null, campaign_name: ad?.campaign_name || null }
      acc = { row: base, contacts: new Set(), leads: 0, spend: [] as Money[] }
      groups.set(key, acc)
    }
    acc.spend.push({ currency: String(c.currency || ''), amount })
  }

  const rows: ReportRow[] = []
  let leads = 0, conversions = 0
  for (const [key, acc] of Array.from(groups.entries())) {
    const buyers = Array.from(acc.contacts).filter(id => salesByContact.has(id))
    rows.push({ ...acc.row, ...moneyRoiRow({ key, leads: acc.leads, conversions: buyers.length, sales: buyers.flatMap(id => salesByContact.get(id)!), spend: acc.spend }, currency) })
    leads += acc.leads; conversions += buyers.length
  }
  rows.sort((a, b) => b.leads - a.leads || b.revenue - a.revenue)
  return {
    from: opts.from, to: opts.to, group: opts.group,
    currency,
    totals: moneyRoiRow({ key: 'total', leads, conversions, sales, spend: Array.from(groups.values()).flatMap(g => g.spend) }, currency),
    rows,
    daily: Array.from(daily.entries()).map(([date, v]) => ({ date, ...v })),
    unattributedLeads,
  }
}

/**
 * Meta Marketing API: ad names / campaigns and spend for the period
 * (GET /act_<id>/insights?level=ad). Uses the account's own token.
 * VERIFY with a real ads token before relying on it.
 */
export async function syncMetaAds(db: DB, userId: string, cfg: { token: string; adAccountId: string; from: string; to: string; actorId?: string | null }): Promise<{ ads: number; spend: number; currency: string }> {
  const account = cfg.adAccountId.replace(/^act_/, '')
  if (!/^\d{5,25}$/.test(account)) throw new Error('invalid_ad_account')
  let url: string | null = `${GRAPH_BASE_URL}/act_${account}/insights`
  let params: Record<string, string> | null = {
    level: 'ad', fields: 'ad_id,ad_name,adset_name,campaign_id,campaign_name,spend,account_currency',
    time_range: JSON.stringify({ since: cfg.from, until: cfg.to }), time_increment: '1', limit: '500', access_token: cfg.token,
  }
  const rows: Row[] = []
  for (let page = 0; url && page < 20; page++) {
    const resp: { data: { data?: Row[]; paging?: { next?: string } } } = await axios.get(url, { params: params || undefined, timeout: 20000 })
    rows.push(...(resp.data?.data || []))
    url = resp.data?.paging?.next || null
    params = null // `next` already carries every parameter
  }
  const now = new Date().toISOString()
  let spend = 0
  const currency = rows.find(r => r.account_currency)?.account_currency || ''
  const latest = new Map<string, Row>()
  for (const r of rows) latest.set(String(r.ad_id), r)
  if (latest.size) {
    await db.from('crm_ads').upsert(Array.from(latest.values()).map(r => ({
      user_id: userId, ad_id: String(r.ad_id), ad_name: r.ad_name || null, campaign_id: r.campaign_id || null,
      campaign_name: r.campaign_name || null, adset_name: r.adset_name || null, synced_at: now,
    })), { onConflict: 'user_id,ad_id' })
  }
  // One row per ad per day (time_increment=1): re-syncing any period replaces
  // exactly those days, so overlapping syncs never count spend twice.
  // Manual entries are never touched.
  await db.from('crm_ad_costs').delete().eq('user_id', userId).eq('origin', 'meta_api').gte('period_start', cfg.from).lte('period_start', cfg.to)
  const costRows = rows.filter(r => Number(r.spend) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date_start))).map(r => {
    spend += Number(r.spend)
    return { user_id: userId, source_key: `ad:${r.ad_id}`, period_start: r.date_start, period_end: r.date_stop || r.date_start, amount: Number(r.spend), currency: r.account_currency || null, origin: 'meta_api', created_by: cfg.actorId || null }
  })
  for (let i = 0; i < costRows.length; i += 500) {
    const { error } = await db.from('crm_ad_costs').insert(costRows.slice(i, i + 500))
    if (error) throw error
  }
  return { ads: rows.length, spend: Math.round(spend * 100) / 100, currency }
}
