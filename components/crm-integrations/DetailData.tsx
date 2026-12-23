import { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import { ArrowTopRightOnSquareIcon, ChevronDownIcon, DocumentPlusIcon, InboxIcon, TruckIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, Dropdown, EmptyState, SearchInput, Skeleton, Table, TBody, TD, TH, THead, TR, Tabs } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import { getProvider, type ProviderDef } from '@/lib/integrations/registry'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { NewShipmentModal } from './ShipmentsPanel'
import { STAGE_TONE, errMessage, money, type Gate, type PublicConnection } from './shared'

type Key = keyof typeof messages.en
/* eslint-disable @typescript-eslint/no-explicit-any */
interface Rec { id: string; kind: string; external_id: string; data: any; stage: string | null; phone: string | null; contact_id: string | null; local_ref: string | null; synced_at: string }

const KINDS_BY_CATEGORY: Record<string, string[]> = {
  store: ['order', 'customer', 'cart', 'product'],
  accounting: ['invoice', 'customer', 'order'],
  crm: ['contact', 'deal'],
}

export function DataTab({ connection, def, canEdit, all, gate }: { connection: PublicConnection; def: ProviderDef; canEdit: boolean; all: PublicConnection[]; gate: Gate }) {
  const { t, fmtRelative, locale } = useT(messages)
  const kinds = (KINDS_BY_CATEGORY[def.category] || []).filter(k =>
    (k !== 'cart' || def.capabilities.includes('abandoned_cart')) && (k !== 'order' || def.category !== 'accounting' || def.id === 'foodics'))
  const [kind, setKind] = useState(kinds[0])
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [shipFor, setShipFor] = useState<{ id: string; number: string } | null>(null)
  const [invoicing, setInvoicing] = useState<string | null>(null)
  const { data, isLoading, isError, error, refetch } = useQuery(['crm-records', connection.id, kind, page, q],
    () => axios.get(`/api/integrations/connections/${connection.id}/records`, { params: { kind, page, q: q || undefined } }).then(r => r.data as { records: Rec[]; total: number; page_size: number }),
    { keepPreviousData: true, retry: 1 })
  const carriers = all.filter(c => c.category === 'shipping' && c.status === 'connected')
  const accounting = all.filter(c => c.category === 'accounting' && c.status === 'connected' && getProvider(c.provider)?.capabilities.includes('invoice_from_order'))
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1

  const invoice = async (rec: Rec, acct: PublicConnection) => {
    setInvoicing(rec.id)
    try { await axios.post(`/api/integrations/connections/${acct.id}/invoice`, { order_record_id: rec.id }); toast.success(t('r_invoice_created', { name: getProvider(acct.provider)?.name || '' })) }
    catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setInvoicing(null) }
  }

  const head = (): React.ReactNode[] => {
    if (kind === 'order') return [t('r_col_number'), t('r_col_customer'), t('r_col_total'), t('r_col_status'), t('r_col_synced'), '']
    if (kind === 'customer' || kind === 'contact') return [t('r_col_name'), t('r_col_phone'), t('r_col_email'), t('r_col_synced')]
    if (kind === 'cart') return [t('r_col_customer'), t('r_col_total'), t('r_col_status'), t('r_col_synced'), '']
    if (kind === 'product') return [t('r_col_name'), t('r_col_sku'), t('r_col_price'), t('r_col_stock')]
    if (kind === 'invoice') return [t('r_col_invoice'), t('r_col_customer'), t('r_col_total'), t('r_col_status'), t('r_col_synced')]
    return [t('r_col_deal'), t('r_col_total'), t('r_col_customer'), t('r_col_synced')]
  }

  const row = (r: Rec) => {
    const d = r.data || {}
    const phone = r.phone ? <span dir="ltr" className="text-xs">+{r.phone}</span> : undefined
    if (kind === 'order') {
      const cod = d.isCod && !d.paid
      return <>
        <TD sub={cod ? <span className="flex items-center gap-1"><Badge size="sm" tone="warning">{t('r_cod')}</Badge>{d.codDecision && <span>{t(d.codDecision === 'confirm' ? 'r_cod_confirmed' : 'r_cod_cancelled')}</span>}</span> : undefined}>
          <span dir="ltr" className="font-medium text-ink">{d.number || r.external_id}</span>
        </TD>
        <TD sub={phone}>{d.customer?.name || '—'}</TD>
        <TD className="tabular">{money(d.total?.amount, d.total?.currency, locale)}</TD>
        <TD><Badge size="sm" tone={STAGE_TONE[r.stage || 'unknown'] || 'neutral'} dot>{t(`os_${r.stage || 'unknown'}` as Key)}</Badge></TD>
        <TD className="whitespace-nowrap text-muted">{fmtRelative(r.synced_at)}</TD>
        <TD align="end">
          {canEdit && (
            <div className="flex justify-end gap-1">
              {carriers.length > 0 && gate.features.allow_shipping_connectors && !['shipped', 'delivered', 'cancelled', 'refunded'].includes(String(r.stage)) && (
                <Button size="sm" variant="ghost" icon={TruckIcon} onClick={() => setShipFor({ id: r.id, number: d.number || r.external_id })}>{t('r_ship')}</Button>
              )}
              {accounting.length === 1 && gate.features.allow_accounting_connectors && (
                <Button size="sm" variant="ghost" icon={DocumentPlusIcon} loading={invoicing === r.id} onClick={() => invoice(r, accounting[0])}>{t('r_invoice')}</Button>
              )}
              {accounting.length > 1 && gate.features.allow_accounting_connectors && (
                <Dropdown label={t('r_invoice_in')} triggerClassName="h-9 px-3 text-sm font-semibold text-ink hover:bg-surface-2"
                  trigger={<><DocumentPlusIcon className="h-4 w-4" aria-hidden="true" />{t('r_invoice')}<ChevronDownIcon className="h-3.5 w-3.5" aria-hidden="true" /></>}
                  items={accounting.map(a => ({ label: a.display_name || getProvider(a.provider)?.name || a.provider, disabled: invoicing === r.id, onClick: () => invoice(r, a) }))} />
              )}
            </div>
          )}
        </TD>
      </>
    }
    if (kind === 'customer' || kind === 'contact') return <>
      <TD>{d.name || '—'}</TD><TD>{phone || '—'}</TD><TD><span dir="ltr">{d.email || '—'}</span></TD>
      <TD className="whitespace-nowrap text-muted">{fmtRelative(r.synced_at)}</TD>
    </>
    if (kind === 'cart') return <>
      <TD sub={phone}>{d.customer?.name || '—'}</TD>
      <TD className="tabular">{money(d.total?.amount, d.total?.currency, locale)}</TD>
      <TD><Badge size="sm" tone={STAGE_TONE[r.stage || 'open'] || 'neutral'} dot>{t(`cs_${r.stage || 'open'}` as Key)}</Badge></TD>
      <TD className="whitespace-nowrap text-muted">{fmtRelative(r.synced_at)}</TD>
      <TD align="end">{d.checkoutUrl && <Button size="icon-sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={d.checkoutUrl} external aria-label={t('r_open_checkout')} />}</TD>
    </>
    if (kind === 'product') return <>
      <TD>{d.name || '—'}</TD><TD><span dir="ltr">{d.sku || '—'}</span></TD>
      <TD className="tabular">{d.price ? money(d.price.amount, d.price.currency, locale) : '—'}</TD>
      <TD className="tabular">{d.stock ?? '—'}</TD>
    </>
    if (kind === 'invoice') return <>
      <TD sub={d.eInvoiceStatus ? <Badge size="sm" tone="violet">{t('r_einvoice', { status: d.eInvoiceStatus })}</Badge> : undefined}>
        {d.url ? <a href={d.url} target="_blank" rel="noopener noreferrer" className="text-link hover:text-link-hover" dir="ltr">{d.number || r.external_id}</a> : <span dir="ltr">{d.number || r.external_id}</span>}
      </TD>
      <TD sub={d.reference ? <span dir="ltr">{d.reference}</span> : undefined}>{d.customer?.name || '—'}</TD>
      <TD className="tabular" sub={d.invoiceTotal !== undefined ? <span className="text-warning">{t('r_total_differs', { total: money(d.invoiceTotal, d.total?.currency, locale) })}</span> : undefined}>{money(d.total?.amount, d.total?.currency, locale)}</TD>
      <TD><Badge size="sm" tone={STAGE_TONE[r.stage || 'unknown'] || 'neutral'} dot>{t(`is_${r.stage || 'unknown'}` as Key)}</Badge></TD>
      <TD className="whitespace-nowrap text-muted">{fmtRelative(r.synced_at)}</TD>
    </>
    return <>
      <TD sub={d.saleOrderNumber ? <span dir="ltr">{d.saleOrderNumber}</span> : undefined}>{d.title || r.external_id}</TD>
      <TD className="tabular">{money(d.amount?.amount, d.amount?.currency, locale)}</TD>
      <TD>{d.contact?.name || '—'}</TD>
      <TD className="whitespace-nowrap text-muted">{fmtRelative(r.synced_at)}</TD>
    </>
  }

  return (
    <Card padding="none">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="-mx-1 overflow-x-auto px-1 scrollbar-none">
          <Tabs variant="segmented" size="sm" value={kind} onChange={v => { setKind(v); setPage(1); setQ('') }} aria-label={t('r_kinds_aria')}
            tabs={kinds.map(k => ({ id: k, label: t(`r_kind_${k}` as Key) }))} />
        </div>
        <SearchInput className="sm:max-w-xs" size="sm" value={q} onChange={v => { setQ(v); setPage(1) }} placeholder={t('r_search')} aria-label={t('r_search')} />
      </div>
      {isLoading ? (
        <div className="space-y-2 px-5 pb-5"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
      ) : isError ? (
        <div className="px-5 pb-6"><CrmErrorState size="sm" error={error} onRetry={() => refetch()} /></div>
      ) : !data?.records.length ? (
        <div className="px-5 pb-6"><EmptyState size="sm" icon={InboxIcon} title={q ? t('no_results') : t('r_empty')} description={q ? undefined : t('r_empty_desc', { name: def.name })} /></div>
      ) : (
        <>
          <Table minWidth={680} dense>
            <THead><TR>{head().map((h, i) => <TH key={i} align={i === head().length - 1 && h === '' ? 'end' : 'start'}>{h || <span className="sr-only">{t('actions')}</span>}</TH>)}</TR></THead>
            <TBody>{data.records.map(r => <TR key={r.id}>{row(r)}</TR>)}</TBody>
          </Table>
          {pages > 1 && (
            <div className="flex items-center justify-between gap-3 border-t border-line-soft px-5 py-3 text-sm text-muted">
              <span className="tabular">{t('page_of', { page, pages })}</span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t('prev')}</Button>
                <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>{t('next')}</Button>
              </div>
            </div>
          )}
        </>
      )}
      <NewShipmentModal open={!!shipFor} carriers={carriers} order={shipFor} onClose={() => setShipFor(null)} onDone={() => { setShipFor(null); refetch() }} />
    </Card>
  )
}
