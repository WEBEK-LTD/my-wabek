import type { GetServerSideProps, GetServerSidePropsContext } from 'next'
import type { IncomingHttpHeaders } from 'http'
import Head from 'next/head'
import { isMissingDbObject } from '@/lib/db-compat'
import { supabaseAdmin } from '@/lib/supabase'
import { v4 as uuidv4 } from 'uuid'
import { Button, Spinner } from '@/components/ui'
import { ErrorScreen } from '@/components/marketing/ErrorScreen'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/marketing'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { hashClickIp, isBotClick, linkContactId } from '@/lib/link-safety'

// Visual fallback only: getServerSideProps below always answers with a redirect.
export default function RedirectPage() {
  const { t, lang, dir } = useT(messages)
  return (
    <>
      <Head>
        <title>{t('mk_redirecting')}</title>
        <meta name="robots" content="noindex" />
      </Head>
      <ErrorScreen
        lang={lang}
        dir={dir}
        title={t('mk_redirecting')}
        body={t('mk_redirect_note')}
        actions={<Button href="/" variant="on-deep-ghost">{t('mk_go_home')}</Button>}
      >
        <Spinner className="h-6 w-6 text-brand-green" />
      </ErrorScreen>
    </>
  )
}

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

const HOME = { redirect: { destination: '/', permanent: false } } as const

export const getServerSideProps: GetServerSideProps = async (context) => {
  try {
    return await resolveShortLink(context)
  } catch (e) {
    // A database hiccup must never show the visitor an error page.
    console.error('[l/code] redirect failed:', e instanceof Error ? e.message : e)
    return HOME
  }
}

async function resolveShortLink(context: GetServerSidePropsContext) {
  const { code } = context.params as { code: string }
  if (!code || !/^[A-Za-z0-9_-]{1,64}$/.test(code)) return HOME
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
    const { data } = await db.from('tracked_links').select('id, original_url').eq('short_code', code).maybeSingle()
    link = data || null
  } else {
    const { data: rpcRows, error: rpcErr } = await db.rpc('increment_link_clicks', { p_code: code })
    if (!rpcErr) {
      link = (Array.isArray(rpcRows) ? rpcRows[0] : rpcRows) || null
      counted = true
    } else {
      const { data } = await db.from('tracked_links').select('id, original_url, click_count').eq('short_code', code).maybeSingle()
      if (data) {
        link = data
        await db.from('tracked_links').update({ click_count: (data.click_count || 0) + 1 }).eq('id', data.id)
        counted = true
      }
    }
  }

  if (!link) return HOME

  const destination = safeHttpUrl(link.original_url)
  if (!destination) return HOME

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
      // The recipient of a campaign (`r`, see linksForContact), only among the contacts of the link's owner
      const contactId = linkContactId(context.query.r)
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
          emitWebhookEvent(owner.user_id, 'link_clicked', {
            link_id: link.id, short_code: owner.short_code || code, url: destination, clicked_at: new Date().toISOString(),
          }),
          new Promise(r => setTimeout(r, 1500)),
        ])
      }
    } catch { /* never block the redirect */ }
  }

  return { redirect: { destination, permanent: false } }
}
