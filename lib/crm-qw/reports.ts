// Ads / sources report and ROI (#24, #25, #28).
// Leads = contacts whose FIRST touch (crm_attributions.first_touch) falls in
// the period. Conversions = those leads with a confirmed / paid order (and,
// when the deals table of the pipeline engineer exists, a won deal) up to the
// end of the period. Cost = manual / Meta spend, pro rata to the period.
import axios from 'axios'
import { GRAPH_BASE_URL } from '@/lib/whatsapp'
import { proratedCost, roiRow, type RoiRow } from './logic'
import type { AdsSettings, DB } from './server'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

export type ReportGroup = 'source' | 'campaign' | 'channel'

export interface ReportRow extends RoiRow {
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
  totals: RoiRow
  rows: ReportRow[]
  daily: { date: string; ads: number; links: number }[]
  unattributedLeads: number
}

const day = (iso: string) => iso.slice(0, 10)

export function dateRange(q: { from?: unknown; to?: unknown }): { from: string; to: string } {
  const ok = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
  const to = ok(q.to) ? String(q.to) : new Date().toISOString().slice(0, 10)
  const from = ok(q.from) ? String(q.from) : new Date(Date.parse(to) - 29 * 86400000).toISOString().slice(0, 10)
  return from <= to ? { from, to } : { from: to, to: from }
}

