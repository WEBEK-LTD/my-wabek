// Public digital business card of a rep: /card/<slug> (field-team #119). Mobile first.
import { useState } from 'react'
import type { GetServerSideProps } from 'next'
import Head from 'next/head'
import {
  ArrowDownTrayIcon, ChatBubbleLeftRightIcon, EnvelopeIcon, ExclamationTriangleIcon, GlobeAltIcon, MapPinIcon, PhoneIcon, QrCodeIcon, ShareIcon,
} from '@heroicons/react/24/outline'
import { cn, initials } from '@/components/ui'
import { QrCode } from '@/components/appointments/QrCode'
import { useT } from '@/lib/i18n-local'
import { LANGUAGES, setStoredLang, whenLangLoaded } from '@/lib/i18n'
import messages from '@/locales/public/business-card'
import type { PublicCard } from '@/lib/field-team/cards'
import { inkOn } from '@/lib/portal/core'

interface Props { card: PublicCard | null }
const SOCIAL_LABEL: Record<string, string> = { linkedin: 'LinkedIn', instagram: 'Instagram', facebook: 'Facebook', x: 'X', tiktok: 'TikTok', youtube: 'YouTube' }

function track(slug: string, kind: 'whatsapp' | 'call' | 'email' | 'share') {
  try { fetch(`/api/public/cards/${encodeURIComponent(slug)}/event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }), keepalive: true }) } catch { /* never blocks */ }
}

export default function BusinessCardPage({ card }: Props) {
  const { t, lang, dir } = useT(messages)
  const [qr, setQr] = useState(false)
  const [copied, setCopied] = useState(false)
  const changeLang = (code: string) => whenLangLoaded(code, () => { setStoredLang(code); window.dispatchEvent(new CustomEvent('langchange', { detail: code })) })
  const color = card?.theme_color || '#12B5BE'
  const subtitle = card ? (card.job_title && card.company ? t('at', { title: card.job_title, company: card.company }) : card.job_title || card.company || '') : ''
  const share = async () => {
    if (!card) return
    track(card.slug, 'share')
    try {
      if (navigator.share) await navigator.share({ title: card.full_name, url: card.url })
      else { await navigator.clipboard.writeText(card.url); setCopied(true); setTimeout(() => setCopied(false), 2000) }
    } catch { /* cancelled */ }
  }
  const action = 'flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border border-line bg-surface px-4 text-[15px] font-semibold text-ink transition hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal'

  return (
    <div dir={dir} lang={lang} className="min-h-screen bg-surface-2 text-ink">
      <Head>
        <title>{card ? `${card.full_name}${subtitle ? ` · ${subtitle}` : ''}` : t('not_found_title')}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="theme-color" content={color} />
        {card && <meta property="og:title" content={card.full_name} />}
        {card && subtitle && <meta property="og:description" content={subtitle} />}
        {card?.photo_url && <meta property="og:image" content={card.photo_url} />}
        {card && <link rel="canonical" href={card.url} />}
        <meta name="robots" content="noindex" />
      </Head>
      <div className="h-40" style={{ background: `linear-gradient(135deg, ${color}, ${color}B3)` }} aria-hidden="true" />
      <main className="mx-auto -mt-28 w-full max-w-md px-4 pb-10">
        <div className="mb-3 flex justify-end">
          <label className="sr-only" htmlFor="card-lang">{t('language')}</label>
          <select id="card-lang" value={lang} onChange={e => changeLang(e.target.value)}
            className="rounded-full border border-white/40 bg-white/85 px-3 py-1 text-xs font-medium text-[#04282C] backdrop-blur">
            {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </div>
        <div className="overflow-hidden rounded-panel border border-line bg-surface shadow-dropdown">
          {!card ? (
            <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-bg text-warning"><ExclamationTriangleIcon className="h-7 w-7" aria-hidden="true" /></span>
              <h1 className="text-xl font-bold">{t('not_found_title')}</h1>
              <p className="text-sm text-muted">{t('not_found_body')}</p>
            </div>
          ) : (
            <>
              <div className="flex flex-col items-center px-6 pb-5 pt-8 text-center">
                {card.photo_url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={card.photo_url} alt="" className="h-24 w-24 rounded-full object-cover ring-4 ring-surface" />
                  : <span aria-hidden="true" className="flex h-24 w-24 items-center justify-center rounded-full text-3xl font-bold ring-4 ring-surface" style={{ background: color, color: inkOn(color) }}>{initials(card.full_name)}</span>}
                <h1 className="mt-4 text-2xl font-bold leading-tight" dir="auto">{card.full_name}</h1>
                {subtitle && <p className="mt-1 text-[15px] text-body" dir="auto">{subtitle}</p>}
                {card.branch && <p className="mt-0.5 text-sm text-muted" dir="auto">{card.branch}</p>}
                {card.bio && <p className="mt-4 text-sm leading-relaxed text-body" dir="auto">{card.bio}</p>}
              </div>
              <div className="flex flex-col gap-2.5 px-5 pb-5">
                {card.wa_url && (
                  <a href={card.wa_url} onClick={() => track(card.slug, 'whatsapp')} rel="noopener"
                    className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-[#25D366] px-4 text-base font-bold text-[#04282C] shadow-glow transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal">
                    <ChatBubbleLeftRightIcon className="h-6 w-6" aria-hidden="true" />{t('chat')}
                  </a>
                )}
                <a href={`/api/public/cards/${encodeURIComponent(card.slug)}/vcard`} className={cn(action, 'border-transparent')} style={{ background: color, color: inkOn(color) }}>
                  <ArrowDownTrayIcon className="h-5 w-5" aria-hidden="true" />{t('save')}
                </a>
                <div className="grid grid-cols-2 gap-2.5">
                  {card.phone && <a href={`tel:+${card.phone}`} onClick={() => track(card.slug, 'call')} className={action}><PhoneIcon className="h-5 w-5 text-muted" aria-hidden="true" />{t('call')}</a>}
                  {card.email && <a href={`mailto:${card.email}`} onClick={() => track(card.slug, 'email')} className={action}><EnvelopeIcon className="h-5 w-5 text-muted" aria-hidden="true" />{t('email')}</a>}
                  {card.website && <a href={card.website} target="_blank" rel="noopener noreferrer" className={action}><GlobeAltIcon className="h-5 w-5 text-muted" aria-hidden="true" />{t('website')}</a>}
                  <button type="button" onClick={share} className={action} aria-live="polite"><ShareIcon className="h-5 w-5 text-muted" aria-hidden="true" />{copied ? t('copied') : t('share')}</button>
                </div>
              </div>
              {(card.address || Object.keys(card.socials).length > 0) && (
                <div className="flex flex-col gap-4 border-t border-line-soft px-5 py-5">
                  {card.address && (
                    <p className="flex items-start gap-2 text-sm text-body"><MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span className="sr-only">{t('address')}: </span><span dir="auto">{card.address}</span></p>
                  )}
                  {Object.keys(card.socials).length > 0 && (
                    <nav aria-label={t('socials')} className="flex flex-wrap gap-2">
                      {Object.entries(card.socials).map(([k, url]) => (
                        <a key={k} href={url} target="_blank" rel="noopener noreferrer" className="rounded-full border border-line px-3 py-1.5 text-sm font-medium text-ink hover:bg-surface-2">{SOCIAL_LABEL[k] || k}</a>
                      ))}
                    </nav>
                  )}
                </div>
              )}
              <div className="border-t border-line-soft px-5 py-4">
                <button type="button" onClick={() => setQr(v => !v)} aria-expanded={qr} className="mx-auto flex items-center gap-2 text-sm font-medium text-link">
                  <QrCodeIcon className="h-4 w-4" aria-hidden="true" />{qr ? t('hide_qr') : t('show_qr')}
                </button>
                {qr && (
                  <div className="mt-4 flex flex-col items-center gap-2">
                    <QrCode value={card.url} size={208} label={t('qr_hint')} />
                    <p className="text-xs text-muted">{t('qr_hint')}</p>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ params, res, req }) => {
  const { supabaseAdmin } = await import('@/lib/supabase')
  const { loadPublicCard, recordCardEvent } = await import('@/lib/field-team/cards')
  const db = supabaseAdmin()
  const card = await loadPublicCard(db, String(params?.slug || '')).catch(() => null)
  res.setHeader('Cache-Control', 'private, no-store')
  if (!card) { res.statusCode = 404; return { props: { card: null } } }
  await recordCardEvent(db, card, 'view', req.headers, req.socket?.remoteAddress)
  const { id: _id, user_id: _u, ...pub } = card
  return { props: { card: pub } }
}
