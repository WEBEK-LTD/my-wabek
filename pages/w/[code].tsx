import type { GetServerSideProps, GetServerSidePropsContext } from 'next'
import type { IncomingHttpHeaders } from 'http'
import Head from 'next/head'
import { supabaseAdmin } from '@/lib/supabase'
import { Button, Spinner } from '@/components/ui'
import { ErrorScreen } from '@/components/marketing/ErrorScreen'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/marketing'
import { hashClickIp, isBotClick } from '@/lib/link-safety'
import { storeName } from '@/lib/crm-qw/server'
import { prefilledWithTag, waMeUrl } from '@/lib/crm-qw/logic'
import { currentPhone } from '@/lib/crm-qw/links'
import { isPreviewCrawler, shareCard, shareCardHtml } from '@/lib/crm-qw/share-card'

// Tracked WhatsApp link (CRM #25): /w/<code> counts the click and opens
// wa.me with the link's text + "(ref CODE)", so the first message tells us
// which ad / post / branch / salesperson the customer came from.
// Link-preview crawlers (WhatsApp, Facebook, Telegram, X, Slack…) get a 200
// HTML page with the link's share card (Open Graph) instead, and are not counted.
// A link that was switched off or deleted says so: a printed code must not end on our home page.
export default function WaLinkRedirect({ inactive }: { inactive?: { shop: string | null } }) {
  const { t, lang, dir } = useT(messages)
  if (inactive) {
    return (
      <>
        <Head>
          <title>{t('mk_link_inactive')}</title>
          <meta name="robots" content="noindex" />
        </Head>
        <ErrorScreen lang={lang} dir={dir} title={t('mk_link_inactive')} body={inactive.shop ? t('mk_link_inactive_shop', { shop: inactive.shop }) : t('mk_link_inactive_note')} />
      </>
    )
  }
  return (
    <>
      <Head>
        <title>{t('mk_redirecting')}</title>
        <meta name="robots" content="noindex" />
      </Head>
      <ErrorScreen lang={lang} dir={dir} title={t('mk_redirecting')} body={t('mk_redirect_note')}
        actions={<Button href="/" variant="on-deep-ghost">{t('mk_go_home')}</Button>}>
        <Spinner className="h-6 w-6 text-brand-green" />
      </ErrorScreen>
    </>
  )
}

function country(headers: IncomingHttpHeaders): string | null {
  const ok = (v: unknown) => (typeof v === 'string' && /^[A-Za-z]{2}$/.test(v.trim()) && !/^(xx|t1)$/i.test(v.trim()) ? v.trim().toUpperCase() : null)
  const direct = ok(headers['x-country'])
  if (direct) return direct
  const geo = headers['x-nf-geo']
  if (typeof geo === 'string' && geo) {
    try { const fromGeo = ok(JSON.parse(Buffer.from(geo, 'base64').toString('utf8'))?.country?.code); if (fromGeo) return fromGeo } catch { /* malformed */ }
  }
  return ok(headers['cf-ipcountry'])
}

function device(ua: string): string {
  if (/iphone|ipad|ios/i.test(ua)) return 'ios'
  if (/android/i.test(ua)) return 'android'
  if (/windows|macintosh|mac os|linux|cros/i.test(ua)) return 'desktop'
  return 'other'
}

function refererHost(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null
  try { return new URL(raw).hostname.slice(0, 120) } catch { return null }
}

const HOME = { redirect: { destination: '/', permanent: false } } as const

async function inactivePage(context: GetServerSidePropsContext, ownerId: string | null) {
  context.res.statusCode = 404
  context.res.setHeader('Cache-Control', 'private, no-store')
  if (!ownerId) return { props: { inactive: { shop: null } } }
  const { data } = await supabaseAdmin().from('white_label_settings').select('brand_name').eq('user_id', ownerId).maybeSingle()
  const shop = data?.brand_name || await storeName(supabaseAdmin(), ownerId) || null
  return { props: { inactive: { shop } } }
}

