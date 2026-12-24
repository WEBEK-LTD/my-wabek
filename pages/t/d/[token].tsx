// Customer delivery tracking (link in the "on the way" WhatsApp message):
// status steps, live arrival time, courier first name, map (OpenStreetMap).
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { CheckCircleIcon, ClockIcon, TruckIcon, XCircleIcon } from '@heroicons/react/24/outline'
import { Card, cn } from '@/components/ui'
import { PublicLoading, PublicNotice, PublicShell, RetryButton, httpStatus, usePublicFormat, useRecordLang } from '@/components/appointments/PublicShell'
import { TileMap, type MapPoint } from '@/components/delivery/TileMap'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/delivery'

type Status = 'unassigned' | 'assigned' | 'picked_up' | 'on_the_way' | 'delivered' | 'failed' | 'cancelled'
interface Data {
  language: string
  status: Status; order_ref: string | null; customer_name: string | null; courier_name: string | null; eta_at: string | null; timezone: string
  destination: { lat: number; lng: number } | null; courier_position: { lat: number; lng: number; at: string } | null
  business: { name: string; logo_url: string | null; brand_color: string | null }
}
const STEPS = ['assigned', 'picked_up', 'on_the_way', 'delivered'] as const
const POLL_MS = 30_000

export default function TrackDeliveryPage() {
  const router = useRouter()
  const token = typeof router.query.token === 'string' ? router.query.token : ''
  const { t } = useT(messages)
  const [data, setData] = useState<Data | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')
  const [at, setAt] = useState<number>(0)
  const f = usePublicFormat(data?.timezone)
  useRecordLang(data?.language)

  const load = useCallback((quiet = false) => {
    if (!token) return
    if (!quiet) setState('loading')
    axios.get(`/api/public/delivery/track/${encodeURIComponent(token)}`)
      .then(r => { setData(r.data); setAt(Date.now()); setState('ready') })
      .catch(e => { if (!quiet) setState(httpStatus(e) === 404 ? 'not_found' : 'error') })
  }, [token])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!token || (data && ['delivered', 'failed', 'cancelled'].includes(data.status))) return
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(true) }, POLL_MS)
    return () => clearInterval(id)
  }, [token, data, load])

  if (state === 'loading' || !router.isReady) return <PublicShell title={t('track_title')}><PublicLoading /></PublicShell>
  if (state === 'not_found') return <PublicShell title={t('track_title')}><PublicNotice kind="not_found" /></PublicShell>
  if (state === 'error' || !data) return <PublicShell title={t('track_title')}><PublicNotice kind="error" action={<RetryButton onClick={() => load()} />} /></PublicShell>

  const st = data.status === 'unassigned' ? 'assigned' : data.status
  const idx = STEPS.indexOf(st as (typeof STEPS)[number])
  const final = st === 'delivered' || st === 'failed' || st === 'cancelled'
  const points: MapPoint[] = []
  if (data.destination) points.push({ id: 'home', ...data.destination, tone: 'brand', label: '⌂' })
  if (data.courier_position) points.push({ id: 'courier', lat: data.courier_position.lat, lng: data.courier_position.lng, tone: 'courier', label: '' })

  return (
    <PublicShell business={data.business} title={t('track_title')}>
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <Card padding="none" className="overflow-hidden rounded-hero">
          <div className={cn('px-6 pb-7 pt-6 text-center', st === 'on_the_way' && 'bg-[var(--accent)] text-[var(--on-accent)]')}>
            {data.order_ref && <p className={cn('text-[13px] font-medium uppercase tracking-[0.14em]', st === 'on_the_way' ? 'opacity-85' : 'text-muted')}>{t('track_order', { ref: `\u2068${data.order_ref}\u2069` })}</p>}
            <div className="mt-3 flex justify-center">
              {st === 'delivered' ? <CheckCircleIcon className="h-12 w-12 text-success" aria-hidden="true" /> : st === 'failed' || st === 'cancelled' ? <XCircleIcon className="h-12 w-12 text-muted" aria-hidden="true" /> : <TruckIcon className={cn('h-12 w-12', st === 'on_the_way' ? '' : 'text-[var(--accent)]')} aria-hidden="true" />}
            </div>
            <h1 className="mt-2 text-2xl font-bold text-inherit" aria-live="polite">{t(`t_${data.status}`)}</h1>
            {st === 'delivered' && <p className="mt-1 text-sm text-muted">{t('t_delivered_desc')}</p>}
            {st === 'failed' && <p className="mt-1 text-sm text-muted">{t('t_failed_desc')}</p>}
            {data.eta_at && !final && (
              <div className="mt-4">
                <p className={cn('text-sm', st === 'on_the_way' ? 'opacity-85' : 'text-muted')}>{t('track_eta')}</p>
                <p className="tabular text-5xl font-bold leading-tight">{f.time(data.eta_at)}</p>
                {data.courier_position && <p className="mt-1 inline-flex items-center gap-1.5 text-xs opacity-85"><span className="h-2 w-2 animate-pulse rounded-full bg-current" />{t('track_eta_live')}</p>}
              </div>
            )}
            {data.courier_name && (st === 'picked_up' || st === 'on_the_way') && <p className={cn('mt-4 text-sm font-medium', st === 'on_the_way' ? '' : 'text-ink')}>{t('track_courier', { name: `\u2068${data.courier_name}\u2069` })}</p>}
          </div>
          {st !== 'failed' && st !== 'cancelled' && (
            <ol className="grid grid-cols-4 gap-1 border-t border-line-soft px-4 py-4">
              {STEPS.map((s, i) => (
                <li key={s} className="flex flex-col items-center gap-1.5 text-center">
                  <span className={cn('h-2 w-full rounded-full', i <= idx ? 'bg-[var(--accent)]' : 'bg-surface-3')} />
                  <span className={cn('text-[11px]', i <= idx ? 'font-semibold text-ink' : 'text-muted')}>{t(`step_${s}`)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
        {points.length > 0 && !final && <TileMap points={points} height={260} ariaLabel={t('map_aria')} />}
        {!final && (
          <p className="flex items-center justify-center gap-2 text-xs text-muted"><ClockIcon className="h-4 w-4" aria-hidden="true" />{t('track_note')} · {t('track_updated', { time: f.time(at) })}</p>
        )}
      </div>
    </PublicShell>
  )
}
