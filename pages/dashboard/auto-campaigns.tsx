import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, CakeIcon, CalendarDaysIcon, ClockIcon, Cog6ToothIcon, ExclamationTriangleIcon, HeartIcon, InformationCircleIcon, PaperAirplaneIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, cn } from '@/components/ui'
import { GrowthLoadState, LangTextEditor, NumberInput, SectionHeader, ViewOnlyNote, growthError, useGrowthSettings } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/auto-campaigns'
import common from '@/locales/dashboard/growth/common'
import commonA from '@/locales/dashboard/common-a'
import logs from '@/locales/dashboard/message-logs/page'
import { couponValueOk, parseDaysBefore, retryUntilHour, type AutoCampaignConfig, type AutoKind } from '@/lib/growth/auto-config'
import { failureReason, type FailureReason } from '@/lib/message-logs/reasons'

interface Camp { kind: AutoKind; id: string | null; enabled: boolean; config: AutoCampaignConfig; last_run_at: string | null; last_run_sent: number; run_state: FailureReason | 'sending' | null; sent_30d: number; failed_30d: number }
interface Data { campaigns: Camp[]; recent: Array<{ id: string; kind: AutoKind | null; phone: string; status: 'sending' | 'sent' | 'failed' | 'skipped'; error: string | null; created_at: string }> }

const META: Record<AutoKind, { icon: React.ElementType; tile: string; placeholders: string[] }> = {
  birthday: { icon: CakeIcon, tile: 'bg-violet-bg text-violet', placeholders: ['name', 'company', 'coupon_line'] },
  renewal: { icon: CalendarDaysIcon, tile: 'bg-chip text-brand-ink', placeholders: ['name', 'company', 'date', 'days'] },
  winback: { icon: HeartIcon, tile: 'bg-warning-bg text-warning', placeholders: ['name', 'company', 'coupon_line'] },
}
const hh = (hour: number) => String(hour).padStart(2, '0')

