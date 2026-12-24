import { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ArrowPathIcon, BoltIcon, ChatBubbleLeftRightIcon, ClockIcon, DocumentTextIcon, ExclamationTriangleIcon,
  ShoppingCartIcon, TruckIcon, UserGroupIcon, CheckCircleIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, EmptyState, ProgressBar, StatCard, Table, TBody, TD, TH, THead, TR } from '@/components/ui'
import { CopyField } from '@/components/campaigns/copy'
import { useT } from '@/lib/i18n-local'
import { sendErrorText } from '@/lib/send-error-text'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import type { ProviderDef } from '@/lib/integrations/registry'
import { NOTIFY_DEFS } from '@/lib/integrations/messages'
import { ShipmentsPanel } from './ShipmentsPanel'
import { errorKey, errMessage, type Gate, type PublicConnection } from './shared'

type Key = keyof typeof messages.en

export interface EventRow { id: string; direction: 'in' | 'out' | 'sync' | 'notify'; event: string; status: 'ok' | 'error' | 'skipped'; external_id: string | null; detail: string | null; created_at: string }

export interface DetailResponse {
  connection: PublicConnection
  counts: Record<string, number>
  events: EventRow[]
  instances: { id: string; name: string | null; phone_number: string | null; status: string }[]
  gate: Gate
  webhook_url: string
  import: { phase: string | null; cursor: string | null } | null
  import_done_at: string | null
}

export function OverviewTab({ data, def, canEdit, onChanged, onReconnect, carriers, onOpenTab }: {
  data: DetailResponse
  def: ProviderDef
  canEdit: boolean
  onChanged: () => void
  onReconnect: () => void
  carriers: PublicConnection[]
  onOpenTab: (tab: string) => void
}) {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const c = data.connection
  const counts = data.counts
  const stats = def.category === 'store'
    ? [
        { label: t('d_stat_orders'), value: fmtNumber(counts.order), icon: ShoppingCartIcon },
        { label: t('d_stat_customers'), value: fmtNumber(counts.customer), icon: UserGroupIcon },
        { label: t('d_stat_notified'), value: fmtNumber(counts.notified), icon: ChatBubbleLeftRightIcon },
        { label: t('d_stat_last_sync'), value: c.last_webhook_at || c.last_sync_at ? fmtRelative(c.last_webhook_at || c.last_sync_at) : t('d_never'), icon: ClockIcon },
      ]
    : def.category === 'shipping'
      ? [
          { label: t('d_stat_shipments'), value: fmtNumber(counts.shipment), icon: TruckIcon },
          { label: t('d_stat_notified'), value: fmtNumber(counts.notified), icon: ChatBubbleLeftRightIcon },
          { label: t('d_stat_connected'), value: fmtRelative(c.created_at), icon: CheckCircleIcon },
        ]
      : def.category === 'accounting'
        ? [
            { label: t('d_stat_invoices'), value: fmtNumber(counts.invoice), icon: DocumentTextIcon },
            { label: t('d_stat_customers'), value: fmtNumber(counts.customer), icon: UserGroupIcon },
            ...(def.id === 'foodics' ? [{ label: t('d_stat_orders'), value: fmtNumber(counts.order), icon: ShoppingCartIcon }] : []),
            { label: t('d_stat_last_sync'), value: c.last_sync_at ? fmtRelative(c.last_sync_at) : t('d_never'), icon: ClockIcon },
          ]
        : [
            { label: t('d_stat_contacts'), value: fmtNumber(counts.contact), icon: UserGroupIcon },
            { label: t('d_stat_deals'), value: fmtNumber(counts.deal), icon: BoltIcon },
            { label: t('d_stat_last_sync'), value: c.last_sync_at ? fmtRelative(c.last_sync_at) : t('d_never'), icon: ClockIcon },
          ]

  return (
    <div className="space-y-5">
      {c.status === 'error' && c.last_error && (
        <Card className="border-danger/30 bg-danger-bg">
          <div className="flex items-start gap-3">
            <ExclamationTriangleIcon className="h-6 w-6 shrink-0 text-danger" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold text-danger">{t('d_error_title')}</p>
              <p className="mt-1 break-words text-sm text-danger" dir="auto">{c.last_error}</p>
              <p className="mt-2 text-xs text-danger">{t('d_error_hint')}</p>
              {canEdit && <Button className="mt-3" size="sm" variant="secondary" icon={ArrowPathIcon} onClick={onReconnect}>{t('d_reconnect')}</Button>}
            </div>
          </div>
        </Card>
      )}
      {c.status === 'connected' && c.last_error && (
        <Card className="border-warning/30 bg-warning-bg">
          <div className="flex items-start gap-3">
            <ExclamationTriangleIcon className="h-6 w-6 shrink-0 text-warning" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold text-warning">{t('d_partial_title')}</p>
              <p className="mt-1 break-words text-sm text-warning" dir="auto">{c.last_error}</p>
              <p className="mt-2 text-xs text-warning">{t('d_partial_hint')}</p>
            </div>
          </div>
        </Card>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {stats.map(s => <StatCard key={s.label} label={s.label} value={s.value} icon={s.icon} />)}
      </div>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {(def.category === 'store' || def.category === 'crm' || (def.category === 'accounting' && (def.capabilities.includes('customer_sync')))) && (
          <ImportCard data={data} def={def} canEdit={canEdit} onChanged={onChanged} />
        )}
        {def.category === 'store' && <WebhookCard data={data} def={def} canEdit={canEdit} onChanged={onChanged} />}
        {def.category === 'crm' && !c.import_only && <CrmSyncCard data={data} def={def} canEdit={canEdit} onChanged={onChanged} />}
        {def.category === 'store' && <MessagesSummary data={data} onOpenTab={onOpenTab} />}
      </div>
      {def.category === 'shipping' && (
        <ShipmentsPanel carriers={carriers.filter(x => x.id === c.id)} connectionId={c.id} locked={!data.gate.features.allow_shipping_connectors} canEdit={canEdit} />
      )}
    </div>
  )
}

function ImportCard({ data, def, canEdit, onChanged }: { data: DetailResponse; def: ProviderDef; canEdit: boolean; onChanged: () => void }) {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<{ phase: string; n: number } | null>(null)
  const done = !!data.import_done_at
  const started = !!data.import?.phase && !done

  const run = async (restart: boolean) => {
    setRunning(true)
    let total = 0
    let refused: string[] = []
    let action = restart ? 'restart' : 'import'
    try {
      for (let i = 0; i < 400; i++) {
        const r = await axios.post(`/api/integrations/connections/${data.connection.id}/sync`, { action })
        total += r.data.imported || 0
        refused = r.data.refused || []
        setProgress({ phase: r.data.phase, n: total })
        action = 'import'
        if (r.data.done) break
      }
      toast.success(t('d_import_finished', { n: fmtNumber(total) }))
      if (refused.length) toast.error(t('d_import_refused', { list: refused.map(phaseLabel).join(', ') }), { duration: 8000 })
    } catch (e) {
      toast.error(errMessage(e, t as never))
    } finally {
      setRunning(false); setProgress(null); onChanged()
    }
  }
  const phaseLabel = (p?: string | null) => (p ? t(`phase_${p}` as Key) : '')
  return (
    <Card>
      <CardHeader icon={ArrowDownTrayIcon} title={t('d_import_title')}
        subtitle={def.category === 'store' ? t('d_import_desc') : t('d_import_desc_contacts', { name: def.name })} />
      <div className="mt-4 space-y-3">
        {running && progress ? (
          <>
            <ProgressBar value={100} tone="brand" size="xs" className="animate-pulse" aria-label={t('d_import_title')} />
            <p className="text-sm text-body" aria-live="polite">{t('d_import_running', { phase: phaseLabel(progress.phase), n: fmtNumber(progress.n) })}</p>
          </>
        ) : done ? (
          <p className="flex items-center gap-2 text-sm text-success"><CheckCircleIcon className="h-5 w-5" aria-hidden="true" />{t('d_import_done', { when: fmtRelative(data.import_done_at) })}</p>
        ) : started ? (
          <p className="text-sm text-muted">{t('d_import_paused', { phase: phaseLabel(data.import?.phase) })}</p>
        ) : null}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {!done && <Button size="sm" icon={ArrowDownTrayIcon} loading={running} onClick={() => run(false)}>{started ? t('d_import_resume') : t('d_import_run')}</Button>}
            {done && <Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={running} onClick={() => run(true)}>{t('d_import_restart')}</Button>}
          </div>
        )}
      </div>
    </Card>
  )
}

