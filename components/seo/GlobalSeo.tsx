import React, { useEffect, useState } from 'react'
import Head from 'next/head'
import Script from 'next/script'
import Link from 'next/link'
import Router, { useRouter } from 'next/router'
import { BRAND_ASSETS, brandOverride } from '@/hooks/useWhiteLabel'
import { SHELL_ROUTE_RE } from '@/lib/i18n'
import { useT } from '@/lib/i18n-local'
import { isPrivatePath, isSeoLang, type PublicSeoConfig } from '@/lib/seo/config'
import { Button } from '@/components/ui'
import messages from '@/locales/public/seo'
import { useSeo } from './SeoContext'

/** Cookie-consent choice (only asked when the admin turns the banner on). */
export const CONSENT_KEY = 'wabek_consent'
type Consent = 'granted' | 'denied' | null

function readConsent(): Consent {
  try {
    const v = localStorage.getItem(CONSENT_KEY)
    return v === 'granted' || v === 'denied' ? v : null
  } catch { return null }
}

/** [choice, set, ready]: `ready` turns true after mount (the choice lives in localStorage). */
function useConsent(): [Consent, (v: 'granted' | 'denied') => void, boolean] {
  const [consent, setConsent] = useState<Consent>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setConsent(readConsent())
    setReady(true)
    const on = () => setConsent(readConsent())
    window.addEventListener('wabek-consent', on)
    return () => window.removeEventListener('wabek-consent', on)
  }, [])
  const set = (v: 'granted' | 'denied') => {
    try { localStorage.setItem(CONSENT_KEY, v) } catch { /* storage blocked: choice lasts for this page */ }
    setConsent(v)
    window.dispatchEvent(new Event('wabek-consent'))
  }
  return [consent, set, ready]
}

/** HTML attribute names → React props for the admin's custom <meta>/<link> tags. */
const ATTR_PROPS: Record<string, string> = { 'http-equiv': 'httpEquiv', charset: 'charSet', crossorigin: 'crossOrigin', hreflang: 'hrefLang', referrerpolicy: 'referrerPolicy', itemprop: 'itemProp' }
const toProps = (attrs: Record<string, string>) => Object.fromEntries(Object.entries(attrs).map(([k, v]) => [ATTR_PROPS[k] || k, v]))

