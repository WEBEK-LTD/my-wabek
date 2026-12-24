import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import jsQR from 'jsqr'
import {
  CameraIcon, CheckCircleIcon, ExclamationTriangleIcon, NoSymbolIcon, StopIcon, VideoCameraSlashIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, Field, Input, PageHeader, ProgressBar, Spinner, cn } from '@/components/ui'
import { makeFormatters } from '@/components/appointments/time'
import { SchedulingGate, useApiErrorText } from '@/components/appointments/SchedulingGate'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/appointments/events'
import common from '@/locales/dashboard/appointments/common'

type ResultCode = 'checked_in' | 'already' | 'unpaid' | 'cancelled' | 'other_event' | 'not_found'
interface CheckResult {
  result: ResultCode
  registration?: { name: string; ticket_code: string; checked_in_at: string | null }
  attendance?: { registered: number; checked_in: number }
}
type CamState = 'idle' | 'starting' | 'on' | 'denied' | 'none'

const TONE: Record<ResultCode, 'success' | 'warning' | 'danger'> = {
  checked_in: 'success', already: 'warning', unpaid: 'danger', cancelled: 'danger', other_event: 'danger', not_found: 'danger',
}

function Scanner({ id }: { id: string }) {
  const { t, fmtNumber, locale } = useT(messages)
  const errText = useApiErrorText()
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastRef = useRef<{ code: string; at: number }>({ code: '', at: 0 })
  const busyRef = useRef(false)
  const [cam, setCam] = useState<CamState>('idle')
  const [result, setResult] = useState<CheckResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState('')
  const [count, setCount] = useState<{ registered: number; checked_in: number } | null>(null)

  const ev = useQuery<{ event: { title: string }; timezone: string; attendance: { registered: number; checked_in: number } }>(['crm-event', id], () => axios.get(`/api/events/${id}`).then(r => r.data), { retry: false })
  const tz = ev.data?.timezone || 'UTC'
  const fmtTime = useMemo(() => makeFormatters(locale, tz), [locale, tz]).time
  const counter = count || ev.data?.attendance || null

  const submit = useCallback(async (code: string) => {
    const c = code.trim()
    if (!c || busyRef.current) return
    const now = Date.now()
    if (lastRef.current.code === c && now - lastRef.current.at < 3000) return // same ticket still in front of the camera
    lastRef.current = { code: c, at: now }
    busyRef.current = true; setBusy(true)
    try {
      const { data } = await axios.post<CheckResult>(`/api/events/${id}/check-in`, { code: c })
      setResult(data)
      if (data.attendance) setCount(data.attendance)
      if (data.result === 'checked_in') navigator.vibrate?.(120)
      else navigator.vibrate?.([60, 60, 60])
    } catch (e) {
      setResult(null)
      const { default: toast } = await import('react-hot-toast')
      toast.error(errText(e, t('check_failed')))
    } finally {
      busyRef.current = false; setBusy(false)
    }
  }, [id, errText, t])

  const stop = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null }
    streamRef.current?.getTracks().forEach(tr => tr.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setCam(c => (c === 'on' || c === 'starting' ? 'idle' : c))
  }, [])

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) { setCam('none'); return }
    setCam('starting')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      streamRef.current = stream
      const v = videoRef.current
      if (!v) { stream.getTracks().forEach(tr => tr.stop()); return }
      v.srcObject = stream
      v.setAttribute('playsinline', 'true')
      await v.play().catch(() => {})
      setCam('on')
      if (!canvasRef.current) canvasRef.current = document.createElement('canvas')
      timerRef.current = setInterval(() => {
        const video = videoRef.current, canvas = canvasRef.current
        if (!video || !canvas || video.readyState < 2 || busyRef.current) return
        const w = video.videoWidth, h = video.videoHeight
        if (!w || !h) return
        const scale = Math.min(1, 720 / Math.max(w, h))
        canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale)
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })
        if (hit?.data) void submit(hit.data)
      }, 250)
    } catch (e) {
      const name = (e as { name?: string })?.name
      setCam(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'none')
    }
  }, [submit])

  useEffect(() => () => stop(), [stop])

  const res = result
  const name = res?.registration?.name || ''
  const title = res ? t(`res_${res.result}` as 'res_checked_in', { name }) : ''
  const sub = res ? t(`res_${res.result}_sub` as 'res_checked_in_sub', { name, code: res.registration?.ticket_code || '', time: res.registration?.checked_in_at ? fmtTime(res.registration.checked_in_at) : '' }) : ''
  const ResIcon = res ? (res.result === 'checked_in' ? CheckCircleIcon : res.result === 'already' ? ExclamationTriangleIcon : XCircleIcon) : null

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <PageHeader
        back={{ href: `/dashboard/events/${id}`, label: t('back_event') }}
        title={t('scan_title')}
        description={ev.data?.event.title || t('scan_desc')}
      >
        {counter && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted">{t('scan_desc')}</span>
              <Badge tone="brand" className="tabular">{t('counter', { n: fmtNumber(counter.checked_in), total: fmtNumber(counter.registered) })}</Badge>
            </div>
            <ProgressBar value={counter.checked_in} max={Math.max(1, counter.registered)} size="sm" tone="gradient" />
          </div>
        )}
      </PageHeader>

      {res && ResIcon && (
        <div role="status" aria-live="assertive"
          className={cn('flex items-center gap-4 rounded-panel px-5 py-5 shadow-card',
            TONE[res.result] === 'success' && 'bg-success text-surface',
            TONE[res.result] === 'warning' && 'bg-warning text-surface',
            TONE[res.result] === 'danger' && 'bg-danger-solid text-white')}>
          <ResIcon className="h-12 w-12 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xl font-bold leading-tight">{title}</p>
            {sub && <p className="mt-1 text-sm opacity-90">{sub}</p>}
          </div>
        </div>
      )}

      <Card padding="none" className="overflow-hidden">
        <div className="relative aspect-square w-full bg-deep sm:aspect-[4/3]">
          <video ref={videoRef} muted playsInline className={cn('absolute inset-0 h-full w-full object-cover', cam !== 'on' && 'invisible')} />
          {cam === 'on' && (
            <>
              <div aria-hidden="true" className="pointer-events-none absolute inset-[14%] rounded-3xl border-4 border-white/80 shadow-[0_0_0_9999px_rgba(4,40,44,0.35)]" />
              <span className="absolute bottom-3 start-1/2 inline-flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white rtl:translate-x-1/2">
                {busy ? <Spinner className="h-3.5 w-3.5" /> : <span className="h-2 w-2 animate-pulse rounded-full bg-brand-green" />}{t('scanning')}
              </span>
            </>
          )}
          {cam !== 'on' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
              {cam === 'denied' || cam === 'none' ? (
                <>
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-bg text-danger">
                    {cam === 'denied' ? <NoSymbolIcon className="h-7 w-7" aria-hidden="true" /> : <VideoCameraSlashIcon className="h-7 w-7" aria-hidden="true" />}
                  </span>
                  <p className="text-base font-semibold text-deep-ink">{cam === 'denied' ? t('camera_denied_title') : t('no_camera_title')}</p>
                  <p className="max-w-sm text-sm text-deep-muted">{cam === 'denied' ? t('camera_denied_desc') : t('no_camera_desc')}</p>
                  {cam === 'denied' && <Button variant="on-deep-ghost" size="sm" icon={CameraIcon} onClick={start}>{t('start_camera')}</Button>}
                </>
              ) : (
                <>
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><CameraIcon className="h-7 w-7" aria-hidden="true" /></span>
                  <p className="text-sm text-deep-muted">{t('camera_idle')}</p>
                  <Button variant="on-deep" size="lg" icon={CameraIcon} loading={cam === 'starting'} onClick={start}>{t('start_camera')}</Button>
                </>
              )}
            </div>
          )}
        </div>
        {cam === 'on' && (
          <div className="flex justify-center border-t border-line-soft p-3">
            <Button variant="secondary" size="sm" icon={StopIcon} onClick={stop}>{t('stop_camera')}</Button>
          </div>
        )}
      </Card>

      <Card>
        <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={e => { e.preventDefault(); lastRef.current = { code: '', at: 0 }; void submit(manual.toUpperCase()); setManual('') }}>
          <Field label={t('manual_label')} className="flex-1">
            <Input value={manual} dir="ltr" autoComplete="off" autoCapitalize="characters" className="font-mono uppercase tracking-wider" placeholder={t('manual_ph')}
              onChange={e => setManual(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20))} />
          </Field>
          <Button type="submit" loading={busy} disabled={manual.length < 8} className="sm:w-auto" fullWidth>{t('check')}</Button>
        </form>
      </Card>
    </div>
  )
}

export default function CheckInPage() {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const router = useRouter()
  const canEdit = usePermissions().can('appointments', 'edit')
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  return (
    <DashboardLayout title={t('scan_title')}>
      <SchedulingGate feature="events">
        {() => (id && canEdit ? <Scanner id={id} /> : (
          <Card className="mx-auto max-w-md text-center"><p className="py-6 text-sm text-muted">{tc('view_only')}</p></Card>
        ))}
      </SchedulingGate>
    </DashboardLayout>
  )
}
