import { GetServerSideProps } from 'next'
import Head from 'next/head'
import { supabaseAdmin } from '@/lib/supabase'
import { v4 as uuidv4 } from 'uuid'
import { Button, Spinner } from '@/components/ui'
import { ErrorScreen } from '@/components/marketing/ErrorScreen'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/marketing'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { hashClickIp, isBotClick } from '@/lib/link-safety'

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

export const getServerSideProps: GetServerSideProps = async (context) => {
  const { code } = context.params as { code: string }
  if (!code || !/^[A-Za-z0-9_-]{1,64}$/.test(code)) return { redirect: { destination: '/', permanent: false } }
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

  if (!link) return { redirect: { destination: '/', permanent: false } }

  const destination = safeHttpUrl(link.original_url)
  if (!destination) return { redirect: { destination: '/', permanent: false } }

  // Record click — a keyed hash of the IP (unique visitors still countable,
  // the address itself is not stored).
  if (counted) {
    const nfIp = context.req.headers['x-nf-client-connection-ip']
    const ip = (typeof nfIp === 'string' && nfIp.trim())
      || (context.req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
      || context.req.socket.remoteAddress || ''
    await db.from('link_clicks').insert({
      id: uuidv4(),
      link_id: link.id,
      ip_address: hashClickIp(ip.slice(0, 64)),
      user_agent: ua.slice(0, 500),
    })
    try {
      const { data: owner } = await db.from('tracked_links').select('user_id, short_code').eq('id', link.id).maybeSingle()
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
