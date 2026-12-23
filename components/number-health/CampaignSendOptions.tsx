// "Smart sending" panel on the campaign detail page: send rules, best send
// time, A/B test and the Meta cost estimate of this campaign.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BeakerIcon, ClockIcon, CurrencyDollarIcon, LockClosedIcon, SparklesIcon, TrophyIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, Field, Input, Select, Switch, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/campaign-options'
import common from '@/locales/dashboard/number-health/common'
import { FEATURE_TIER, errCode, useMoney, type NhAccess } from './shared'
import { useMarketName } from './market'
import { usePermissions } from '@/components/layout/usePermissions'
import { friendlyError } from '@/components/campaigns/shared'

interface VariantB { message?: string | null; template_name?: string | null; template_language?: string | null }
interface Options { respect_send_rules: boolean; use_best_time: boolean; ab_enabled: boolean; ab_test_percent: number; ab_wait_hours: number; ab_metric: 'reply' | 'click'; ab_variant_b: VariantB | null; ab_state: string | null }
interface Stats { sent: number; replies: number; clicks: number }
interface Resp {
  access: NhAccess; options: Options | null; not_migrated?: boolean
  click_block?: 'click_no_link' | 'click_fixed_template' | null
  ab: null | { A: Stats; B: Stats; metric: 'reply' | 'click'; rateA: number; rateB: number; confidence: number; state: string | null; winner: 'A' | 'B' | null; decide_at: string | null; test_size: number | null }
  waiting: Record<string, number>; next_deferred_at: string | null
  account_rules: { saved: boolean; enabled: boolean }
  campaign: { status: string; paused_reason: string | null; resume_at: string | null; scheduled_at: string | null }
}
interface Estimate { recipients: number; total: number; free_channel: boolean; lines: Array<{ market: string; count: number; amount: number }>; budget: { amount: number | null; capped: boolean; remaining: number | null } }

const DEFAULTS: Options = { respect_send_rules: true, use_best_time: false, ab_enabled: false, ab_test_percent: 20, ab_wait_hours: 4, ab_metric: 'reply', ab_variant_b: null, ab_state: null }

function Locked({ feature }: { feature: string }) {
  const { t } = useT(common)
  return <Badge tone="neutral" size="sm" icon={LockClosedIcon}>{t(`tier_${FEATURE_TIER[feature] || 'pro'}` as never)}</Badge>
}

