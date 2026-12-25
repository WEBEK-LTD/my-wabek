import Head from 'next/head'
import { Button, Spinner } from '@/components/ui'
import { ErrorScreen } from '@/components/marketing/ErrorScreen'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/marketing'
import type { ShortLinkProps } from '@/lib/short-link'

/**
 * /l/<code> when there is nothing to open: the link was deleted, or it could not
 * be read. A working link never shows a page (the server answers with a redirect);
 * the "redirecting" screen is only a fallback.
 */
export function ShortLinkPage({ state }: ShortLinkProps) {
  const { t, lang, dir } = useT(messages)
  const title = state === 'inactive' ? t('mk_link_inactive') : state === 'error' ? t('mk_link_error') : t('mk_redirecting')
  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="robots" content="noindex" />
      </Head>
      {state ? (
        <ErrorScreen lang={lang} dir={dir} title={title} body={state === 'inactive' ? t('mk_link_inactive_ask') : t('mk_link_error_note')} />
      ) : (
        <ErrorScreen lang={lang} dir={dir} title={title} body={t('mk_redirect_note')}
          actions={<Button href="/" variant="on-deep-ghost">{t('mk_go_home')}</Button>}>
          <Spinner className="h-6 w-6 text-brand-green" />
        </ErrorScreen>
      )}
    </>
  )
}
