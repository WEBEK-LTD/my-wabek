import Head from 'next/head'
import { ArrowPathIcon, HomeIcon, Squares2X2Icon } from '@heroicons/react/24/outline'
import { Button } from '@/components/ui'
import { ErrorScreen, useSignedIn } from '@/components/marketing/ErrorScreen'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/marketing'

export default function Custom500() {
  const { t, lang, dir } = useT(messages)
  const { brandName } = useWhiteLabel()
  const signedIn = useSignedIn()
  return (
    <>
      <Head>
        <link rel="icon" href="/brand/favicon-32.png" />
        <title>{t('title_500', { name: brandName || 'WABEK' })}</title>
      </Head>
      <ErrorScreen
        code="500"
        lang={lang}
        dir={dir}
        title={t('mk_500_title')}
        body={t('mk_500_body')}
        actions={
          <>
            <Button onClick={() => window.location.reload()} icon={ArrowPathIcon} size="lg" className="rounded-[14px]">{t('mk_try_again')}</Button>
            {signedIn
              ? <Button href="/dashboard" variant="on-deep-ghost" icon={Squares2X2Icon} size="lg" className="rounded-[14px]">{t('mk_go_dashboard')}</Button>
              : <Button href="/" variant="on-deep-ghost" icon={HomeIcon} size="lg" className="rounded-[14px]">{t('mk_go_home')}</Button>}
          </>
        }
      />
    </>
  )
}