export function CampaignSendOptions({ campaignId, usesTemplate }: { campaignId: string; usesTemplate: boolean }) {
  const canEdit = usePermissions().can('campaigns', 'edit')
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const market = useMarketName()
  const { data, refetch } = useQuery<Resp>(['campaign-send-options', campaignId], () => axios.get(`/api/campaigns/${campaignId}/send-options`).then(r => r.data), { refetchInterval: 30_000 })
  const [o, setO] = useState<Options>(DEFAULTS)
  const [est, setEst] = useState<Estimate | null>(null)
  // The answer is asked for again every 30 seconds: choices that are not saved yet stay.
  const [dirty, setDirty] = useState(false)
  const [tried, setTried] = useState(false)
  useEffect(() => { setDirty(false); setTried(false); setEst(null) }, [campaignId])
  useEffect(() => {
    if (!data || dirty) return
    setO({ ...DEFAULTS, respect_send_rules: data.options ? data.options.respect_send_rules : data.account_rules.enabled, ...(data.options || {}) })
  }, [data, dirty])
  const change = (p: Partial<Options>) => { setDirty(true); setO(s => ({ ...s, ...p })) }

  const pctOk = Number.isInteger(o.ab_test_percent) && o.ab_test_percent >= 2 && o.ab_test_percent <= 50
  // Names of templates are lower case; an emptied one is no template, not the name "".
  const variantB = o.ab_variant_b && { ...o.ab_variant_b, template_name: (o.ab_variant_b.template_name || '').trim().toLowerCase() || null, template_language: (o.ab_variant_b.template_language || '').trim() || null }
  const save = useMutation(() => axios.put(`/api/campaigns/${campaignId}/send-options`, {
    respect_send_rules: f.allow_send_rules ? o.respect_send_rules : undefined,
    use_best_time: f.allow_best_send_time ? o.use_best_time : undefined,
    ...(f.allow_ab_tests && !abStarted ? { ab_enabled: o.ab_enabled, ab_test_percent: pctOk ? o.ab_test_percent : undefined, ab_wait_hours: o.ab_wait_hours, ab_metric: o.ab_metric, ab_variant_b: variantB } : {}),
  }), {
    onSuccess: async () => { toast.success(t('saved')); setTried(false); await refetch(); setDirty(false) },
    onError: (e: unknown) => {
      const c = errCode(e)
      toast.error(c === 'variant_required' || c === 'ab_locked' || c === 'click_no_link' || c === 'click_fixed_template' ? t(c) : friendlyError(e, tc('save_failed')))
    },
  })
  const decide = useMutation(() => axios.post(`/api/campaigns/${campaignId}/send-options`, { action: 'decide_now' }), { onSettled: () => void refetch(), onError: (e: unknown) => void toast.error(errCode(e) === 'not_waiting' ? t('not_waiting') : friendlyError(e, tc('save_failed'))) })
  const estimate = useMutation(() => axios.post('/api/messaging-costs/estimate', { campaign_id: campaignId }).then(r => r.data as Estimate), { onSuccess: setEst, onError: () => { toast.error(tc('save_failed')) } })

  if (!data || data.not_migrated) return null
  const f = data.access.features
  const editable = canEdit && ['draft', 'scheduled', 'paused'].includes(data.campaign.status)
  const abStarted = !!data.options?.ab_state
  const ab = data.ab
  const reason = data.campaign.paused_reason
  const resume = data.campaign.resume_at || data.campaign.scheduled_at
  const waitingTotal = Object.values(data.waiting || {}).reduce((a, b) => a + b, 0)
  const pct = (v: number) => `${fmtNumber(Math.round(v * 1000) / 10)}%`
  const setB = (p: VariantB) => change({ ab_variant_b: { ...(o.ab_variant_b || {}), ...p } })
  const abEditable = o.ab_enabled && f.allow_ab_tests && !abStarted
  const variantMissing = abEditable && !(usesTemplate ? variantB?.template_name : variantB?.message?.trim())
  const nameBad = usesTemplate && !!variantB?.template_name && !/^[a-z0-9_]+$/.test(variantB.template_name)
  const trySave = () => {
    setTried(true)
    if (abEditable && !pctOk) return void toast.error(t('ab_pct_range'))
    if (variantMissing) return void toast.error(t('variant_required'))
    if (abEditable && nameBad) return void toast.error(t('ab_b_name_bad'))
    save.mutate()
  }

  return (
    <Card>
      <CardHeader title={t('title')} icon={SparklesIcon} />
      <p className="mt-2 text-sm text-muted">{t('subtitle')}</p>

      {reason && ['warmup_cap', 'budget_cap', 'ab_wait', 'deferred'].includes(reason) && ['scheduled', 'paused'].includes(data.campaign.status) && (
        <p className={cn('mt-4 rounded-xl px-3 py-2 text-sm', reason === 'budget_cap' ? 'bg-danger-bg text-danger' : 'bg-warning-bg text-warning')}>
          {t(`reason_${reason}` as never, { time: resume ? fmtDateTime(resume) : '—' })}
        </p>
      )}
      {!editable && canEdit && <p className="mt-3 text-xs text-muted">{t('locked_hint')}</p>}

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <div className="flex flex-col gap-5">
          {/* Send rules */}
          <div className="flex items-start justify-between gap-3">
            <Switch checked={o.respect_send_rules && f.allow_send_rules} disabled={!editable || !f.allow_send_rules || !data.account_rules.saved}
              onChange={v => change({ respect_send_rules: v })} label={t('rules')}
              description={data.account_rules.saved ? t('rules_desc') : <a href="/dashboard/send-rules" className="text-link hover:text-link-hover">{t('rules_link')}</a>} />
            {!f.allow_send_rules && <Locked feature="allow_send_rules" />}
          </div>
          {/* Best time */}
          <div className="flex items-start justify-between gap-3">
            <Switch checked={o.use_best_time && f.allow_best_send_time} disabled={!editable || !f.allow_best_send_time}
              onChange={v => change({ use_best_time: v })} label={t('best')} description={t('best_desc')} />
            {!f.allow_best_send_time && <Locked feature="allow_best_send_time" />}
          </div>

          {waitingTotal > 0 && (
            <div className="rounded-xl bg-surface-2 px-3 py-2.5 text-sm">
              <p className="flex items-center gap-1.5 font-medium text-ink"><ClockIcon className="h-4 w-4 text-brand-ink" aria-hidden="true" />{t('waiting')}</p>
              <ul className="mt-1 text-body">
                {Object.entries(data.waiting).map(([k, n]) => <li key={k}>{t(`waiting_${k}` as never, { n: fmtNumber(n) })}</li>)}
              </ul>
              {data.next_deferred_at && <p className="mt-1 text-xs text-muted">{t('waiting_next', { time: fmtDateTime(data.next_deferred_at) })}</p>}
            </div>
          )}

          {/* Cost estimate */}
          <div className="rounded-card border border-line p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="flex items-center gap-2 text-sm font-medium text-ink"><CurrencyDollarIcon className="h-4 w-4 text-brand-ink" aria-hidden="true" />{t('estimate')}</p>
              {f.allow_messaging_cost ? <Button size="xs" variant="secondary" loading={estimate.isLoading} onClick={() => estimate.mutate()}>{t('estimate_btn')}</Button> : <Locked feature="allow_messaging_cost" />}
            </div>
            {est && (est.free_channel ? <p className="mt-2 text-sm text-muted">{t('estimate_free')}</p> : (
              <div className="mt-2 text-sm">
                <p className="font-semibold text-ink tabular">{t('estimate_total', { n: fmtNumber(est.recipients), cost: money(est.total) })}</p>
                <ul className="mt-1 text-xs text-muted">
                  {est.lines.slice(0, 4).map(l => <li key={l.market}>{market(l.market)} · {fmtNumber(l.count)} · {money(l.amount)}</li>)}
                </ul>
                {est.budget.amount !== null && (est.budget.capped
                  ? <p className="mt-2 text-xs text-danger">{t('estimate_over')}</p>
                  : <p className="mt-2 text-xs text-muted">{t('estimate_budget', { v: money(Math.max(0, (est.budget.remaining ?? 0) - est.total)) })}</p>)}
              </div>
            ))}
          </div>
        </div>

        {/* A/B */}
        <div className="flex flex-col gap-4 rounded-card bg-surface-2 p-4">
          <div className="flex items-start justify-between gap-3">
            <Switch checked={o.ab_enabled && f.allow_ab_tests} disabled={!editable || !f.allow_ab_tests || abStarted}
              onChange={v => change({ ab_enabled: v })} label={t('ab')} description={t('ab_desc')} />
            {!f.allow_ab_tests ? <Locked feature="allow_ab_tests" /> : <BeakerIcon className="h-5 w-5 shrink-0 text-violet" aria-hidden="true" />}
          </div>
          {o.ab_enabled && f.allow_ab_tests && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t('ab_pct')} error={pctOk ? undefined : t('ab_pct_range')}><Input size="sm" type="number" min={2} max={50} endAdornment="%" disabled={!editable || abStarted} value={o.ab_test_percent} onChange={e => change({ ab_test_percent: e.target.value.trim() ? Number(e.target.value) : NaN })} /></Field>
                <Field label={t('ab_wait')}><Select size="sm" disabled={!editable || abStarted} value={String(o.ab_wait_hours)} onChange={e => change({ ab_wait_hours: Number(e.target.value) })} options={[1, 2, 4, 8, 12, 24, 48].map(n => ({ value: String(n), label: t('ab_wait_value', { n }) }))} /></Field>
                <Field label={t('ab_metric')}><Select size="sm" disabled={!editable || abStarted} value={o.ab_metric} onChange={e => change({ ab_metric: e.target.value as 'reply' | 'click' })} options={[{ value: 'reply', label: t('ab_metric_reply') }, { value: 'click', label: t('ab_metric_click'), disabled: !!data.click_block }]} /></Field>
              </div>
              {data.click_block && !abStarted && <p className="text-xs text-muted">{t(data.click_block)}</p>}
              <p className="text-xs text-muted">{t('ab_variant_a')}</p>
              {usesTemplate ? (
                <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                  <Field label={t('ab_b_template')} hint={t('ab_b_template_hint')} error={nameBad ? t('ab_b_name_bad') : tried && variantMissing ? t('variant_required') : undefined}><Input size="sm" dir="ltr" disabled={!editable || abStarted} value={o.ab_variant_b?.template_name || ''} onChange={e => setB({ template_name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} /></Field>
                  <Field label={t('ab_b_language')}><Input size="sm" dir="ltr" disabled={!editable || abStarted} value={o.ab_variant_b?.template_language || ''} placeholder="ar" onChange={e => setB({ template_language: e.target.value })} /></Field>
                </div>
              ) : (
                <Field label={t('ab_b_message')} error={tried && variantMissing ? t('variant_required') : undefined}><Textarea rows={3} dir="auto" disabled={!editable || abStarted} value={o.ab_variant_b?.message || ''} onChange={e => setB({ message: e.target.value })} /></Field>
              )}
            </>
          )}
          {ab && (
            <div className="rounded-xl border border-line bg-surface p-3">
              <p className="flex items-center gap-1.5 text-sm font-medium text-ink">
                {ab.state === 'decided' && <TrophyIcon className="h-4 w-4 text-warning" aria-hidden="true" />}
                {ab.state === 'testing' ? t('ab_state_testing', { n: fmtNumber(ab.A.sent + ab.B.sent), size: fmtNumber(ab.test_size || 0) })
                  : ab.state === 'waiting' ? t('ab_state_waiting', { time: ab.decide_at ? fmtDateTime(ab.decide_at) : '—' })
                  : ab.state === 'decided' ? t('ab_state_decided', { v: ab.winner || 'A' }) : null}
              </p>
              <table className="mt-2 w-full text-sm">
                <thead><tr className="text-xs text-muted"><th className="text-start font-normal" /><th className="text-end font-normal">{t('ab_sent')}</th><th className="text-end font-normal">{ab.metric === 'click' ? t('ab_clicks') : t('ab_replies')}</th><th className="text-end font-normal">{t('ab_rate')}</th></tr></thead>
                <tbody>
                  {(['A', 'B'] as const).map(v => (
                    <tr key={v} className={cn(ab.winner === v && 'font-semibold text-success')}>
                      <td className="py-1">{v}</td>
                      <td className="text-end tabular">{fmtNumber(ab[v].sent)}</td>
                      <td className="text-end tabular">{fmtNumber(ab.metric === 'click' ? ab[v].clicks : ab[v].replies)}</td>
                      <td className="text-end tabular">{pct(v === 'A' ? ab.rateA : ab.rateB)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {ab.metric !== o.ab_metric && <p className="mt-2 text-xs text-muted">{t('ab_no_clicks')}</p>}
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-xs text-muted">{t('ab_confidence', { pct: fmtNumber(Math.round(ab.confidence * 100)) })}</span>
                {ab.state === 'waiting' && canEdit && <Button size="xs" variant="secondary" loading={decide.isLoading} onClick={() => decide.mutate()}>{t('ab_decide_now')}</Button>}
              </div>
            </div>
          )}
        </div>
      </div>
      {editable && (
        <div className="mt-5 flex justify-end border-t border-line-soft pt-4">
          <Button loading={save.isLoading} onClick={trySave} className="w-full sm:w-auto">{t('ab_save')}</Button>
        </div>
      )}
    </Card>
  )
}
