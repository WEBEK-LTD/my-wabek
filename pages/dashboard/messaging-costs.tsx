import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BanknotesIcon, ChevronDownIcon, CurrencyDollarIcon, GiftIcon, ReceiptPercentIcon, WalletIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  AreaChart, Button, Card, CardHeader, Donut, EmptyState, Field, Input, Modal, NumberInput, PageHeader, ProgressBar, Select, Skeleton, StatCard, Switch,
  Table, TBody, TD, TH, THead, TR, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { NotMigrated, PlanLock, useMoney, type NhAccess } from '@/components/number-health/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/costs'
import common from '@/locales/dashboard/number-health/common'
import { useMarketName } from '@/components/number-health/market'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'

interface Row { key: string; messages: number; billable: number; amount: number }
interface CostsResp {
  access: NhAccess; locked?: boolean; not_migrated?: boolean
  period: { start: string; end: string; timezone: string; month?: string; current?: boolean; this_month?: string }
  total: number; messages: number; billable: number
  budget: { amount: number | null; block: boolean; alert_pct: number; capped: boolean; remaining: number | null; pct: number | null }
  by_category: Row[]; by_market: Row[]
  by_campaign: Array<Row & { campaign_id: string | null; name: string | null }>
  by_contact: Array<Row & { contact_id: string; name: string | null; phone: string | null }>
  daily: Array<{ day: string; amount: number }>
  rates_need_verify: boolean
}
interface Rate { market: string; category: string; price: number }

const CAT_COLOR: Record<string, string> = { marketing: '#12B5BE', utility: '#8BE07A', authentication: '#7C5CDB', authentication_international: '#B39DF0', service: '#94A3B8' }

function BudgetModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { data, isError, isFetchedAfterMount, refetch } = useQuery<{ settings: { monthly_budget: number | null; budget_block: boolean; budget_alert_pct: number } }>('nh-settings', () => axios.get('/api/number-health/settings').then(r => r.data), { enabled: open, refetchOnMount: 'always' })
  const [amount, setAmount] = useState('')
  const [block, setBlock] = useState(true)
  const [alertPct, setAlertPct] = useState(80)
  // Filled once: a later refresh must not undo what was typed here.
  const [ready, setReady] = useState(false)
  const filled = useRef(false)
  useEffect(() => {
    if (!data?.settings || !isFetchedAfterMount || filled.current) return
    filled.current = true; setReady(true)
    setAmount(data.settings.monthly_budget === null ? '' : String(data.settings.monthly_budget))
    setBlock(data.settings.budget_block); setAlertPct(data.settings.budget_alert_pct)
  }, [data, isFetchedAfterMount])
  const limit = Math.max(0, Number(amount) || 0) || null
  const save = useMutation(() => axios.put('/api/number-health/settings', {
    monthly_budget: limit, no_budget: limit === null, budget_block: block, budget_alert_pct: alertPct,
  }), { onSuccess: () => { toast.success(t('budget_saved')); onSaved(); onClose() }, onError: () => { toast.error(tc('save_failed')) } })
  return (
    <Modal open={open} onClose={onClose} title={t('budget_title')} description={t('budget_desc')} icon={WalletIcon}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} disabled={!ready} onClick={() => save.mutate()}>{tc('save')}</Button></>}>
      {!ready ? (isError ? <LoadError size="sm" onRetry={() => refetch()} /> : <Skeleton lines={4} />) : <div className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('budget_amount')} hint={t('budget_none_hint')}><Input type="number" min={0} step="1" inputMode="decimal" dir="ltr" startAdornment="$" value={amount} onChange={e => setAmount(e.target.value)} /></Field>
          <Field label={t('budget_alert')}><NumberInput min={10} max={100} endAdornment="%" value={alertPct} onChange={v => setAlertPct(Math.round(v))} /></Field>
        </div>
        <Switch checked={block} onChange={setBlock} label={t('budget_block')} description={t('budget_block_desc')} />
      </div>}
    </Modal>
  )
}

