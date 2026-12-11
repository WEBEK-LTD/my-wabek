// Public page of one personalised video (/v/{token}), linked from WhatsApp.
// Counts an open, the first play and CTA clicks; AI-generated videos are labelled.
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { SparklesIcon, FilmIcon } from '@heroicons/react/24/outline'
import { Badge } from '@/components/ui'
import PublicShell, { AccentLink, PublicLoading, PublicNotice } from '@/components/appointments/PublicShell'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/landing'

interface VideoPage { url: string; ai_generated: boolean; first_name: string | null; business: string | null; language: string; cta: { label: string | null; url: string } | null }

const track = (token: string, kind: 'open' | 'play' | 'cta') => {
  try {
    const body = JSON.stringify({ kind })
    if (navigator.sendBeacon) { navigator.sendBeacon(`/api/v/${token}`, new Blob([body], { type: 'application/json' })); return }
    void fetch(`/api/v/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true })
  } catch { /* tracking never breaks the page */ }
}

export default function VideoLanding() {
  const { t } = useT(messages)
  const router = useRouter()
  const token = typeof router.query.token === 'string' ? router.query.token : ''
  const [data, setData] = useState<VideoPage | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'missing'>('loading')
  const played = useRef(false)

  useEffect(() => {
    if (!token) return
    axios.get(`/api/v/${token}`).then(r => { setData(r.data); setState('ok'); track(token, 'open') }).catch(() => setState('missing'))
  }, [token])

  return (
    <PublicShell business={{ name: data?.business || null }} title={t('title')}>
      {state === 'loading' ? <PublicLoading /> : state === 'missing' || !data ? (
        <PublicNotice kind="not_found" title={t('not_found')} desc={t('not_found_desc')} />
      ) : (
        <div className="mx-auto flex max-w-md flex-col items-center gap-5 text-center">
          <div className="flex flex-col items-center gap-2">
            <Badge tone={data.ai_generated ? 'violet' : 'brand'} icon={data.ai_generated ? SparklesIcon : FilmIcon}>{data.ai_generated ? t('ai_label') : t('personal_label')}</Badge>
            <h1 className="text-2xl font-bold text-ink" dir="auto">{data.first_name ? t('hi', { name: data.first_name }) : t('title')}</h1>
            <p className="text-sm text-muted">{data.business ? t('from', { business: data.business }) : t('for_you')}</p>
          </div>
          <div className="w-full overflow-hidden rounded-panel border border-line bg-black shadow-hero">
            <video src={data.url} controls playsInline preload="metadata" className="max-h-[70vh] w-full bg-black"
              onPlay={() => { if (!played.current) { played.current = true; track(token, 'play') } }} aria-label={t('title')} />
          </div>
          {data.ai_generated && <p className="text-xs text-muted">{t('ai_note')}</p>}
          {data.cta?.url && (
            <AccentLink href={data.cta.url} target="_blank" rel="noopener noreferrer" className="w-full" onClick={() => track(token, 'cta')}>
              <span dir="auto">{data.cta.label || data.cta.url.replace(/^https:\/\//, '')}</span>
            </AccentLink>
          )}
        </div>
      )}
    </PublicShell>
  )
}
