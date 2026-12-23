// Digital business cards for reps (roadmap #119) — server side.
// "Chat on WhatsApp" opens /w/<code> of a tracked link (crm_wa_links,
// channel 'salesperson'), so the first message is tagged with the link code
// and attributed to the rep (crm_attributions.link_id) by the quick-wins
// inbound hook that already exists. Card leads per rep come from there.
import { randomInt } from 'crypto'
import type { IncomingHttpHeaders } from 'http'
import { newLinkCode } from '@/lib/crm-qw/logic'
import { hashClickIp } from '@/lib/link-safety'
import { appBaseUrl } from '@/lib/email'
import { CARD_SLUG_RE, SOCIALS, cardSlug, safeWebsite, socialUrl, type Social } from './core/vcard'
import { badRequest, check, isUuid, str, type DB } from './server'

export interface CardRow {
  id: string; user_id: string; member_id: string; slug: string; full_name: string; job_title: string | null; company: string | null
  branch_id: string | null; branch_label: string | null; photo_url: string | null; phone: string | null; whatsapp: string | null
  email: string | null; website: string | null; address: string | null; bio: string | null; socials: Record<string, string>
  theme_color: string; wa_link_id: string | null; is_active: boolean; views: number; saves: number; wa_clicks: number
  created_at: string; updated_at: string
}

export const cardUrl = (slug: string) => `${appBaseUrl()}/card/${slug}`

