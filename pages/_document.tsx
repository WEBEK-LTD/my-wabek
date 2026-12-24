import Document, { Html, Head, Main, NextScript, type DocumentContext, type DocumentInitialProps } from 'next/document'
import { THEME_INIT_SCRIPT, THEME_COLORS } from '@/hooks/useTheme'
import { LANG_INIT_SCRIPT, LANG_PENDING_CSS, DEFAULT_LANG, LANG_COOKIE, SHELL_ROUTE_RE, routeLang, translations } from '@/lib/i18n'
import { queryLang } from '@/lib/seo/config'

interface Props extends DocumentInitialProps {
  lang: string
  dir: 'rtl' | 'ltr'
  /** The route fixes the language (/en/… docs, /docs): the client script must not override it. */
  fixed: boolean
}

function cookieLang(header: string | undefined): string | null {
  if (!header) return null
  const m = header.match(new RegExp('(?:^|;\\s*)' + LANG_COOKIE + '=([a-z]{2})'))
  return m && translations[m[1]] ? m[1] : null
}

export default class AppDocument extends Document<Props> {
  static async getInitialProps(ctx: DocumentContext): Promise<Props> {
    const initial = await Document.getInitialProps(ctx)
    // The URL fixes the language: /en/… and /docs, or `?lang=xx` (hreflang alternates of public pages).
    const fromRoute = routeLang(ctx.asPath || ctx.pathname) || queryLang(ctx.query?.lang)
    // Otherwise, in the app shells: the language cookie (mirrors the stored choice), else Arabic.
    // Public pages: the language they were rendered in (see render()); LANG_INIT_SCRIPT then
    // applies the visitor's language when it differs.
    const shell = SHELL_ROUTE_RE.test(ctx.pathname || '')
    const lang = fromRoute || (shell ? cookieLang(ctx.req?.headers?.cookie) : null) || DEFAULT_LANG
    return { ...initial, lang, dir: lang === 'ar' ? 'rtl' : 'ltr', fixed: !!fromRoute }
  }

  render() {
    const { fixed = false } = this.props
    // Public pages server-rendered per language (withSeo) may use the visitor's language
    // cookie on the bare URL: <html lang/dir> must match the language the page was rendered in.
    const seoLang = (this.props.__NEXT_DATA__?.props as { pageProps?: { __seo?: { lang?: unknown } } } | undefined)?.pageProps?.__seo?.lang
    const lang = !fixed && typeof seoLang === 'string' && translations[seoLang] ? seoLang : (this.props.lang || DEFAULT_LANG)
    const dir = lang === 'ar' ? 'rtl' : 'ltr'
    return (
      // LANG_INIT_SCRIPT applies the stored language before paint unless the route fixes it.
      <Html lang={lang} dir={dir} data-lang-fixed={fixed ? '' : undefined} suppressHydrationWarning>
        <Head>
          <meta name="theme-color" content={THEME_COLORS.light} />
          <meta name="color-scheme" content="light dark" />
          <link rel="icon" type="image/png" sizes="32x32" href="/brand/favicon-32.png" />
          <link rel="apple-touch-icon" sizes="180x180" href="/brand/apple-touch-icon.png" />

          {/* Set language/direction and theme before first paint (no flash). */}
          <style dangerouslySetInnerHTML={{ __html: LANG_PENDING_CSS }} />
          <script dangerouslySetInnerHTML={{ __html: LANG_INIT_SCRIPT + THEME_INIT_SCRIPT }} />

          {/* Readex Pro (Arabic + Latin) for UI, Fira Code for code blocks */}
          <link rel="preconnect" href="https://fonts.googleapis.com" />
          <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
          <link
            href="https://fonts.googleapis.com/css2?family=Readex+Pro:wght@300;400;500;600;700&family=Fira+Code:wght@400;500&display=swap"
            rel="stylesheet"
          />

          {/* Service Worker for Push Notifications */}
          <script dangerouslySetInnerHTML={{ __html: `
            if ('serviceWorker' in navigator) {
              window.addEventListener('load', function() {
                navigator.serviceWorker.register('/sw.js').catch(function() {});
              });
            }
          `}} />
        </Head>
        <body>
          {/* Cloudflare replaces e-mail links with /cdn-cgi/l/email-protection, an address search
              engines report as a broken link. These comments tell it to leave them alone. */}
          <div hidden dangerouslySetInnerHTML={{ __html: '<!--email_off-->' }} />
          <Main />
          <div hidden dangerouslySetInnerHTML={{ __html: '<!--/email_off-->' }} />
          <NextScript />
        </body>
      </Html>
    )
  }
}
