import { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowPathIcon, CheckCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/outline'
import AdminLayout from '@/components/layout/AdminLayout'
import { Badge, Button, Card, Input, PageHeader, SearchInput, Skeleton, Table, TBody, TD, TH, THead, TR, cn } from '@/components/ui'
import { useMarketName } from '@/components/number-health/market'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/admin/messaging-rates'

interface Rate { market: string; category: string; price: number; verify: boolean }
const CATS = ['marketing', 'utility', 'authentication', 'authentication_international', 'service'] as const
const key = (m: string, c: string) => `${m}|${c}`

export default function AdminMessagingRates() {
  const { t, locale } = useT(messages)
  const market = useMarketName()
  const [rates, setRates] = useState<Rate[] | null>(null)
  const [state, setState] = useState<'loading' | 'error' | 'not_migrated' | 'ok'>('loading')
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [saving, setSaving] = useState(false)

  const load = async () => {
    setState('loading')
    try {
      const { data } = await axios.get('/api/admin/messaging-rates')
      if (data.not_migrated) { setState('not_migrated'); return }
      setRates((data.rates || []).map((r: Rate) => ({ ...r, price: Number(r.price) })))
      setEdits({})
      setState('ok')
    } catch { setState('error') }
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
  const save = async (alsoVerify: string[] = []) => {
    if (!rates) return
    const rows = new Map<string, { market: string; category: string; price: number; verify: boolean }>()
    for (const [k, v] of Object.entries(edits)) {
      const [m, c] = k.split('|'); const n = Number(v)
      if (!Number.isFinite(n) || n < 0) continue
      rows.set(k, { market: m, category: c, price: n, verify: false })
    }
    for (const k of alsoVerify) {
      const r = rates.find(x => key(x.market, x.category) === k)
      if (r && !rows.has(k)) rows.set(k, { market: r.market, category: r.category, price: r.price, verify: false })
    }
    if (!rows.size) return
    setSaving(true)
    try {
      await axios.put('/api/admin/messaging-rates', { rows: Array.from(rows.values()) })
      toast.success(t('saved'))
      await load()
    } catch { toast.error(t('save_failed')) } finally { setSaving(false) }
  }

  return (
    <AdminLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader title={t('title')} description={t('description')}
          actions={state === 'ok' ? <Button icon={CheckCircleIcon} loading={saving} disabled={!changed} onClick={() => save()}>{changed ? `${t('save')} · ${t('changed', { n: changed })}` : t('save')}</Button> : undefined} />
        <p className="flex items-start gap-2 rounded-card bg-warning-bg px-4 py-3 text-sm text-warning"><ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('verify_note')}</p>
        {state === 'loading' ? <Card><Skeleton lines={8} /></Card>
          : state === 'error' ? <Card className="flex flex-col items-center gap-3 py-10 text-center"><p className="text-sm text-danger">{t('load_error')}</p><Button size="sm" variant="secondary" icon={ArrowPathIcon} onClick={load}>{t('retry')}</Button></Card>
          : state === 'not_migrated' ? <Card><p className="text-sm text-muted">{t('not_migrated')}</p></Card>
          : (
            <Card padding="none">
              <div className="p-4"><SearchInput value={q} onChange={setQ} placeholder={t('search')} size="sm" /></div>
              {byMarket.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t('empty')}</p> : (
                <Table minWidth={860} caption={t('title')} dense>
                  <THead><TR><TH>{t('market')}</TH>{CATS.map(c => <TH key={c} align="end">{t(c)}</TH>)}<TH align="end" /></TR></THead>
                  <TBody>
                    {byMarket.map(([mk, row]) => {
                      const needs = CATS.filter(c => row[c]?.verify).map(c => key(mk, c))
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
                                  value={k in edits ? edits[k] : String(r.price)}
                                  onChange={e => setEdits(s => ({ ...s, [k]: e.target.value }))} />
                              </TD>
                            )
                          })}
                          <TD align="end">
                            {needs.length ? <Button size="xs" variant="ghost" onClick={() => save(needs)}><Badge tone="warning" size="sm" dot>{t('verify')}</Badge></Button> : <Badge tone="success" size="sm" dot>{t('verified')}</Badge>}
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
