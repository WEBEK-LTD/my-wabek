// Details drawer of one log entry (Dashboard → Logs): reason in plain words,
// the raw code / message, status times, links and the full record.
import { useQuery } from 'react-query'
import axios from 'axios'
import { ChatBubbleLeftRightIcon, MegaphoneIcon, UserIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Modal, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/message-logs/page'
import { CHANNEL_KEYS, statusView, toText, type LogRow } from './shared'

type Msgs = typeof messages.en
interface Detail {
  kind: string
  row?: LogRow
  record: Record<string, unknown>
  status_at?: Record<string, string>
  campaign?: { id: string; name: string } | null
  conversation_id?: string | null
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-xl bg-surface-2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-ink">{children}</dd>
    </div>
  )
}

export function LogDetailModal({ kind, id, onClose, instName, apiKeyName }: {
  kind: 'message' | 'rejected' | 'webhook'; id: string; onClose: () => void
  instName: (id: string | null) => string | null; apiKeyName: (id: string) => string
}) {
  const { t, fmtDateTime, fmtNumber } = useT(messages)
  const q = useQuery<Detail>(['message-log', kind, id], () => axios.get(`/api/message-logs/${id}`, { params: { kind } }).then(r => r.data))
  const d = q.data
  const r = d?.row
  const rec = d?.record || {}
  const title = t(kind === 'webhook' ? 'd_webhook' : kind === 'rejected' ? 'd_rejected' : 'd_message')
  const chLabel = (c: string) => ((CHANNEL_KEYS as readonly string[]).includes(c) ? t(`ch_${c}` as keyof Msgs) : t('ch_other'))
  const steps = (['sent', 'delivered', 'read', 'failed'] as const).filter(s => d?.status_at?.[s])

  return (
    <Modal open onClose={onClose} title={title} size="lg" footer={<Button variant="secondary" onClick={onClose}>{t('close')}</Button>}>
      {q.isLoading ? <Skeleton lines={8} /> : q.isError || !d ? <LoadError size="sm" onRetry={() => q.refetch()} /> : kind === 'webhook' ? (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Info label={t('d_event')}><code dir="ltr">{String(rec.event || '')}</code></Info>
            <Info label={t('col_status')}>
              <Badge tone={rec.status === 'delivered' ? 'success' : rec.status === 'failed' ? 'danger' : 'warning'} dot size="sm">
                {t(rec.status === 'delivered' ? 'wh_delivered' : rec.status === 'failed' ? 'wh_failed' : 'wh_pending')}
              </Badge>
            </Info>
            <Info label={t('d_attempts')}><span className="tabular-nums">{fmtNumber(Number(rec.attempts) || 0)}</span></Info>
            <Info label={t('d_http')}><span className="tabular-nums">{rec.last_status ? String(rec.last_status) : t('none')}</span></Info>
            <Info label={t('d_target')}><span dir="ltr" className="break-all">{String((rec.zapier_hooks as { target_url?: string } | null)?.target_url || t('none'))}</span></Info>
            <Info label={t('tl_created')}>{fmtDateTime(String(rec.created_at))}</Info>
            {rec.delivered_at ? <Info label={t('d_delivered_at')}>{fmtDateTime(String(rec.delivered_at))}</Info> : null}
            {rec.status === 'pending' && rec.next_attempt_at ? <Info label={t('d_next')}>{fmtDateTime(String(rec.next_attempt_at))}</Info> : null}
          </dl>
          {rec.last_error ? (
            <section className="rounded-xl border border-danger/30 bg-danger-bg px-3 py-2">
              <h3 className="text-xs font-semibold text-danger">{t('col_error')}</h3>
              <p dir="ltr" className="mt-1 break-words text-start text-sm text-ink">{String(rec.last_error)}</p>
            </section>
          ) : null}
          <Json label={t('d_payload')} value={rec.payload} />
        </div>
      ) : r ? (
        <div className="flex flex-col gap-4">
          {r.reason ? (
            <section className="rounded-xl border border-danger/30 bg-danger-bg px-3.5 py-3">
              <h3 className="text-xs font-semibold text-danger">{t('d_reason')}</h3>
              <p className="mt-1 text-[15px] font-medium text-ink">{t(`r_${r.reason}` as keyof Msgs)}</p>
              {r.error_code || r.error_message ? (
                <div className="mt-2 flex flex-col gap-0.5 text-xs text-body">
                  {r.error_code ? <span><b>{t('d_code')}:</b> <code dir="ltr">{r.error_code}</code></span> : null}
                  {r.error_message ? <span className="break-words"><b>{t('d_msg')}:</b> <span dir="ltr">{r.error_message}</span></span> : null}
                </div>
              ) : null}
            </section>
          ) : null}

          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Info label={t('d_to')}>{r.to ? <bdi dir="ltr" className="tabular-nums">{toText(r)}</bdi> : <bdi>{r.contact?.name || t('none')}</bdi>}{r.to && r.contact?.name ? <span className="text-muted"> · <bdi>{r.contact.name}</bdi></span> : null}</Info>
            <Info label={t('col_status')}>{(() => { const s = statusView(r); return <Badge tone={s.tone} dot size="sm">{t(s.key)}</Badge> })()}</Info>
            <Info label={t('d_source')}>{t(`src_${r.source}` as keyof Msgs)}</Info>
            <Info label={t('d_channel')}>{chLabel(r.channel)}{r.instance_id ? <span className="text-muted"> · {instName(r.instance_id)}</span> : null}</Info>
            {r.api_key_id ? <Info label={t('d_api_key')}>{apiKeyName(r.api_key_id)}</Info> : null}
            {r.endpoint ? <Info label={t('d_endpoint')}><code dir="ltr">{r.endpoint}</code></Info> : null}
            {r.http_status ? <Info label={t('d_http')}><span className="tabular-nums">{r.http_status}</span></Info> : null}
            {rec.wa_message_id && r.kind === 'message' ? <Info label={t('d_wa_id')}><code dir="ltr" className="break-all text-xs">{String(rec.wa_message_id)}</code></Info> : null}
          </dl>

          {r.content ? (
            <section>
              <h3 className="mb-1 text-xs font-semibold text-muted">{t('d_content')}</h3>
              <p dir="auto" className="whitespace-pre-wrap break-words rounded-xl bg-surface-2 px-3 py-2 text-start text-sm text-ink">{String(rec.content || rec.content_preview || r.content)}</p>
            </section>
          ) : null}

          {r.kind === 'message' ? (
            <section>
              <h3 className="mb-1 text-xs font-semibold text-muted">{t('d_timeline')}</h3>
              <ol className="flex flex-col gap-1.5 text-sm">
                <li className="flex justify-between gap-3"><span className="text-body">{t('tl_created')}</span><span className="tabular-nums text-ink">{fmtDateTime(r.created_at)}</span></li>
                {steps.map(s => (
                  <li key={s} className="flex justify-between gap-3"><span className="text-body">{t(`tl_${s}` as keyof Msgs)}</span><span className="tabular-nums text-ink">{fmtDateTime(d.status_at?.[s])}</span></li>
                ))}
              </ol>
              {!steps.length ? <p className="mt-1 text-xs text-muted">{t('tl_none')}</p> : null}
            </section>
          ) : null}

          {r.contact || d.campaign ? (
            <div className="flex flex-wrap gap-2">
              {r.contact ? <Button size="sm" variant="secondary" icon={UserIcon} href={`/dashboard/contacts/${r.contact.id}`}>{t('link_contact')}</Button> : null}
              {r.contact && d.conversation_id ? <Button size="sm" variant="secondary" icon={ChatBubbleLeftRightIcon} href={`/dashboard/chat?contact=${r.contact.id}`}>{t('link_chat')}</Button> : null}
              {d.campaign ? <Button size="sm" variant="secondary" icon={MegaphoneIcon} href={`/dashboard/campaigns/${d.campaign.id}`}>{t('link_campaign', { name: d.campaign.name })}</Button> : null}
            </div>
          ) : null}

          <Json label={t('d_record')} value={rec} />
        </div>
      ) : null}
    </Modal>
  )
}

function Json({ label, value }: { label: string; value: unknown }) {
  return (
    <details className="rounded-xl border border-line-soft">
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-ink">{label}</summary>
      <pre dir="ltr" className="max-h-80 overflow-auto border-t border-line-soft bg-surface-2 px-3 py-2 text-start text-xs leading-relaxed text-body">{JSON.stringify(value, null, 2)}</pre>
    </details>
  )
}