/** https://<host> the link was opened on (custom domains included), else the app URL. */
function originOf(context: GetServerSidePropsContext): string {
  const fwd = context.req.headers['x-forwarded-host']
  const host = String((typeof fwd === 'string' && fwd.split(',')[0].trim()) || context.req.headers.host || '').toLowerCase()
  if (/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/.test(host)) return `https://${host}`
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return `http://${host}`
  return (process.env.NEXT_PUBLIC_APP_URL || 'https://waabek.com').replace(/\/+$/, '')
}

async function sendShareCard(context: GetServerSidePropsContext, link: Record<string, unknown>, code: string, waUrl: string) {
  const db = supabaseAdmin()
  const [{ data: wl }, { data: inst }] = await Promise.all([
    db.from('white_label_settings').select('brand_name, brand_logo').eq('user_id', String(link.user_id)).maybeSingle(),
    link.instance_id ? db.from('whatsapp_instances').select('display_name').eq('id', String(link.instance_id)).maybeSingle() : Promise.resolve({ data: null }),
  ])
  const card = shareCard({
    code, origin: originOf(context),
    link: link as unknown as Parameters<typeof shareCard>[0]['link'],
    businessName: (wl as { brand_name?: string | null } | null)?.brand_name || (inst as { display_name?: string | null } | null)?.display_name || null,
    logoUrl: (wl as { brand_logo?: string | null } | null)?.brand_logo || null,
  })
  const res = context.res
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  // The same address sends people to WhatsApp: no cache may keep this page for them.
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Robots-Tag', 'noindex')
  res.end(context.req.method === 'HEAD' ? undefined : shareCardHtml(card, waUrl))
}

async function resolve(context: GetServerSidePropsContext) {
  const code = String((context.params as { code?: string })?.code || '').toUpperCase()
  if (!/^[A-Z2-9]{6,8}$/.test(code)) return inactivePage(context, null)
  const db = supabaseAdmin()
  const { data: link, error } = await db.from('crm_wa_links').select('*').eq('code', code).maybeSingle()
  if (error) throw error
  if (!link?.is_active) return inactivePage(context, link?.user_id || null)
  const { data: connection } = link.instance_id ? await db.from('whatsapp_instances').select('phone_number').eq('id', link.instance_id).maybeSingle() : { data: null }
  const phone = currentPhone(link, connection)
  if (!phone) return inactivePage(context, link.user_id)
  const waUrl = waMeUrl(phone, prefilledWithTag(link.prefilled_text, code))
  const ua = String(context.req.headers['user-agent'] || '')
  if (isPreviewCrawler(ua)) {
    try {
      await sendShareCard(context, link, code, waUrl)
      return { props: {} }
    } catch (e) {
      console.error('[w/code] share card failed:', e instanceof Error ? e.message : e)
    }
  }
  if (!isBotClick(context.req.method, ua)) {
    try {
      const nfIp = context.req.headers['x-nf-client-connection-ip']
      const ip = (typeof nfIp === 'string' && nfIp.trim()) || (context.req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || context.req.socket.remoteAddress || ''
      await Promise.all([
        db.rpc('crm_wa_link_click', { p_link: link.id }),
        db.from('crm_wa_link_clicks').insert({
          link_id: link.id, user_id: link.user_id, country: country(context.req.headers), device: device(ua),
          referer_host: refererHost(context.req.headers.referer), ip_hash: hashClickIp(ip.slice(0, 64)),
        }),
      ])
    } catch { /* the click record never blocks the redirect */ }
  }
  return { redirect: { destination: waUrl, permanent: false } }
}

export const getServerSideProps: GetServerSideProps = async (context) => {
  try {
    return await resolve(context)
  } catch (e) {
    console.error('[w/code] redirect failed:', e instanceof Error ? e.message : e)
    return HOME
  }
}
