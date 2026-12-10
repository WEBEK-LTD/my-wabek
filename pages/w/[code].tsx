import type { GetServerSideProps, GetServerSidePropsContext } from 'next'
import type { IncomingHttpHeaders } from 'http'
import Head from 'next/head'
import { supabaseAdmin } from '@/lib/supabase'
import { Button, Spinner } from '@/components/ui'
import { ErrorScreen } from '@/components/marketing/ErrorScreen'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/marketing'
import { hashClickIp, isBotClick } from '@/lib/link-safety'
import { prefilledWithTag, waMeUrl } from '@/lib/crm-qw/logic'

// Tracked WhatsApp link (CRM #25): /w/<code> counts the click and opens
// wa.me with the link's text + "(ref CODE)", so the first message tells us
// which ad / post / branch / salesperson the customer came from.
export default function WaLinkRedirect() {
  const { t, lang, dir } = useT(messages)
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

async function resolve(context: GetServerSidePropsContext) {
  const code = String((context.params as { code?: string })?.code || '').toUpperCase()
  if (!/^[A-Z2-9]{6,8}$/.test(code)) return HOME
  const db = supabaseAdmin()
  const { data: link } = await db.from('crm_wa_links').select('id, user_id, phone, prefilled_text, is_active').eq('code', code).maybeSingle()
  if (!link || !link.is_active || !link.phone) return HOME
  const ua = String(context.req.headers['user-agent'] || '')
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
  return { redirect: { destination: waMeUrl(link.phone, prefilledWithTag(link.prefilled_text, code)), permanent: false } }
}

export const getServerSideProps: GetServerSideProps = async (context) => {
  try {
    return await resolve(context)
  } catch (e) {
    console.error('[w/code] redirect failed:', e instanceof Error ? e.message : e)
    return HOME
  }
}