export default function MessagingCostsPage() {
  const { t, fmtNumber, locale } = useT(messages)
  const { t: tc } = useT(common)
  const money = useMoney()
  const market = useMarketName()
  const canEdit = usePermissions().can('send_quality', 'edit')
  const [month, setMonth] = useState('')
  const [budgetOpen, setBudgetOpen] = useState(false)
  const [showRates, setShowRates] = useState(false)
  const { data, isLoading, isError, refetch } = useQuery<CostsResp>(['messaging-costs', month], () => axios.get(`/api/messaging-costs${month ? `?month=${month}` : ''}`).then(r => r.data), { keepPreviousData: true })
  const { data: rates } = useQuery<{ rates: Rate[] }>('messaging-rates', () => axios.get('/api/messaging-costs/rates').then(r => r.data), { enabled: showRates })

  const thisMonth = data?.period?.this_month
  const months = useMemo(() => {
    const out: Array<{ value: string; label: string }> = [{ value: '', label: t('this_month') }]
    // The months of the account's time zone.
    const [y, m] = (thisMonth || new Date().toISOString()).split('-').map(Number)
    for (let i = 1; i <= 6; i++) {
      const x = new Date(Date.UTC(y, m - 1 - i, 15))
      let label = `${x.getUTCFullYear()}-${x.getUTCMonth() + 1}`
      try { label = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(x) } catch { /* plain */ }
      out.push({ value: `${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`, label })
    }
    return out
  }, [locale, t, thisMonth])

  const monthName = (value: string) => months.find(x => x.value === value)?.label || value

  const rateRows = useMemo(() => {
    const by = new Map<string, Record<string, number>>()
    for (const r of rates?.rates || []) { const m = by.get(r.market) || {}; m[r.category] = Number(r.price); by.set(r.market, m) }
    return Array.from(by.entries()).sort((a, b) => market(a[0]).localeCompare(market(b[0]), locale))
  }, [rates, market, locale])

  const locked = data?.locked
  // The budget is for the current month; a past one only shows what was spent.
  const past = data?.period?.current === false
  const b = past ? undefined : data?.budget
  const free = data ? data.messages - data.billable : 0

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={data && !locked ? (
            <div className="flex flex-wrap gap-2">
              <Select size="sm" aria-label={t('month')} value={month} onChange={e => setMonth(e.target.value)} options={months} className="w-44" />
              {canEdit && <Button size="sm" variant="secondary" icon={WalletIcon} onClick={() => setBudgetOpen(true)}>{t('budget_settings')}</Button>}
            </div>
          ) : undefined} />

        {isError ? <Card><LoadError onRetry={() => refetch()} /></Card>
          : isLoading || !data ? <div className="grid gap-4 lg:grid-cols-3">{[0, 1, 2].map(i => <Card key={i}><Skeleton lines={4} /></Card>)}</div>
          : locked ? <PlanLock feature="allow_messaging_cost" />
          : data.not_migrated ? <NotMigrated />
          : (
            <>
              <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)]">
                <Card variant="deep" padding="lg" className="flex flex-col justify-between gap-5">
                  <div>
                    <p className="text-sm text-deep-muted">{past ? t('spent_in', { month: monthName(data.period.month || month) }) : t('spent')}</p>
                    <p className="mt-1 text-4xl font-bold tabular text-deep-ink"><bdi dir="ltr">{money(data.total)}</bdi></p>
                    {!past && <p className="mt-1 text-sm text-deep-muted">{b?.amount ? t('spent_of', { budget: money(b.amount) }) : t('no_budget')}</p>}
                  </div>
                  {b?.amount ? (
                    <div>
                      <ProgressBar tone={b.capped ? "danger" : "gradient"} size="md" trackClassName="bg-white/15" value={Math.min(100, b.pct || 0)} aria-label={t("spent")} />
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-deep-muted">
                        <span className={cn(b.capped && 'font-semibold text-deep-ink')}>{b.capped ? t('over') : t('remaining', { v: money(Math.max(0, b.remaining || 0)) })}</span>
                        <span>{b.block ? t('blocking') : t('not_blocking')}</span>
                      </div>
                    </div>
                  ) : canEdit && !past ? (
                    <Button variant="on-deep" size="sm" icon={WalletIcon} className="self-start" onClick={() => setBudgetOpen(true)}>{t('set_budget')}</Button>
                  ) : null}
                </Card>
                <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-3">
                  <StatCard label={t('stat_billed')} value={fmtNumber(data.billable)} sub={t('stat_billed_sub', { n: fmtNumber(data.messages) })} icon={ReceiptPercentIcon} />
                  <StatCard label={t('stat_avg')} value={data.billable ? <bdi dir="ltr">{money(data.total / data.billable, true)}</bdi> : '—'} icon={CurrencyDollarIcon} />
                  <StatCard label={t('stat_free')} value={fmtNumber(free)} sub={t('stat_free_sub')} subTone="success" icon={GiftIcon} className="col-span-2 lg:col-span-1" />
                </div>
              </div>

              {data.messages === 0 ? (
                <EmptyState variant="card" icon={BanknotesIcon} title={t('empty_title')} description={t('empty_desc')} />
              ) : (
                <>
                  <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                    <Card>
                      <CardHeader title={t('daily')} />
                      <div className="mt-4">
                        <AreaChart height={220} labels={data.daily.map(d => { try { return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d.day}T12:00:00Z`)) } catch { return d.day } })}
                          series={[{ name: t('col_cost'), data: data.daily.map(d => d.amount) }]} formatValue={v => money(v)} interactive />
                      </div>
                    </Card>
                    <Card>
                      <CardHeader title={t('by_category')} />
                      <div className="mt-4 flex justify-center">
                        <Donut legend="bottom" size={150} centerLabel={money(data.total)}
                          segments={data.by_category.map(c => ({ label: t(`cat_${c.key}` as never), value: c.amount, color: CAT_COLOR[c.key] }))}
                          formatValue={s => money(s.value)} />
                      </div>
                    </Card>
                  </div>

                  <div className="grid gap-4 lg:grid-cols-2">
                    <Card padding="none">
                      <CardHeader title={t('by_campaign')} className="p-5 pb-3" />
                      <Table minWidth={420} caption={t('by_campaign')}>
                        <THead><TR><TH>{t('col_campaign')}</TH><TH align="end">{t('col_messages')}</TH><TH align="end">{t('col_cost')}</TH></TR></THead>
                        <TBody>
                          {data.by_campaign.map(c => (
                            <TR key={c.key}>
                              <TD>{c.campaign_id ? <a href={`/dashboard/campaigns/${c.campaign_id}`} className="font-medium text-link hover:text-link-hover">{c.name || t('unnamed')}</a> : <span className="text-muted">{t('no_campaign')}</span>}</TD>
                              <TD align="end" className="tabular">{fmtNumber(c.messages)}</TD>
                              <TD align="end" className="tabular font-semibold">{money(c.amount)}</TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                    </Card>
                    <Card padding="none">
                      <CardHeader title={t('by_market')} className="p-5 pb-3" />
                      <Table minWidth={420} caption={t('by_market')}>
                        <THead><TR><TH>{t('col_market')}</TH><TH align="end">{t('col_messages')}</TH><TH align="end">{t('col_cost')}</TH></TR></THead>
                        <TBody>
                          {data.by_market.map(m => (
                            <TR key={m.key}><TD>{market(m.key)}</TD><TD align="end" className="tabular">{fmtNumber(m.messages)}</TD><TD align="end" className="tabular font-semibold">{money(m.amount)}</TD></TR>
                          ))}
                        </TBody>
                      </Table>
                    </Card>
                  </div>

                  {data.by_contact.length > 0 && (
                    <Card padding="none">
                      <CardHeader title={t('by_contact')} className="p-5 pb-3" />
                      <Table minWidth={420} caption={t('by_contact')}>
                        <THead><TR><TH>{t('col_contact')}</TH><TH align="end">{t('col_messages')}</TH><TH align="end">{t('col_cost')}</TH></TR></THead>
                        <TBody>
                          {data.by_contact.map(c => (
                            <TR key={c.key}>
                              <TD sub={phoneText(c.phone) ? <span dir="ltr" className="tabular">{phoneText(c.phone)}</span> : undefined}>
                                <a href={`/dashboard/contacts/${c.contact_id}`} className="font-medium text-link hover:text-link-hover">{contactLabel(c, t('unnamed'))}</a>
                              </TD>
                              <TD align="end" className="tabular">{fmtNumber(c.messages)}</TD>
                              <TD align="end" className="tabular font-semibold">{money(c.amount)}</TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                    </Card>
                  )}
                </>
              )}

              <Card padding="none">
                <div className="flex flex-wrap items-start justify-between gap-3 p-5">
                  <div className="min-w-0 max-w-2xl">
                    <h2 className="font-semibold text-ink">{t('rate_card')}</h2>
                    <p className="mt-0.5 text-sm text-muted">{t('rate_card_desc')}</p>
                    {data.rates_need_verify && <p className="mt-2 rounded-xl bg-warning-bg px-3 py-2 text-xs text-warning">{t('rates_verify')}</p>}
                  </div>
                  <Button size="sm" variant="secondary" iconEnd={ChevronDownIcon} onClick={() => setShowRates(v => !v)} aria-expanded={showRates}>{showRates ? t('hide_rates') : t('show_rates')}</Button>
                </div>
                {showRates && (
                  rates ? (
                    <Table minWidth={560} caption={t('rate_card')} dense>
                      <THead><TR><TH>{t('col_market')}</TH><TH align="end">{t('cat_marketing')}</TH><TH align="end">{t('cat_utility')}</TH><TH align="end">{t('cat_authentication')}</TH></TR></THead>
                      <TBody>
                        {rateRows.map(([m, p]) => (
                          <TR key={m}><TD>{market(m)}</TD><TD align="end" className="tabular">{money(p.marketing, true)}</TD><TD align="end" className="tabular">{money(p.utility, true)}</TD><TD align="end" className="tabular">{money(p.authentication, true)}</TD></TR>
                        ))}
                      </TBody>
                    </Table>
                  ) : <div className="p-5"><Skeleton lines={5} /></div>
                )}
              </Card>
            </>
          )}
      </div>
      {budgetOpen && <BudgetModal open onClose={() => setBudgetOpen(false)} onSaved={() => refetch()} />}
    </DashboardLayout>
  )
}
