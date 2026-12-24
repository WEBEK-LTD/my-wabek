import { APP_STORE_URL, PLAY_STORE_URL } from '@/lib/app-stores'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { cn } from '@/components/ui/utils'

const TEXT: Record<string, { apple: [string, string]; google: [string, string]; label: string }> = {
  en: { apple: ['Download on the', 'App Store'], google: ['Get it on', 'Google Play'], label: 'Get the mobile app' },
  ar: { apple: ['حمّله من', 'App Store'], google: ['احصل عليه من', 'Google Play'], label: 'حمّل تطبيق الموبايل' },
  fr: { apple: ['Télécharger dans', "l'App Store"], google: ['Disponible sur', 'Google Play'], label: "Télécharger l'application mobile" },
  tr: { apple: ["App Store'dan", 'İndirin'], google: ["Google Play'den", 'Alın'], label: 'Mobil uygulamayı indirin' },
}

function AppleLogo() {
  return (
    <svg viewBox="0 0 384 512" aria-hidden="true" className="h-6 w-6 shrink-0 fill-current">
      <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
    </svg>
  )
}

function PlayLogo() {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" className="h-6 w-6 shrink-0">
      <path fill="#00D7FE" d="M48 32 280 256 48 480c-10-5-16-16-16-29V61c0-13 6-24 16-29z" />
      <path fill="#FFCE00" d="m360 176 72 41c25 14 25 50 0 64l-72 41-80-66z" />
      <path fill="#00F076" d="M48 32c8-4 18-4 28 2l284 142-80 80z" />
      <path fill="#FF3A44" d="M280 256 360 336 76 478c-10 6-20 6-28 2z" />
    </svg>
  )
}

/**
 * "Download on the App Store" / "Get it on Google Play" buttons. Hidden on
 * white-label domains (the apps are WABEK-branded).
 */
export function StoreBadges({ lang, tone = 'deep', align = 'center', className, appleOnly = false }: { lang: string; tone?: 'deep' | 'light'; align?: 'center' | 'start'; className?: string; appleOnly?: boolean }) {
  const { isWhiteLabel } = useWhiteLabel()
  if (isWhiteLabel) return null
  const tx = TEXT[lang] || TEXT.en
  const btn = cn(
    'inline-flex h-12 min-w-[164px] items-center gap-2.5 rounded-xl border px-3.5 text-start transition-colors',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-green focus-visible:ring-offset-2',
    tone === 'deep'
      ? 'border-white/25 bg-black text-white hover:border-white/50 focus-visible:ring-offset-[#04282C]'
      : 'border-black bg-black text-white hover:bg-[#1f1f1f] dark:border-white/25',
  )
  const item = (href: string, logo: JSX.Element, [small, big]: [string, string], store: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={btn} aria-label={`${small} ${big}`.trim()} data-store={store}>
      {logo}
      <span className="flex flex-col leading-none" dir="auto">
        <span className="text-[10.5px] font-medium opacity-85">{small}</span>
        <span className="mt-1 text-[17px] font-semibold tracking-[-0.2px]">{big}</span>
      </span>
    </a>
  )
  return (
    <div role="group" aria-label={tx.label} className={cn('flex flex-wrap gap-3', align === 'center' ? 'justify-center' : 'justify-start', className)}>
      {item(APP_STORE_URL, <AppleLogo />, tx.apple, 'apple')}
      {!appleOnly && item(PLAY_STORE_URL, <PlayLogo />, tx.google, 'google')}
    </div>
  )
}
