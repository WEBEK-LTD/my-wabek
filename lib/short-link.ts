// Short links: /l/<code> counts the click and opens the stored address.
import type { GetServerSidePropsContext, GetServerSidePropsResult } from 'next'
import type { IncomingHttpHeaders } from 'http'
import { v4 as uuidv4 } from 'uuid'
import { isMissingDbObject } from '@/lib/db-compat'
import { supabaseAdmin } from '@/lib/supabase'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { hashClickIp, isBotClick, linkContactId } from '@/lib/link-safety'
import { withVisitorText } from '@/lib/short-link-text'

// Only plain web links may be redirected to (blocks javascript:, data:, etc.)
function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.toString()
  } catch {
    return null
  }
}

/**
 * Visitor country (ISO 3166-1 alpha-2) from the edge headers: Netlify's
 * x-country / x-nf-geo (base64 JSON), Cloudflare's cf-ipcountry. Null when unknown.
 */
function clickCountry(headers: IncomingHttpHeaders): string | null {
  const ok = (v: unknown) => (typeof v === 'string' && /^[A-Za-z]{2}$/.test(v.trim()) && !/^(xx|t1)$/i.test(v.trim()) ? v.trim().toUpperCase() : null)
  const direct = ok(headers['x-country'])
  if (direct) return direct
  const geo = headers['x-nf-geo']
  if (typeof geo === 'string' && geo) {
    try {
      const parsed = JSON.parse(Buffer.from(geo, 'base64').toString('utf8'))
      const fromGeo = ok(parsed?.country?.code)
      if (fromGeo) return fromGeo
    } catch { /* malformed header */ }
  }
  return ok(headers['cf-ipcountry'])
}

/** Props of the page when there is nothing to open; otherwise the answer is a redirect. */
export interface ShortLinkProps { state?: 'inactive' | 'error' }

// A customer who pressed "order" on a shop's site must read what happened, not land on our home page.
function page(context: GetServerSidePropsContext, state: 'inactive' | 'error') {
  context.res.statusCode = state === 'inactive' ? 404 : 503
  context.res.setHeader('Cache-Control', 'private, no-store')
  return { props: { state } }
}

/** getServerSideProps of /l/<code> and /l/<code>/<contact>. */
export async function shortLinkProps(context: GetServerSidePropsContext): Promise<GetServerSidePropsResult<ShortLinkProps>> {
  try {
    return await resolveShortLink(context)
  } catch (e) {
    console.error('[l/code] redirect failed:', e instanceof Error ? e.message : e)
    return page(context, 'error')
  }
}

async function resolveShortLink(context: GetServerSidePropsContext): Promise<GetServerSidePropsResult<ShortLinkProps>> {
  const { code, contact: recipient } = context.params as { code: string; contact?: string }
  if (!code || !/^[A-Za-z0-9_-]{1,64}$/.test(code)) return page(context, 'inactive')
  const db = supabaseAdmin()

  // Link-preview fetchers (WhatsApp, Facebook, Telegram, Slack …), crawlers,
  // scripts and HEAD requests are redirected but never counted, stored or
  // reported as clicks.
  const ua = String(context.req.headers['user-agent'] || '')
  const bot = isBotClick(context.req.method, ua)

  // Atomic click increment (migration 026); falls back to a plain lookup.
  let link: { id: string; original_url: string } | null = null
  let counted = false
  if (bot) {
    const { data, error } = await db.from('tracked_links').select('id, original_url').eq('short_code', code).maybeSingle()
    if (error) throw error
    link = data || null
  } else {
    const { data: rpcRows, error: rpcErr } = await db.rpc('increment_link_clicks', { p_code: code })
    if (!rpcErr) {
      link = (Array.isArray(rpcRows) ? rpcRows[0] : rpcRows) || null
      counted = true
    } else {
      const { data, error } = await db.from('tracked_links').select('id, original_url, click_count').eq('short_code', code).maybeSingle()
      if (error) throw error
      if (data) {
        link = data
        await db.from('tracked_links').update({ click_count: (data.click_count || 0) + 1 }).eq('id', data.id)
        counted = true
      }
    }
  }

  if (!link) return page(context, 'inactive')

  const destination = safeHttpUrl(link.original_url)
  if (!destination) return page(context, 'inactive')

  // Record click — a keyed hash of the IP (unique visitors still countable,
  // the address itself is not stored).
  if (counted) {
    const nfIp = context.req.headers['x-nf-client-connection-ip']
    const ip = (typeof nfIp === 'string' && nfIp.trim())
      || (context.req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      || context.req.socket.remoteAddress || ''
    let owner: { user_id: string; short_code: string } | null = null
    try {
      owner = (await db.from('tracked_links').select('user_id, short_code').eq('id', link.id).maybeSingle()).data
      // The recipient of a campaign (see linksForContact), only among the contacts of the link's owner
      const contactId = linkContactId(recipient ?? context.query.r)
      const { data: contact } = owner?.user_id && contactId
        ? await db.from('contacts').select('phone').eq('id', contactId).eq('user_id', owner.user_id).maybeSingle() : { data: null }
      const row = {
        id: uuidv4(),
        link_id: link.id,
        contact_phone: contact?.phone || null,
        ip_address: hashClickIp(ip.slice(0, 64)),
        user_agent: ua.slice(0, 500),
      }
      const country = clickCountry(context.req.headers)
      const { error } = await db.from('link_clicks').insert(country ? { ...row, country } : row)
      // Before migration 047 there is no country column: store the click without it.
      if (error && country && isMissingDbObject(error)) await db.from('link_clicks').insert(row)
    } catch { /* the click record never blocks the redirect */ }
    try {
      if (owner?.user_id) {
        // Do not hold the visitor's redirect for a slow receiver
        await Promise.race([
          // The stored address: a visitor's text (an order, a name) is not part of the event
          emitWebhookEvent(owner.user_id, 'link_clicked', {
            link_id: link.id, short_code: owner.short_code || code, url: destination, clicked_at: new Date().toISOString(),
          }),
          new Promise(r => setTimeout(r, 1500)),
        ])
      }
    } catch { /* never block the redirect */ }
  }

  return { redirect: { destination: withVisitorText(destination, context.query.text), permanent: false } }
}