/** GA4 / GTM / Meta Pixel / Hotjar / Clarity, public pages only. IDs are validated in normalizeSeoConfig. */
function Analytics({ a }: { a: PublicSeoConfig['analytics'] }) {
  // Meta Pixel does not track client-side navigations by itself (GA4 enhanced measurement does).
  useEffect(() => {
    if (!a.metaPixel) return
    const onRoute = () => { const w = window as unknown as { fbq?: (...args: unknown[]) => void }; w.fbq?.('track', 'PageView') }
    Router.events.on('routeChangeComplete', onRoute)
    return () => Router.events.off('routeChangeComplete', onRoute)
  }, [a.metaPixel])

  return (
    <>
      {a.ga4 && (
        <>
          <Script id="ga4-src" strategy="afterInteractive" src={`https://www.googletagmanager.com/gtag/js?id=${a.ga4}`} />
          <Script id="ga4-init" strategy="afterInteractive">
            {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${a.ga4}',{anonymize_ip:true});`}
          </Script>
        </>
      )}
      {a.gtm && (
        <Script id="gtm-init" strategy="afterInteractive">
          {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${a.gtm}');`}
        </Script>
      )}
      {a.metaPixel && (
        <Script id="meta-pixel" strategy="afterInteractive">
          {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${a.metaPixel}');fbq('track','PageView');`}
        </Script>
      )}
      {a.hotjar && (
        <Script id="hotjar" strategy="lazyOnload">
          {`(function(h,o,t,j,a,r){h.hj=h.hj||function(){(h.hj.q=h.hj.q||[]).push(arguments)};h._hjSettings={hjid:${a.hotjar},hjsv:6};a=o.getElementsByTagName('head')[0];r=o.createElement('script');r.async=1;r.src=t+h._hjSettings.hjid+j+h._hjSettings.hjsv;a.appendChild(r);})(window,document,'https://static.hotjar.com/c/hotjar-','.js?sv=');`}
        </Script>
      )}
      {a.clarity && (
        <Script id="clarity" strategy="lazyOnload">
          {`(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","${a.clarity}");`}
        </Script>
      )}
    </>
  )
}

function ConsentBanner({ onChoose }: { onChoose: (v: 'granted' | 'denied') => void }) {
  const { t, dir } = useT(messages)
  return (
    <div role="region" aria-label={t('consent_title')} dir={dir}
      className="fixed inset-x-3 bottom-3 z-[60] mx-auto max-w-xl rounded-2xl border border-line bg-surface p-4 text-ink shadow-card sm:inset-x-4 sm:bottom-4">
      <p className="text-sm font-semibold">{t('consent_title')}</p>
      <p className="mt-1 text-[13px] leading-relaxed text-body">
        {t('consent_body')}{' '}
        <Link href="/legal/privacy" className="font-medium text-link underline-offset-4 hover:underline">{t('consent_privacy')}</Link>
      </p>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={() => onChoose('denied')}>{t('consent_decline')}</Button>
        <Button size="sm" onClick={() => onChoose('granted')}>{t('consent_accept')}</Button>
      </div>
    </div>
  )
}

/** Routes that set their own tab title: auth screens (<AuthLayout>) and the error pages. */
const OWN_TITLE_RE = /^\/(auth\/(login|register|forgot-password|reset-password|team-invite)|404|500)$/

/**
 * Site-wide head for every route (favicon, viewport, fallback title) plus,
 * on public routes only (not /dashboard or /admin): search-engine
 * verification tags, admin custom <meta>/<link> tags, analytics and the
 * optional cookie banner. Page-specific tags come from <PageSeo> (rendered
 * later, so its tags with the same key win).
 */
export function GlobalSeo() {
  const router = useRouter()
  const { config, loaded, page } = useSeo()
  const [consent, setConsent, consentReady] = useConsent()
  const { lang } = useT(messages)
  const isShell = SHELL_ROUTE_RE.test(router.pathname)
  const ownTitle = !!page || OWN_TITLE_RE.test(router.pathname)
  const path = (router.asPath || '/').split(/[?#]/)[0] || '/'
  const favicon = brandOverride(config.favicon) || BRAND_ASSETS.favicon
  const v = config.verification
  const a = config.analytics
  const hasAnalytics = !!(a.ga4 || a.gtm || a.metaPixel || a.hotjar || a.clarity)
  const analyticsAllowed = config.consent === 'none' || (consentReady && consent === 'granted')
  const fallbackDesc = (isSeoLang(lang) ? config.defaults[lang] : config.defaults.ar).description
  const noindex = !config.indexSite || isPrivatePath(path) || router.pathname === '/404' || router.pathname === '/500'

  return (
    <>
      <Head>
        {/* Fallback title only on routes that set none: withSeo() routes render
            <PageSeo>, the auth screens <AuthLayout>. next/head keeps the title of the
            last-mounted <Head>, which is not always the page's after hydration, so
            the browser tab showed "WABEK" instead of the page title. */}
        {!ownTitle && <title key="title">{config.siteName}</title>}
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <link key="favicon" rel="icon" href={favicon} />
        <link key="apple-touch-icon" rel="apple-touch-icon" href={brandOverride(config.favicon) || BRAND_ASSETS.appleTouch} />
        {/* Web app manifest (the kiosk page links its own). */}
        {router.pathname !== '/kiosk' && <link key="manifest" rel="manifest" href="/site.webmanifest" />}
        {!isShell && fallbackDesc && <meta key="description" name="description" content={fallbackDesc} />}
        {!isShell && <meta key="robots" name="robots" content={noindex ? 'noindex, follow' : 'index, follow'} />}
        {!isShell && !noindex && <link key="canonical" rel="canonical" href={config.siteUrl + (path === '/' ? '' : path)} />}
        {!isShell && v.google && <meta key="v-google" name="google-site-verification" content={v.google} />}
        {!isShell && v.bing && <meta key="v-bing" name="msvalidate.01" content={v.bing} />}
        {!isShell && v.yandex && <meta key="v-yandex" name="yandex-verification" content={v.yandex} />}
        {!isShell && v.baidu && <meta key="v-baidu" name="baidu-site-verification" content={v.baidu} />}
        {/* Fallback: the site's own Pinterest claim (overridden by the admin value). */}
        {!isShell && <meta key="v-pinterest" name="p:domain_verify" content={v.pinterest || '67f0db54e40ee97b1eeb7675f199e477'} />}
        {!isShell && config.customHead.map((tag, i) => (tag.tag === 'meta'
          ? <meta key={'custom-' + i} {...toProps(tag.attrs)} />
          : <link key={'custom-' + i} {...toProps(tag.attrs)} />))}
      </Head>
      {!isShell && loaded && hasAnalytics && analyticsAllowed && <Analytics a={a} />}
      {!isShell && loaded && a.gtm && analyticsAllowed && (
        <noscript>
          <iframe src={`https://www.googletagmanager.com/ns.html?id=${a.gtm}`} height="0" width="0" style={{ display: 'none', visibility: 'hidden' }} title="GTM" />
        </noscript>
      )}
      {!isShell && loaded && hasAnalytics && config.consent === 'banner' && consentReady && consent === null && <ConsentBanner onChoose={setConsent} />}
    </>
  )
}

export default GlobalSeo
