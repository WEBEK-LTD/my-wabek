import { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import AdminLayout from '@/components/layout/AdminLayout'
import { Badge, Button, Card, Input, PageHeader, SearchInput, Skeleton, Table, TBody, TD, TH, THead, TR, cn } from '@/components/ui'
import { useMarketName } from '@/components/number-health/market'
import { useT } from '@/lib/i18n-local'
import { toLatinDigits } from '@/lib/bot-text'
import messages from '@/locales/admin/messaging-rates'

interface Rate { market: string; category: string; price: number; verify: boolean }
const CATS = ['marketing', 'utility', 'authentication', 'authentication_international', 'service'] as const
const key = (m: string, c: string) => `${m}|${c}`
/** A price Meta could charge for one message, in USD; the server takes the same. null = not a price. */
const priceOf = (v: string): number | null => {
  const s = toLatinDigits(v).trim().replace(/[,٫]/, '.')
  return /^\d+(\.\d+)?$/.test(s) && Number(s) <= 10 ? Number(s) : null
}

export default function AdminMessagingRates() {
  const { t, locale } = useT(messages)
  const market = useMarketName()
  const [rates, setRates] = useState<Rate[] | null>(null)
  const [state, setState] = useState<'loading' | 'error' | 'not_migrated' | 'ok'>('loading')
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [saving, setSaving] = useState(false)

  const load = async (quiet = false) => {
    if (!quiet) setState('loading')
    try {
      const { data } = await axios.get('/api/admin/messaging-rates')
      if (data.not_migrated) { setState('not_migrated'); return }
      setRates((data.rates || []).map((r: Rate) => ({ ...r, price: Number(r.price) })))
      setState('ok')
    } catch { if (!quiet) setState('error') }
  }
  useEffect(() => { load() }, [])

  const byMarket = useMemo(() => {
    const m = new Map<string, Record<string, Rate>>()
    for (const r of rates || []) { const row = m.get(r.market) || {}; row[r.category] = r; m.set(r.market, row) }
    return Array.from(m.entries())
      .filter(([mk]) => !q.trim() || market(mk).toLowerCase().includes(q.trim().toLowerCase()) || mk.toLowerCase().includes(q.trim().toLowerCase()))
      .sort((a, b) => market(a[0]).localeCompare(market(b[0]), locale))
  }, [rates, q, market, locale])

  const changed = Object.keys(edits).length
  const wrong = Object.values(edits).some(v => priceOf(v) === null)
  /** All changed prices, or only the given ones: "Check" confirms one row and leaves the others as typed. */
  const save = async (only?: string[]) => {
    if (!rates) return
    const keys = only || Object.keys(edits)
    const rows: Rate[] = []
    for (const k of keys) {
      const r = rates.find(x => key(x.market, x.category) === k)
      const price = k in edits ? priceOf(edits[k]) : r?.price
      if (!r) continue
      if (price === null || price === undefined) return // its field shows why
      rows.push({ market: r.market, category: r.category, price, verify: false })
    }
    if (!rows.length) return
    setSaving(true)
    try {
      await axios.put('/api/admin/messaging-rates', { rows })
      toast.success(t('saved'))
      setEdits(e => Object.fromEntries(Object.entries(e).filter(([k]) => !keys.includes(k))))
      await load(true)
    } catch { toast.error(t('save_failed')) } finally { setSaving(false) }
  }

  return (
    <AdminLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader title={t('title')} description={t('description')}
          actions={state === 'ok' ? <Button icon={CheckCircleIcon} loading={saving} disabled={!changed || wrong} onClick={() => save()}>{changed ? `${t('save')} · ${t('changed', { n: changed })}` : t('save')}</Button> : undefined} />
        <p className="flex items-start gap-2 rounded-card bg-warning-bg px-4 py-3 text-sm text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('verify_note')}</p>
        {state === 'loading' ? <Card><Skeleton lines={8} /></Card>
          : state === 'error' ? <Card className="flex flex-col items-center gap-3 py-10 text-center"><p className="text-sm text-danger">{t('load_error')}</p><Button size="sm" variant="secondary" icon={ArrowPathIcon} onClick={() => load()}>{t('retry')}</Button></Card>
          : state === 'not_migrated' ? <Card><p className="text-sm text-muted">{t('not_migrated')}</p></Card>
          : (
            <Card padding="none">
              <div className="space-y-2 p-4">
                <SearchInput value={q} onChange={setQ} placeholder={t('search')} size="sm" />
                {wrong && <p role="alert" className="text-xs text-danger">{t('price_rule')}</p>}
              </div>
              {byMarket.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t('empty')}</p> : (
                <Table minWidth={860} caption={t('title')} dense>
                  <THead><TR><TH>{t('market')}</TH>{CATS.map(c => <TH key={c} align="end">{t(c)}</TH>)}<TH align="end" /></TR></THead>
                  <TBody>
                    {byMarket.map(([mk, row]) => {
                      const needs = CATS.filter(c => row[c]?.verify || (row[c] && key(mk, c) in edits)).map(c => key(mk, c))
                      const check = CATS.some(c => row[c]?.verify)
                      return (
                        <TR key={mk}>
                          <TD sub={<span dir="ltr" className="font-mono text-2xs">{mk}</span>}>{market(mk)}</TD>
                          {CATS.map(c => {
                            const r = row[c]; const k = key(mk, c)
                            if (!r) return <TD key={c} align="end" className="text-muted">—</TD>
                            return (
                              <TD key={c} align="end">
                                <Input size="sm" dir="ltr" inputMode="decimal" aria-label={`${market(mk)} ${t(c)}`}
                                  wrapperClassName={cn('ms-auto w-24', r.verify && !(k in edits) && '[&_input]:border-warning')}
                                  invalid={k in edits && priceOf(edits[k]) === null}
                                  value={k in edits ? edits[k] : String(r.price)}
                                  onChange={e => { const v = e.target.value; setEdits(s => { const { [k]: _old, ...rest } = s; return v === String(r.price) ? rest : { ...rest, [k]: v } }) }} />
                              </TD>
                            )
                          })}
                          <TD align="end">
                            {check ? <Button size="xs" variant="ghost" disabled={saving} onClick={() => save(needs)}><Badge tone="warning" size="sm" dot>{t('verify')}</Badge></Button> : <Badge tone="success" size="sm" dot>{t('verified')}</Badge>}
                          </TD>
                        </TR>
                      )
                    })}
                  </TBody>
                </Table>
              )}
            </Card>
          )}
      </div>
    </AdminLayout>
  )
}
