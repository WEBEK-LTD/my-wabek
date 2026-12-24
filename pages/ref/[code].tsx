import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { ChatBubbleLeftRightIcon, GiftIcon } from '@heroicons/react/24/outline'
import { Button, Skeleton } from '@/components/ui'
import { PublicShell, usePublicT, type PublicBrand, type PublicLang } from '@/components/growth/PublicShell'
import { inkOn } from '@/lib/portal/core'

interface Data { brand: PublicBrand; code: string; referrer: string | null; friend_points: number; whatsapp_url: string | null }
const LANGS: PublicLang[] = ['en', 'ar', 'fr', 'tr']

// Referral landing (/ref/<code>): who invited you + a WhatsApp chat with the code prefilled.
export default function ReferralLandingPage() {
  const router = useRouter()
  const code = String(router.query.code || '')
  const [data, setData] = useState<Data | null>(null)
  const [missing, setMissing] = useState(false)
  const [lang, setLang] = useState<PublicLang>('en')
  const { t, num } = usePublicT(lang)

  useEffect(() => {
    if (!router.isReady) return
    const q = String(router.query.lang || '')
    const nav = (typeof navigator !== 'undefined' ? navigator.language : '').slice(0, 2)
    const l = (LANGS.includes(q as PublicLang) ? q : LANGS.includes(nav as PublicLang) ? nav : 'en') as PublicLang
    setLang(l)
    axios.get(`/api/growth/public/ref/${encodeURIComponent(code)}`, { params: { lang: l } }).then(r => setData(r.data)).catch(() => setMissing(true))
  }, [router.isReady, router.query.lang, code])

  if (!data) {
    return (
      <PublicShell brand={null} lang={lang} title="…">
        {missing ? (
          <div className="rounded-panel border border-line bg-surface p-10 text-center shadow-card"><h1 className="text-xl font-bold text-ink">{t('not_found')}</h1><p className="mt-1 text-sm text-muted">{t('not_found_desc')}</p></div>
        ) : <Skeleton className="h-80 w-full" />}
      </PublicShell>
    )
  }
  const color = /^#[0-9a-f]{6}$/i.test(data.brand.color) ? data.brand.color : '#0B8A92'
  const title = data.referrer ? t('ref_invited', { name: data.referrer, company: data.brand.company }) : t('ref_invited_plain', { company: data.brand.company })
  return (
    <PublicShell brand={data.brand} lang={lang} title={title}>
      <section className="relative mx-auto max-w-lg overflow-hidden rounded-panel border border-line bg-surface p-6 text-center shadow-card sm:p-10">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24 opacity-[0.12]" style={{ background: color }} />
        <span className="relative mx-auto flex h-16 w-16 items-center justify-center rounded-2xl shadow-glow" style={{ background: color, color: inkOn(color) }}><GiftIcon className="h-8 w-8" aria-hidden="true" /></span>
        <h1 className="relative mt-5 text-2xl font-bold leading-snug text-ink">{title}</h1>
        <p className="relative mt-2 text-sm leading-relaxed text-muted">{t('ref_sub')}</p>
        {data.friend_points > 0 && <p className="relative mt-4 inline-flex rounded-full px-3 py-1 text-sm font-semibold text-ink" style={{ background: `${color}1F` }}>{t('ref_bonus', { n: num(data.friend_points) })}</p>}
        <div className="relative mt-6 flex flex-col items-center gap-3">
          {data.whatsapp_url ? (
            <Button size="lg" icon={ChatBubbleLeftRightIcon} href={data.whatsapp_url} external className="w-full border-0 sm:w-auto" style={{ background: '#25D366', color: '#04282C' }}>{t('ref_btn')}</Button>
          ) : <p className="text-sm text-warning">{t('ref_no_number')}</p>}
          <p className="text-xs text-muted">{t('ref_code')}: <code dir="ltr" className="rounded bg-surface-2 px-1.5 py-0.5 font-mono font-semibold text-ink">{data.code}</code></p>
        </div>
      </section>
    </PublicShell>
  )
}