async function selectAll(q: any, max = 20000): Promise<Row[]> {
  const out: Row[] = []
  for (let offset = 0; offset < max; offset += 1000) {
    const { data, error } = await q.range(offset, offset + 999)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  return out
}

export async function buildReport(db: DB, userId: string, opts: { from: string; to: string; group: ReportGroup; settings: AdsSettings }): Promise<Report> {
  const fromIso = `${opts.from}T00:00:00.000Z`
  const toIso = new Date(Date.parse(`${opts.to}T00:00:00.000Z`) + 86400000).toISOString()

  const [touches, links, ads, costs] = await Promise.all([
    selectAll(db.from('crm_attributions').select('contact_id, kind, source_type, source_id, source_url, headline, link_id, channel, created_at')
      .eq('user_id', userId).eq('first_touch', true).gte('created_at', fromIso).lt('created_at', toIso).order('created_at')),
    db.from('crm_wa_links').select('id, name, channel, source_label, code').eq('user_id', userId).then((r: any) => r.data || []),
    db.from('crm_ads').select('ad_id, ad_name, campaign_id, campaign_name, adset_name').eq('user_id', userId).then((r: any) => r.data || []),
    db.from('crm_ad_costs').select('source_key, period_start, period_end, amount, currency').eq('user_id', userId)
      .lte('period_start', opts.to).gte('period_end', opts.from).then((r: any) => r.data || []),
  ])
  const linkById = new Map<string, Row>(links.map((l: Row) => [l.id, l]))
  const adById = new Map<string, Row>(ads.map((a: Row) => [a.ad_id, a]))

  // Conversions of the period's leads
  const contactIds = Array.from(new Set(touches.map(t => t.contact_id).filter(Boolean)))
  const revenueByContact = new Map<string, number>()
  for (let i = 0; i < contactIds.length; i += 200) {
    const chunk = contactIds.slice(i, i + 200)
    const { data: orders } = await db.from('crm_orders').select('contact_id, total, status, payment_status, created_at')
      .eq('user_id', userId).in('contact_id', chunk).lt('created_at', toIso)
    for (const o of orders || []) {
      const won = opts.settings.conversion === 'paid' ? o.payment_status === 'paid'
        : o.payment_status === 'paid' || o.status === 'confirmed' || o.status === 'rescheduled'
      if (won) revenueByContact.set(o.contact_id, (revenueByContact.get(o.contact_id) || 0) + (Number(o.total) || 0))
    }
    // Won deals (pipeline feature, other migration): used when the table exists.
    try {
      const { data: deals, error } = await db.from('deals').select('*').eq('user_id', userId).in('contact_id', chunk)
      if (!error) for (const d of deals || []) {
        const status = String(d.status || d.stage || '').toLowerCase()
        if (status !== 'won') continue
        const value = Number(d.value ?? d.amount ?? 0) || 0
        revenueByContact.set(d.contact_id, (revenueByContact.get(d.contact_id) || 0) + value)
      }
    } catch { /* no deals table */ }
  }

  // Group leads
  type Acc = { row: Omit<ReportRow, keyof RoiRow>; contacts: Set<string>; leads: number; cost: number }
  const groups = new Map<string, Acc>()
  const keyOf = (t: Row): { key: string; base: Omit<ReportRow, keyof RoiRow> } => {
    if (t.kind === 'wa_link') {
      const l = linkById.get(t.link_id) || {}
      if (opts.group === 'channel') return { key: `channel:${l.channel || t.channel || 'other'}`, base: { kind: 'channel', label: l.channel || t.channel || 'other', sub: null, channel: l.channel || t.channel } }
      return { key: `link:${t.link_id}`, base: { kind: 'link', label: l.name || t.source_label || '—', sub: l.source_label || null, link_id: t.link_id, channel: l.channel || t.channel || null } }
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
  for (let d = Date.parse(fromIso); d < Date.parse(toIso); d += 86400000) daily.set(new Date(d).toISOString().slice(0, 10), { ads: 0, links: 0 })
  let unattributedLeads = 0
  for (const t of touches) {
    const { key, base } = keyOf(t)
    const acc = groups.get(key) || { row: base, contacts: new Set<string>(), leads: 0, cost: 0 }
    acc.leads++
    if (t.contact_id) acc.contacts.add(t.contact_id)
    else unattributedLeads++
    groups.set(key, acc)
    const dd = daily.get(day(t.created_at))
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
      const base: Omit<ReportRow, keyof RoiRow> = key.startsWith('link:')
        ? { kind: 'link', label: link?.name || '—', sub: link?.source_label || null, link_id: id, channel: link?.channel || null }
        : key.startsWith('campaign:')
          ? { kind: 'campaign', label: ads.find((a: Row) => a.campaign_id === id)?.campaign_name || id, sub: null, campaign_id: id }
          : key.startsWith('channel:') ? { kind: 'channel', label: id === 'ad' ? 'ctwa_ad' : id, sub: null, channel: id }
            : { kind: 'ad', label: ad?.ad_name || id, sub: ad?.campaign_name || null, ad_id: id, campaign_id: ad?.campaign_id || null, campaign_name: ad?.campaign_name || null }
      acc = { row: base, contacts: new Set(), leads: 0, cost: 0 }
      groups.set(key, acc)
    }
    acc.cost += amount
  }

  const rows: ReportRow[] = []
  let tl = 0, tc = 0, tr = 0, tcost = 0
  for (const [key, acc] of Array.from(groups.entries())) {
    let conversions = 0, revenue = 0
    for (const cid of Array.from(acc.contacts)) {
      const r = revenueByContact.get(cid)
      if (r !== undefined) { conversions++; revenue += r }
    }
    revenue = Math.round(revenue * 100) / 100
    const cost = Math.round(acc.cost * 100) / 100
    rows.push({ ...acc.row, ...roiRow({ key, leads: acc.leads, conversions, revenue, cost }) })
    tl += acc.leads; tc += conversions; tr += revenue; tcost += cost
  }
  rows.sort((a, b) => b.leads - a.leads || b.revenue - a.revenue)
  return {
    from: opts.from, to: opts.to, group: opts.group,
    currency: opts.settings.currency || costs.find((c: Row) => c.currency)?.currency || '',
    totals: roiRow({ key: 'total', leads: tl, conversions: tc, revenue: Math.round(tr * 100) / 100, cost: Math.round(tcost * 100) / 100 }),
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