export default function AutoCampaignsPage() {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tl } = useT(logs)
  const canEdit = usePermissions().can('growth', 'edit')
  const qc = useQueryClient()
  const settingsQ = useGrowthSettings()
  const { data, isLoading, error, refetch } = useQuery<Data>('growth-auto', () => axios.get('/api/growth/auto-campaigns').then(r => r.data), {
    refetchInterval: d => (d?.campaigns.some(c => c.run_state === 'sending') ? 10_000 : false),
  })
  const [editing, setEditing] = useState<Camp | null>(null)
  const cloud = (settingsQ.data?.instances || []).some(i => i.connected && i.provider === 'cloud_api') && !settingsQ.data?.settings.messaging.template_name

  const toggle = useMutation((c: Camp) => axios.put(`/api/growth/auto-campaigns/${c.kind}`, { enabled: !c.enabled }), {
    onSuccess: (_r, c) => { qc.invalidateQueries('growth-auto'); toast.success(t(!c.enabled ? 'enabled_toast' : 'disabled_toast', { name: t(`k_${c.kind}`) })) },
    onError: (e: unknown) => void toast.error(growthError(e)),
  })
  const reasonText = (r: FailureReason) => (r === 'unknown' ? t('stopped_error') : tl(`r_${r}`))
  const run = useMutation((c: Camp) => axios.post(`/api/growth/auto-campaigns/${c.kind}`)
    .then(r => r.data as { targets: number; sent: number; failed: number; more: boolean; limit_reached: boolean; reason: FailureReason | null }), {
    onSuccess: (r, c) => {
      const sent = fmtNumber(r.sent)
      if (r.reason && !r.sent) toast.error(reasonText(r.reason))
      else if (r.failed) toast.error(`${t('run_failed', { sent, failed: fmtNumber(r.failed) })}${r.reason ? ` ${reasonText(r.reason)}` : ''}`, { duration: 8000 })
      else if (!r.targets && !r.more && !r.limit_reached) toast(t('run_nobody'))
      else toast.success(r.more ? t('run_more', { sent }) : r.limit_reached ? t('run_limit', { sent, max: fmtNumber(c.config.max_per_run) }) : t('run_done', { sent, targets: fmtNumber(r.targets) }))
    },
    onError: (e: { response?: { data?: { code?: string } } }) => void toast.error(e.response?.data?.code === 'busy' ? t('busy') : growthError(e)),
    onSettled: () => void qc.invalidateQueries('growth-auto'),
  })

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} />
        {error ? <GrowthLoadState error={error} feature="allow_auto_campaigns" onRetry={() => refetch()} /> : (
          <>
            <ViewOnlyNote show={!canEdit} />
            {cloud && (
              <div className="flex items-start gap-2.5 rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-body">
                <InformationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" /><p>{t('note_window')}</p>
              </div>
            )}
            <div className="grid gap-5 lg:grid-cols-3">
              {isLoading ? [0, 1, 2].map(i => <Skeleton key={i} className="h-72 w-full" />) : (data?.campaigns || []).map(c => {
                const M = META[c.kind]
                return (
                  <Card key={c.kind} padding="none" className={cn('flex flex-col transition', c.enabled && 'ring-1 ring-brand-teal/40')}>
                    <div className="flex items-start justify-between gap-3 p-5">
                      <span className={cn('flex h-12 w-12 items-center justify-center rounded-2xl', M.tile)}><M.icon className="h-6 w-6" aria-hidden="true" /></span>
                      <Switch checked={c.enabled} disabled={!canEdit || toggle.isLoading} onChange={() => toggle.mutate(c)} label={<span className="sr-only">{t(`k_${c.kind}`)}</span>} />
                    </div>
                    <div className="flex-1 px-5">
                      <div className="flex items-center gap-2">
                        <h2 className="text-lg font-semibold text-ink">{t(`k_${c.kind}`)}</h2>
                        <Badge tone={c.enabled ? 'success' : 'neutral'} dot>{c.enabled ? tc('on') : tc('off')}</Badge>
                      </div>
                      <p className="mt-1 text-sm leading-relaxed text-muted">{t(`k_${c.kind}_desc`)}</p>
                      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted"><ClockIcon className="h-4 w-4" aria-hidden="true" />{t('runs_at', { hour: hh(c.config.send_hour) })}</p>
                      {c.run_state === 'sending' ? <p className="mt-3 text-sm font-medium text-brand-ink" role="status">{t('sending_now', { n: fmtNumber(c.last_run_sent) })}</p> : c.run_state && (
                        <div className="mt-3 flex items-start gap-2 rounded-card border border-warning/30 bg-warning-bg px-3 py-2.5 text-xs text-warning">
                          <ExclamationTriangleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <p><span className="block font-semibold">{reasonText(c.run_state)}</span>{t('retry_note', { from: hh(c.config.send_hour), until: hh(retryUntilHour(c.config.send_hour)) })}</p>
                        </div>
                      )}
                    </div>
                    <dl className="mx-5 mt-4 grid grid-cols-2 gap-3 border-t border-line-soft py-4">
                      <div><dt className="text-xs text-muted">{t('sent_30d')}</dt><dd className="tabular mt-0.5 text-xl font-bold text-ink">{fmtNumber(c.sent_30d)}</dd>{c.failed_30d > 0 && <dd className="text-xs text-danger">{t('failed_30d', { n: fmtNumber(c.failed_30d) })}</dd>}</div>
                      <div><dt className="text-xs text-muted">{t('last_run')}</dt><dd className="mt-0.5 text-sm font-medium text-ink">{c.last_run_at ? t('last_run_sent', { when: fmtRelative(c.last_run_at), n: fmtNumber(c.last_run_sent) }) : tc('never')}</dd></div>
                    </dl>
                    {canEdit && (
                      <div className="flex gap-2 border-t border-line-soft p-4">
                        <Button size="sm" variant="secondary" icon={Cog6ToothIcon} onClick={() => setEditing(c)} className="flex-1">{t('edit')}</Button>
                        <Button size="sm" variant="ghost" icon={ArrowPathIcon} disabled={!c.id || !c.enabled || c.run_state === 'sending'} loading={run.isLoading && run.variables?.kind === c.kind} onClick={() => run.mutate(c)}>{t('run_now')}</Button>
                      </div>
                    )}
                  </Card>
                )
              })}
            </div>

            <Card padding="none">
              <SectionHeader title={t('recent')} icon={PaperAirplaneIcon} />
              {isLoading ? <div className="p-5"><Skeleton lines={3} /></div> : (data?.recent || []).length === 0 ? <p className="px-5 py-6 text-sm text-muted sm:px-6">{t('recent_empty')}</p> : (
                <ul className="divide-y divide-line-soft">
                  {(data?.recent || []).slice(0, 12).map(r => ({ ...r, why: r.status === 'failed' ? failureReason(r.error) : null })).map(r => (
                    <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-3 sm:px-6">
                      <span className="text-sm font-medium text-ink" dir="ltr">+{r.phone}</span>
                      {r.kind && <span className="text-xs text-muted">{t(`k_${r.kind}`)}</span>}
                      <span className="ms-auto flex items-center gap-3">
                        <Badge tone={r.status === 'sent' ? 'success' : r.why === 'not_confirmed' ? 'warning' : r.why ? 'danger' : 'neutral'} dot>{r.why === 'not_confirmed' ? t('st_not_confirmed') : t(`st_${r.status}`)}</Badge>
                        <span className="text-xs text-muted">{fmtRelative(r.created_at)}</span>
                      </span>
                      {r.why && r.why !== 'unknown' && <span className="w-full text-xs text-muted">{tl(`r_${r.why}`)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}
      </div>
      <EditModal camp={editing} defaults={settingsQ.data?.defaults} onClose={() => setEditing(null)} />
    </DashboardLayout>
  )
}

function EditModal({ camp, defaults, onClose }: { camp: Camp | null; defaults: Record<string, Partial<Record<string, string>>> | undefined; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tca } = useT(commonA)
  const qc = useQueryClient()
  const [f, setF] = useState<AutoCampaignConfig | null>(null)
  const [days, setDays] = useState('')
  useEffect(() => { if (camp) { setF(camp.config); setDays(camp.config.days_before.join(', ')) } }, [camp])
  const dayList = parseDaysBefore(days)
  const m = useMutation(() => axios.put(`/api/growth/auto-campaigns/${camp!.kind}`, { config: { ...f, days_before: dayList || f!.days_before } }), {
    onSuccess: () => { qc.invalidateQueries('growth-auto'); toast.success(t('saved')); onClose() },
    onError: (e: unknown) => void toast.error(growthError(e)),
  })
  if (!camp || !f) return null
  const k = camp.kind
  const set = (p: Partial<AutoCampaignConfig>) => setF({ ...f, ...p })
  const daysError = k === 'renewal' && !dayList ? t('days_invalid') : undefined
  const valueError = k !== 'renewal' && f.coupon.enabled && !couponValueOk(f.coupon) ? t(f.coupon.discount_type === 'fixed' ? 'value_invalid' : 'percent_invalid') : undefined
  return (
    <Modal open={!!camp} onClose={onClose} size="lg" icon={META[k].icon} title={t(`k_${k}`)} description={t(`k_${k}_desc`)}
      footer={<><Button variant="secondary" onClick={onClose}>{tca('cancel')}</Button><Button loading={m.isLoading} onClick={() => { const bad = daysError || valueError; if (bad) toast.error(bad); else m.mutate() }}>{tca('save')}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('f_hour')}>
          <Select value={f.send_hour} onChange={e => set({ send_hour: Number(e.target.value) })} options={Array.from({ length: 24 }, (_, h) => ({ value: h, label: `${String(h).padStart(2, '0')}:00` }))} />
        </Field>
        <Field label={t('f_max')}><NumberInput min={1} max={2000} value={f.max_per_run} onChange={max_per_run => set({ max_per_run })} /></Field>
        {k !== 'winback' && (
          <Field label={t('f_field')} hint={t(k === 'birthday' ? 'f_field_hint_birthday' : 'f_field_hint_renewal')} className="sm:col-span-2">
            <Input dir="ltr" value={f.field} onChange={e => set({ field: e.target.value.replace(/[^\w.-]/g, '') })} />
          </Field>
        )}
        {k === 'renewal' && <Field label={t('f_days_before')} hint={t('f_days_before_hint')} error={daysError}><Input dir="ltr" value={days} onChange={e => setDays(e.target.value)} /></Field>}
        {k === 'winback' && (
          <>
            <Field label={t('f_inactive')}><NumberInput min={7} max={730} value={f.inactive_days} onChange={inactive_days => set({ inactive_days })} /></Field>
            <Field label={t('f_basis')}><Select value={f.basis} onChange={e => set({ basis: e.target.value as 'order' | 'message' })} options={[{ value: 'order', label: t('basis_order') }, { value: 'message', label: t('basis_message') }]} /></Field>
          </>
        )}
        {k !== 'renewal' && (
          <div className="flex flex-col gap-3 rounded-card border border-line p-4 sm:col-span-2">
            <Switch checked={f.coupon.enabled} onChange={v => set({ coupon: { ...f.coupon, enabled: v } })} label={t('f_coupon')} description={t('f_coupon_hint')} />
            {f.coupon.enabled && (
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('f_value')}><Select value={f.coupon.discount_type} onChange={e => set({ coupon: { ...f.coupon, discount_type: e.target.value as 'percent' | 'fixed' } })} options={[{ value: 'percent', label: t('t_percent') }, { value: 'fixed', label: t('t_fixed') }]} /></Field>
                <Field label={<span className="sr-only">{t('f_value')}</span>} error={valueError}><Input type="number" dir="ltr" min={0} step="any" aria-label={t('f_value')} value={f.coupon.discount_value} onChange={e => set({ coupon: { ...f.coupon, discount_value: Number(e.target.value) || 0 } })} /></Field>
                <Field label={t('f_valid')}><NumberInput min={1} max={365} value={f.coupon.valid_days} onChange={valid_days => set({ coupon: { ...f.coupon, valid_days } })} /></Field>
              </div>
            )}
          </div>
        )}
        <div className="sm:col-span-2">
          <LangTextEditor label={t('f_message')} value={f.messages} onChange={v => set({ messages: v })} defaults={defaults?.[k]} placeholders={META[k].placeholders} rows={4} />
        </div>
      </div>
    </Modal>
  )
}
