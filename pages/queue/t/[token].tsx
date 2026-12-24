import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import axios from 'axios'
import { BellAlertIcon, CheckCircleIcon, ChatBubbleLeftRightIcon, XCircleIcon } from '@heroicons/react/24/outline'
import { Card, cn } from '@/components/ui'
import { PublicLoading, PublicNotice, PublicShell, RetryButton, httpStatus, usePublicFormat } from '@/components/appointments/PublicShell'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/appointments'

interface Data {
  ticket: { label: string; status: 'waiting' | 'called' | 'done' | 'skipped' | 'cancelled'; name: string | null; created_at: string; ticket_date: string; sent: boolean }
  /** The day of this number is over. */
  expired: boolean
  ahead: number; est_wait_min: number; now_serving: string | null
  line: { name: string }
  business: { name: string; logo_url: string | null; brand_color: string }
}

const POLL_MS = 10_000

export default function QueueTicketPage() {
  const router = useRouter()
  const token = typeof router.query.token === 'string' ? router.query.token : ''
  const { t } = useT(messages)
  const f = usePublicFormat()
  const [data, setData] = useState<Data | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'not_found' | 'error'>('loading')

  const load = useCallback((quiet = false) => {
    if (!token) return
    if (!quiet) setState('loading')
    axios.get(`/api/public/queue/ticket/${encodeURIComponent(token)}`)
      .then(r => { setData(r.data); setState('ready') })
      .catch(e => { if (!quiet) setState(httpStatus(e) === 404 ? 'not_found' : 'error') })
  }, [token])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const done = data && (data.expired || ['done', 'skipped', 'cancelled'].includes(data.ticket.status))
    if (!token || done) return
    const id = setInterval(() => { if (document.visibilityState === 'visible') load(true) }, POLL_MS)
    return () => clearInterval(id)
  }, [token, data, load])

  if (state === 'loading' || !router.isReady) return <PublicShell title={t('q_your_number')}><PublicLoading /></PublicShell>
  if (state === 'not_found') return <PublicShell title={t('not_found_title')}><PublicNotice kind="not_found" /></PublicShell>
  if (state === 'error' || !data) return <PublicShell title={t('error_title')}><PublicNotice kind="error" action={<RetryButton onClick={() => load()} />} /></PublicShell>

  const st = data.ticket.status
  // Yesterday's number that was never served.
  const expired = data.expired && (st === 'waiting' || st === 'called')
  const called = st === 'called' && !expired
  const finished = expired || st === 'done' || st === 'skipped' || st === 'cancelled'

  return (
    <PublicShell business={data.business} title={`${t('q_your_number')} ${data.ticket.label}`}>
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <Card padding="none" className={cn('overflow-hidden rounded-hero text-center transition', called && 'ring-4 ring-[var(--accent)]')}>
          <div className={cn('px-6 pb-8 pt-7', called ? 'bg-[var(--accent)] text-[var(--on-accent)]' : '')}>
            <p className={cn('text-[13px] font-medium uppercase tracking-[0.14em]', called ? 'opacity-85' : 'text-muted')}>{data.line.name}</p>
            <p className={cn('mt-1 text-sm', called ? 'opacity-85' : 'text-muted')}>{t('q_your_number')}</p>
            <p className={cn('mt-2 font-mono text-[64px] font-bold leading-none tabular-nums sm:text-[80px]', finished && 'opacity-40')} dir="ltr">{data.ticket.label}</p>
            {data.ticket.name && <p className={cn('mt-3 text-[15px] font-medium', called ? '' : 'text-ink')}>{data.ticket.name}</p>}
          </div>
          <div className="border-t border-line-soft px-6 py-6" aria-live="polite">
            {st === 'waiting' && !expired && (
              <div className="flex flex-col items-center gap-1">
                <p className="text-2xl font-bold text-ink">{data.ahead === 0 ? t('q_next') : t('q_ahead', { n: f.number(data.ahead) })}</p>
                {data.ahead > 0 && <p className="text-sm text-muted">{t('q_wait', { n: f.number(data.est_wait_min) })}</p>}
              </div>
            )}
            {called && (
              <div className="flex flex-col items-center gap-2">
                <BellAlertIcon className="h-9 w-9 animate-bounce text-[var(--accent)]" aria-hidden="true" />
                <p className="text-2xl font-bold text-ink">{t('q_turn_title')}</p>
                <p className="text-sm text-muted">{t('q_turn_desc')}</p>
              </div>
            )}
            {finished && (
              <div className="flex flex-col items-center gap-2">
                {st === 'done' ? <CheckCircleIcon className="h-9 w-9 text-success" aria-hidden="true" /> : <XCircleIcon className="h-9 w-9 text-muted" aria-hidden="true" />}
                <p className="text-[15px] font-medium text-ink">{expired ? t('q_expired', { date: f.keyLong(data.ticket.ticket_date) }) : st === 'done' ? t('q_done') : st === 'skipped' ? t('q_skipped') : t('q_cancelled')}</p>
              </div>
            )}
          </div>
        </Card>
        {!finished && data.now_serving && (
          <Card padding="md" className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted">{t('q_now_serving')}</span>
            <span className="font-mono text-xl font-bold tabular-nums text-ink" dir="ltr">{data.now_serving}</span>
          </Card>
        )}
        {!finished && (
          <p className="flex items-start gap-2 text-sm leading-relaxed text-muted">
            <ChatBubbleLeftRightIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />{t(data.ticket.sent ? 'q_updates_note' : 'q_updates_plain')}
          </p>
        )}
      </div>
    </PublicShell>
  )
}