const digits = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const d = v.replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660)).replace(/\D/g, '').replace(/^00/, '')
  return d.length >= 8 && d.length <= 15 ? d : null
}
const email = (v: unknown): string | null => (typeof v === 'string' && /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v.trim()) ? v.trim().slice(0, 200) : null)
const httpsPhoto = (v: unknown): string | null => (typeof v === 'string' && /^https:\/\/[^\s"'<>]{4,600}$/.test(v.trim()) ? v.trim() : null)

/** Card create / update body (partial on update). */
export function parseCardInput(b: Record<string, unknown>, partial: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const has = (k: string) => b[k] !== undefined
  if (!partial || has('member_id')) {
    if (!isUuid(b.member_id)) throw badRequest('invalid_member', 'Choose the team member', 'member_id')
    out.member_id = b.member_id
  }
  if (!partial || has('full_name')) {
    const n = str(b.full_name, 120)
    if (!n) throw badRequest('invalid_name', 'Name is required', 'full_name')
    out.full_name = n
  }
  if (has('slug')) {
    const s = typeof b.slug === 'string' ? b.slug.trim().toLowerCase() : ''
    if (s && !CARD_SLUG_RE.test(s)) throw badRequest('invalid_slug', 'Use 3–60 lowercase letters, numbers and dashes', 'slug')
    if (s) out.slug = s
  }
  if (has('job_title')) out.job_title = str(b.job_title, 120)
  if (has('company')) out.company = str(b.company, 120)
  if (has('branch_label')) out.branch_label = str(b.branch_label, 120)
  if (has('branch_id')) out.branch_id = isUuid(b.branch_id) ? b.branch_id : null
  if (has('photo_url')) { out.photo_url = httpsPhoto(b.photo_url); if (b.photo_url && !out.photo_url) throw badRequest('invalid_photo_url', 'The photo needs a link that starts with https://', 'photo_url') }
  if (has('phone')) { out.phone = b.phone ? digits(b.phone) : null; if (b.phone && !out.phone) throw badRequest('invalid_phone', 'Enter the phone number with the country code', 'phone') }
  if (has('whatsapp')) { out.whatsapp = b.whatsapp ? digits(b.whatsapp) : null; if (b.whatsapp && !out.whatsapp) throw badRequest('invalid_phone', 'Enter the WhatsApp number with the country code', 'whatsapp') }
  if (has('email')) { out.email = b.email ? email(b.email) : null; if (b.email && !out.email) throw badRequest('invalid_email', 'Enter a valid email address', 'email') }
  if (has('website')) { out.website = b.website ? safeWebsite(b.website) : null; if (b.website && !out.website) throw badRequest('invalid_website', 'Enter a valid website address', 'website') }
  if (has('address')) out.address = str(b.address, 300)
  if (has('bio')) out.bio = str(b.bio, 600)
  if (has('theme_color')) {
    out.theme_color = b.theme_color || '#12B5BE'
    if (!/^#[0-9a-f]{6}$/i.test(String(out.theme_color))) throw badRequest('invalid_color', 'Enter a colour like #12B5BE', 'theme_color')
  }
  if (has('is_active')) out.is_active = b.is_active !== false
  if (has('socials')) {
    const raw = (b.socials && typeof b.socials === 'object' ? b.socials : {}) as Record<string, unknown>
    const socials: Record<string, string> = {}
    for (const k of SOCIALS) {
      if (!raw[k]) continue
      const u = socialUrl(k as Social, raw[k])
      if (!u) throw badRequest('invalid_social', `Enter a valid ${k} profile`, `socials.${k}`)
      socials[k] = u
    }
    out.socials = socials
  }
  return out
}

/** A free slug from the rep's name (random suffix when taken). */
export async function freeSlug(db: DB, name: string, wanted?: string | null, exceptId?: string): Promise<string> {
  const candidates = [wanted, cardSlug(name)].filter((s): s is string => !!s && CARD_SLUG_RE.test(s))
  for (let i = 0; i < 6; i++) candidates.push(cardSlug(name, randomInt(36 ** 3, 36 ** 4).toString(36)))
  for (const c of candidates) {
    const { data } = await db.from('business_cards').select('id').ilike('slug', c).maybeSingle()
    if (!data || (exceptId && (data as { id: string }).id === exceptId)) return c
    if (wanted && c === wanted) throw badRequest('slug_taken', 'This address is taken. Choose another one.', 'slug')
  }
  throw new Error('no free slug')
}

/**
 * The rep's tracked WhatsApp link (crm_wa_links, channel 'salesperson'),
 * created on first use on the account's number. Not counted against the
 * max_wa_links limit of tracked-link campaigns.
 */
export async function ensureRepLink(db: DB, card: Pick<CardRow, 'id' | 'user_id' | 'full_name' | 'wa_link_id'>, actorId: string, instanceId?: string | null): Promise<string | null> {
  if (card.wa_link_id) {
    const { data } = await db.from('crm_wa_links').select('id').eq('id', card.wa_link_id).eq('user_id', card.user_id).maybeSingle()
    if (data) return card.wa_link_id
  }
  let q = db.from('whatsapp_instances').select('id, phone_number, status').eq('user_id', card.user_id)
  if (instanceId) q = q.eq('id', instanceId)
  const { data: insts } = await q.order('created_at')
  const inst = ((insts || []) as { id: string; phone_number: string | null; status: string | null }[])
    .filter(i => String(i.phone_number || '').replace(/\D/g, '').length >= 8)
    .sort((a, b) => Number(['connected', 'active', 'open', 'ready'].includes(String(b.status))) - Number(['connected', 'active', 'open', 'ready'].includes(String(a.status))))[0]
  if (!inst) return null
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = newLinkCode(() => randomInt(0, 1_000_000) / 1_000_000, attempt < 4 ? 6 : 7)
    const { data, error } = await db.from('crm_wa_links').insert({
      user_id: card.user_id, instance_id: inst.id, phone: String(inst.phone_number).replace(/\D/g, ''), code, created_by: actorId,
      name: `${card.full_name} · card`.slice(0, 120), channel: 'salesperson', source_label: card.full_name.slice(0, 120), prefilled_text: null, is_active: true,
    }).select('id').single()
    if (!error) {
      const { data: mine } = await db.from('business_cards').update({ wa_link_id: data.id }).eq('id', card.id).is('wa_link_id', null).select('id')
      if (mine?.length) return data.id as string
      // Another request made the link first.
      await db.from('crm_wa_links').delete().eq('id', data.id)
      const { data: now } = await db.from('business_cards').select('wa_link_id').eq('id', card.id).maybeSingle()
      return (now as { wa_link_id: string | null } | null)?.wa_link_id || null
    }
    if ((error as { code?: string }).code !== '23505') { console.error('[cards] link create failed:', error.message); return null }
  }
  return null
}

/** Card stats per rep: views, saves, WhatsApp taps, and leads / messages through the rep's link. */
export async function cardStats(db: DB, ownerId: string, cards: CardRow[], days = 30) {
  const since = new Date(Date.now() - days * 86400_000).toISOString()
  const ids = cards.map(c => c.id)
  const links = cards.map(c => c.wa_link_id).filter((x): x is string => !!x)
  const [{ data: ev }, { data: touches }] = await Promise.all([
    ids.length ? db.from('business_card_events').select('card_id, kind').eq('user_id', ownerId).in('card_id', ids).gte('created_at', since).limit(50000) : Promise.resolve({ data: [] }),
    links.length ? db.from('crm_attributions').select('link_id, contact_id, first_touch, created_at').eq('user_id', ownerId).in('link_id', links).limit(20000) : Promise.resolve({ data: [] }),
  ])
  const out = new Map<string, { views: number; saves: number; whatsapp: number; calls: number; emails: number; leads: number; leads_period: number; conversations: number }>()
  for (const c of cards) out.set(c.id, { views: 0, saves: 0, whatsapp: 0, calls: 0, emails: 0, leads: 0, leads_period: 0, conversations: 0 })
  for (const e of (ev || []) as { card_id: string; kind: string }[]) {
    const s = out.get(e.card_id)
    if (!s) continue
    if (e.kind === 'view') s.views++
    else if (e.kind === 'vcard') s.saves++
    else if (e.kind === 'whatsapp') s.whatsapp++
    else if (e.kind === 'call') s.calls++
    else if (e.kind === 'email') s.emails++
  }
  const byLink = new Map(cards.filter(c => c.wa_link_id).map(c => [c.wa_link_id as string, c.id]))
  const leadSets = new Map<string, Set<string>>()
  for (const t of (touches || []) as { link_id: string; contact_id: string | null; first_touch: boolean; created_at: string }[]) {
    const cardId = byLink.get(t.link_id)
    const s = cardId ? out.get(cardId) : null
    if (!s || !cardId) continue
    s.conversations++
    if (t.first_touch && t.contact_id) {
      const set = leadSets.get(cardId) || new Set<string>()
      if (!set.has(t.contact_id)) { set.add(t.contact_id); s.leads++; if (t.created_at >= since) s.leads_period++ }
      leadSets.set(cardId, set)
    }
  }
  return out
}

// ── Public page ──────────────────────────────────────────────────────────────

export interface PublicCard {
  slug: string; full_name: string; job_title: string | null; company: string | null; branch: string | null; photo_url: string | null
  phone: string | null; whatsapp: string | null; email: string | null; website: string | null; address: string | null; bio: string | null
  socials: Record<string, string>; theme_color: string; wa_url: string | null; url: string
}

export async function loadPublicCard(db: DB, slug: string): Promise<(PublicCard & { id: string; user_id: string }) | null> {
  const s = String(slug || '').trim().toLowerCase()
  if (!CARD_SLUG_RE.test(s)) return null
  const { data, error } = await db.from('business_cards').select('*').ilike('slug', s).eq('is_active', true).maybeSingle()
  if (error || !data) return null
  const c = data as CardRow
  const { fieldAccess } = await import('./server')
  const access = await fieldAccess(c.user_id).catch(() => null)
  if (!access?.features.cards) return null
  let waUrl: string | null = null
  // The number may have been connected after the card was made.
  const linkId = c.wa_link_id || await ensureRepLink(db, c, c.member_id)
  if (linkId) {
    const { data: link } = await db.from('crm_wa_links').select('code, is_active').eq('id', linkId).maybeSingle()
    if (link && (link as { is_active: boolean }).is_active) waUrl = `${appBaseUrl()}/w/${(link as { code: string }).code}`
  }
  if (!waUrl && c.whatsapp) waUrl = `https://wa.me/${c.whatsapp}`
  return {
    id: c.id, user_id: c.user_id, slug: c.slug, full_name: c.full_name, job_title: c.job_title, company: c.company, branch: c.branch_label,
    photo_url: c.photo_url, phone: c.phone, whatsapp: c.whatsapp, email: c.email, website: c.website, address: c.address, bio: c.bio,
    socials: c.socials || {}, theme_color: c.theme_color, wa_url: waUrl, url: cardUrl(c.slug),
  }
}

function device(ua: string): string {
  if (/iphone|ipad|ios/i.test(ua)) return 'ios'
  if (/android/i.test(ua)) return 'android'
  if (/windows|macintosh|mac os|linux|cros/i.test(ua)) return 'desktop'
  return 'other'
}

/** Record a card event (never throws). Bots and link previews are not counted. */
export async function recordCardEvent(db: DB, card: { id: string; user_id: string }, kind: 'view' | 'vcard' | 'whatsapp' | 'call' | 'email' | 'share', headers: IncomingHttpHeaders, remote?: string | null): Promise<void> {
  try {
    const ua = String(headers['user-agent'] || '')
    if (/bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|telegram|discord/i.test(ua)) return
    const nf = headers['x-nf-client-connection-ip']
    const ip = (typeof nf === 'string' && nf.trim()) || String(headers['x-forwarded-for'] || '').split(',')[0].trim() || remote || ''
    let referer: string | null = null
    try { referer = headers.referer ? new URL(String(headers.referer)).hostname.slice(0, 120) : null } catch { referer = null }
    await Promise.all([
      db.from('business_card_events').insert({ user_id: card.user_id, card_id: card.id, kind, device: device(ua), referer_host: referer, ip_hash: hashClickIp(ip.slice(0, 64)) }),
      db.rpc('business_card_bump', { p_card: card.id, p_kind: kind }),
    ])
  } catch { /* analytics never block the card */ }
}

export { check }