function WebhookCard({ data, def, canEdit, onChanged }: { data: DetailResponse; def: ProviderDef; canEdit: boolean; onChanged: () => void }) {
  const { t, fmtRelative } = useT(messages)
  const [busy, setBusy] = useState(false)
  const c = data.connection
  const register = async () => {
    setBusy(true)
    try { await axios.post(`/api/integrations/connections/${c.id}/sync`, { action: 'webhooks' }); toast.success(t('d_hooks_registered')); onChanged() }
    catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setBusy(false) }
  }
  const poll = async () => {
    setBusy(true)
    try { const r = await axios.post(`/api/integrations/connections/${c.id}/sync`, { action: 'poll' }); toast.success(t('d_polled', { n: r.data.imported })); onChanged() }
    catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setBusy(false) }
  }
  const text = def.webhooks === 'none' ? t('d_hooks_none', { name: def.name })
    : def.id === 'salla' ? t('d_hooks_salla')
      : t('d_hooks_auto', { name: def.name })
  return (
    <Card>
      <CardHeader icon={BoltIcon} title={def.webhooks === 'none' ? t('d_hooks_poll_title') : t('d_hooks_title')} subtitle={text} />
      <div className="mt-4 space-y-3">
        {def.webhooks !== 'none' && (
          <>
            <CopyField label={t('d_hooks_url')} value={def.id === 'salla' ? data.webhook_url.replace(/\/[^/]+$/, '/app') : data.webhook_url} />
            <p className="text-xs text-muted">{c.last_webhook_at ? t('d_hooks_last', { when: fmtRelative(c.last_webhook_at) }) : t('d_hooks_none_yet')}</p>
          </>
        )}
        {def.webhooks === 'none' && <p className="text-xs text-muted">{c.last_sync_at ? t('d_hooks_polled', { when: fmtRelative(c.last_sync_at) }) : t('d_hooks_none_yet')}</p>}
        {canEdit && def.webhooks === 'auto' && def.id !== 'salla' && <Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={busy} onClick={register}>{t('d_hooks_register')}</Button>}
        {canEdit && def.webhooks === 'none' && <Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={busy} onClick={poll}>{t('d_sync')}</Button>}
      </div>
    </Card>
  )
}

