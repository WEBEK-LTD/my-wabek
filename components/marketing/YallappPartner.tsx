import React from 'react'
import { ArrowUpRightIcon, CheckBadgeIcon, CheckIcon } from '@heroicons/react/24/outline'
import { Logo } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/partner-yallapp'

/** Yallapp (yallapp.com.tr): WABEK is its official, certified and exclusive WhatsApp partner. */
export const YALLAPP_URL = 'https://yallapp.com.tr'

/* Yallapp brand colours (docs/BRAND.md in Yallapp's repository):
   Midnight #0E0D24, Ivory #F4EFE6, Ember #FF5A1F, Ember text #C2410C. */
const EMBER = '#FF5A1F'

/**
 * The Yallapp partner band. Shown only on WABEK's own site, never under a
 * reseller's white-label brand.
 */
export function YallappPartner({ className }: { className?: string }) {
  const { isWhiteLabel } = useWhiteLabel()
  const { t, dir } = useT(messages)
  if (isWhiteLabel) return null
  const name = 'WABEK'

  return (
    <section id="yallapp" dir={dir} className={cn('mx-auto w-full max-w-[1280px] px-4 py-16 sm:px-8 sm:py-20', className)} aria-labelledby="yallapp-title">
      <div className="relative overflow-hidden rounded-[34px] bg-[#F4EFE6] text-[#0E0D24] ring-1 ring-black/5 dark:bg-[#0E0D24] dark:text-[#F4EFE6] dark:ring-white/10">
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 end-[-80px] h-80 w-80 rounded-full blur-3xl" style={{ background: `${EMBER}1F` }} />
        <div className="relative grid gap-10 px-6 py-12 sm:px-12 sm:py-14 lg:grid-cols-[1.25fr_1fr] lg:items-center lg:gap-14">
          <div className="flex min-w-0 flex-col gap-4">
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#0E0D24] px-3 py-1 text-[13px] font-semibold text-[#F4EFE6] dark:bg-[#F4EFE6] dark:text-[#0E0D24]">
              <CheckBadgeIcon className="h-4 w-4" style={{ color: EMBER }} aria-hidden="true" />
              {t('yp_badge')}
            </span>
            <h2 id="yallapp-title" className="text-[26px] font-bold leading-[1.3] text-[#0E0D24] dark:text-[#F4EFE6] sm:text-[36px]">{t('yp_title')}</h2>
            <p className="text-base font-light leading-[1.9] text-[#0E0D24]/80 dark:text-[#F4EFE6]/80 sm:text-lg">{t('yp_text', { name })}</p>
            <ul className="flex flex-col gap-2.5 pt-1">
              {(['yp_point1', 'yp_point2', 'yp_point3'] as const).map(k => (
                <li key={k} className="flex items-start gap-2.5 text-[15px] text-[#0E0D24] dark:text-[#F4EFE6]">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0E0D24] text-[#F4EFE6] dark:bg-[#FF5A1F] dark:text-white">
                    <CheckIcon className="h-3 w-3" strokeWidth={3} aria-hidden="true" />
                  </span>
                  <span>{t(k, { name })}</span>
                </li>
              ))}
            </ul>
            <div className="pt-2">
              <a
                href={YALLAPP_URL}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-2 rounded-full bg-[#0E0D24] px-6 py-3 text-[15px] font-semibold text-white transition hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0E0D24] dark:bg-[#F4EFE6] dark:text-[#0E0D24] dark:focus-visible:outline-[#F4EFE6]"
              >
                {t('yp_cta')}
                <ArrowUpRightIcon className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
              </a>
            </div>
          </div>

          {/* WABEK × Yallapp */}
          <div className="flex min-w-0 flex-col items-center gap-6 rounded-[28px] bg-white px-6 py-10 shadow-card ring-1 ring-black/5 dark:bg-white/[0.04] dark:shadow-none dark:ring-white/10">
            <div className="flex items-center gap-4 sm:gap-6" dir="ltr">
              <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#04282C] ring-1 ring-black/5 sm:h-20 sm:w-20">
                <Logo size={44} wordmark={false} decorative />
              </span>
              <span className="text-2xl font-light text-[#0E0D24]/40 dark:text-[#F4EFE6]/40" aria-hidden="true">×</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/partners/yallapp-icon.svg" alt="" width={80} height={80} className="h-16 w-16 rounded-2xl sm:h-20 sm:w-20" loading="lazy" decoding="async" />
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/partners/yallapp-logo.svg" alt={t('yp_logo_alt')} width={220} height={71} className="h-auto w-44 dark:hidden sm:w-52" loading="lazy" decoding="async" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/partners/yallapp-logo-reversed.svg" alt={t('yp_logo_alt')} width={220} height={71} className="hidden h-auto w-44 dark:block sm:w-52" loading="lazy" decoding="async" />
            <a href={YALLAPP_URL} target="_blank" rel="noopener" className="text-sm font-semibold text-[#C2410C] underline-offset-4 hover:underline dark:text-[#FF8A5B]" dir="ltr">
              yallapp.com.tr
            </a>
          </div>
        </div>
      </div>
    </section>
  )
}