function CrmSyncCard({ data, def, canEdit, onChanged }: { data: DetailResponse; def: ProviderDef; canEdit: boolean; onChanged: () => void }) {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const [busy, setBusy] = useState(false)
  const sync = async () => {
    setBusy(true)
    try {
      const r = await axios.post(`/api/integrations/connections/${data.connection.id}/sync`, { action: 'crm' })
      toast.success(t('s_crm_synced', { pushed: fmtNumber(r.data.pushed), pulled: fmtNumber(r.data.pulled) }))
      onChanged()
    } catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader icon={ArrowPathIcon} title={t('s_two_way')} subtitle={t('s_two_way_desc', { name: def.name })} />
      <div className="mt-4 space-y-3">
        <p className="text-xs text-muted">{data.connection.last_sync_at ? t('d_hooks_polled', { when: fmtRelative(data.connection.last_sync_at) }) : t('d_never')}</p>
        {canEdit && <Button size="sm" variant="secondary" icon={ArrowPathIcon} loading={busy} onClick={sync}>{t('s_crm_sync_now')}</Button>}
      </div>
    </Card>
  )
}

function MessagesSummary({ data, onOpenTab }: { data: DetailResponse; onOpenTab: (tab: string) => void }) {
  const { t } = useT(messages)
  const s = data.connection.settings || {}
  const defs = NOTIFY_DEFS.filter(d => d.scope === 'store')
  const on = defs.filter(d => (typeof s.notify?.[d.key] === 'boolean' ? s.notify[d.key] : d.defaultOn))
  const noNumber = !data.instances.some(i => i.status === 'connected')
  return (
    <Card>
      <CardHeader icon={ChatBubbleLeftRightIcon} title={t('n_title')} subtitle={t('n_summary', { on: on.length, total: defs.length })}
        action={<Button size="sm" variant="ghost" onClick={() => onOpenTab('messages')}>{t('n_edit_all')}</Button>} />
      <ul className="mt-4 flex flex-wrap gap-1.5">
        {defs.map(d => <li key={d.key}><Badge size="sm" tone={on.includes(d) ? 'success' : 'neutral'} dot>{t(`n_key_${d.key}` as Key)}</Badge></li>)}
      </ul>
      {noNumber && <p className="mt-3 rounded-card bg-warning-bg p-3 text-sm text-warning">{t('n_no_number')}</p>}
    </Card>
  )
}

export function ActivityTab({ events, def }: { events: EventRow[]; def: ProviderDef }) {
  const { t, fmtDateTime, lang } = useT(messages)
  if (!events.length) return <EmptyState variant="card" icon={ClockIcon} title={t('a_empty')} description={t('a_empty_desc')} />
  const label = (e: EventRow) => {
    const notifyKey = `n_key_${e.event}` as Key
    if (e.direction === 'notify' && (messages.en as Record<string, string>)[notifyKey]) return t(notifyKey)
    const k = `ev_${e.event.replace(/\./g, '_')}` as Key
    return (messages.en as Record<string, string>)[k] ? t(k) : e.event
  }
  return (
    <Card padding="none">
      <Table minWidth={640} dense>
        <THead><TR><TH>{t('a_col_when')}</TH><TH>{t('a_col_event')}</TH><TH>{t('a_col_status')}</TH><TH>{t('a_col_detail')}</TH></TR></THead>
        <TBody>
          {events.map(e => (
            <TR key={e.id}>
              <TD className="whitespace-nowrap text-muted">{fmtDateTime(e.created_at)}</TD>
              <TD sub={e.direction === 'out' ? t('dir_out', { name: def.name }) : t(`dir_${e.direction}` as Key)}>{label(e)}</TD>
              <TD><Badge size="sm" tone={e.status === 'ok' ? 'success' : e.status === 'error' ? 'danger' : 'neutral'}>{t(`st_${e.status}` as Key)}</Badge></TD>
              <TD className="max-w-[320px]"><span className="line-clamp-2 break-words text-sm text-muted" dir="auto">{[e.external_id, detailText(e, t, lang)].filter(Boolean).join(' · ') || '—'}</span></TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  )
}

function detailText(e: EventRow, t: (k: Key) => string, lang: string): string {
  if (!e.detail) return ''
  const k = `dt_${e.detail}` as Key
  if ((messages.en as Record<string, string>)[k]) return t(k)
  if (e.direction === 'notify' && e.status === 'error') return sendErrorText(e.detail, lang)
  const known = errorKey(e.detail)
  return known ? t(known as Key) : e.detail
}
