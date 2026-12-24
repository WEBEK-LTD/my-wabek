// CRM › Company 360° (roadmap #96): people with roles, deals, orders,
// tickets and custom records of one company, with roll-ups.
import React, { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BanknotesIcon, BriefcaseIcon, BuildingOffice2Icon, GlobeAltIcon, LifebuoyIcon, LinkIcon, MapPinIcon, PencilSquareIcon, PhoneIcon,
  PlusIcon, ShoppingBagIcon, TrashIcon, UserPlusIcon, UsersIcon, XMarkIcon, CubeTransparentIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, SearchInput, Skeleton, StatCard, Tabs } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { ContactPicker } from '@/components/crm/ContactPicker'
import { PersonChip, StageBadge, usePeople } from '@/components/crm/shared'
import { CompanyForm, type CompanyRow } from '@/components/insights/companies/CompanyForm'
import { OrderStatusBadge } from '@/components/commerce/shared'
import { StatusBadge as TicketStatusBadge } from '@/components/crm-support/tickets/shared'
import { insErrorText, useAreaAccess, useInsT, useMoney, contactLabel } from '@/components/insights/shared'
import type { TicketStatus } from '@/lib/crm-support/sla'
import { useT } from '@/lib/i18n-local'
import type { CrmContactRef } from '@/lib/crm/types'
import codDict from '@/locales/dashboard/crm-quick-wins/cod'
import dict from '@/locales/dashboard/insights/companies'

interface Person360 { id: string; name: string | null; phone: string | null; email: string | null; company_role: string | null; lifecycle_stage: string | null }
interface Deal360 { id: string; title: string; value: number; currency: string; status: 'open' | 'won' | 'lost'; expected_close_date: string | null; company_id: string | null; stage: { name: string; color: string } | null }
interface Order360 { id: string; kind: 'commerce' | 'cod'; ref: string; amount: number; currency: string | null; status: string; created_at: string }
interface Ticket360 { id: string; number: number; subject: string; status: TicketStatus; priority: string; created_at: string }
interface Record360 { id: string; title: string; updated_at: string; type: { key: string; label: string } | null }
interface Money { currency: string; amount: number }
interface Data360 {
  company: CompanyRow; contacts: Person360[]; deals: Deal360[]; orders: Order360[]; tickets: Ticket360[]; records: Record360[]
  suggestions: Array<{ id: string; name: string | null; phone: string | null; email: string | null }>
  rollups: { contacts: number; open_deals: number; open_deals_value: number; won_deals: number; won_value: number; orders: number; orders_value: number; open_tickets: number; tickets: number; deal_currency: string | null; open_totals: Money[]; won_totals: Money[]; orders_totals: Money[] }
}

const COD_TONE: Record<string, 'info' | 'warning' | 'success' | 'danger'> = {
  pending: 'info', awaiting_reply: 'warning', reschedule_requested: 'warning', confirmed: 'success', rescheduled: 'success', cancelled: 'danger', no_answer: 'danger', failed: 'danger',
}
const STATUS_TONE = { open: 'info', won: 'success', lost: 'neutral' } as const

function RoleInput({ companyId, contact, canEdit }: { companyId: string; contact: Person360; canEdit: boolean }) {
  const { t } = useT(dict)
  const { t: ti } = useInsT()
  const qc = useQueryClient()
  const [v, setV] = useState(contact.company_role || '')
  const save = useMutation(() => axios.patch(`/api/crm/companies/${companyId}/contacts`, { contact_id: contact.id, role: v }), {
    onSuccess: () => { toast.success(t('role_saved')); qc.invalidateQueries(['company', companyId]) },
    onError: (e: unknown) => { toast.error(insErrorText(e, ti)); setV(contact.company_role || '') },
  })
  if (!canEdit) return <span className="text-xs text-muted" dir="auto">{contact.company_role || t('no_role')}</span>
  return (
    <Input size="sm" value={v} placeholder={t('role_ph')} aria-label={t('role')} dir="auto" maxLength={80}
      onChange={e => setV(e.target.value)} onBlur={() => { if (v !== (contact.company_role || '')) save.mutate() }}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}

export default function Company360Page() {
  const { t, fmtNumber, fmtDate, fmtRelative } = useT(dict)
  const { t: ti } = useInsT()
  const router = useRouter()
  const qc = useQueryClient()
  const id = String(router.query.id || '')
  const access = useAreaAccess('b2b')
  const { people, me } = usePeople()
  const [tab, setTab] = useState('contacts')
  const [editOpen, setEditOpen] = useState(false)
  const [delOpen, setDelOpen] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [dealOpen, setDealOpen] = useState(false)
  const [pick, setPick] = useState<CrmContactRef | null>(null)
  const [role, setRole] = useState('')
  const [dealSearch, setDealSearch] = useState('')

  const q = useQuery<Data360>(['company', id], () => axios.get(`/api/crm/companies/${id}`).then(r => r.data), { enabled: !!id, retry: false })
  const d = q.data
  const { t: tcod } = useT(codDict)
  const refresh = () => { qc.invalidateQueries(['company', id]); qc.invalidateQueries('companies') }
  const onErr = (e: unknown) => { toast.error(insErrorText(e, ti)) }

  const link = useMutation((p: { ids: string[]; role?: string }) => axios.post(`/api/crm/companies/${id}/contacts`, { contact_ids: p.ids, role: p.role || null }).then(r => r.data.linked as number), {
    onSuccess: n => { toast.success(t('linked', { n: fmtNumber(n) })); setAddOpen(false); setPick(null); setRole(''); refresh() }, onError: onErr,
  })
  const unlink = useMutation((contactId: string) => axios.delete(`/api/crm/companies/${id}/contacts?contact_id=${contactId}`), { onSuccess: refresh, onError: onErr })
  const linkDeal = useMutation((dealId: string) => axios.post(`/api/crm/companies/${id}/deals`, { deal_id: dealId }), { onSuccess: () => { setDealOpen(false); refresh() }, onError: onErr })
  const unlinkDeal = useMutation((dealId: string) => axios.delete(`/api/crm/companies/${id}/deals?deal_id=${dealId}`), { onSuccess: refresh, onError: onErr })
  const del = useMutation(() => axios.delete(`/api/crm/companies/${id}`), { onSuccess: () => { toast.success(t('deleted')); qc.invalidateQueries('companies'); router.push('/dashboard/crm/companies') }, onError: onErr })
  const openDeals = useQuery<{ deals: Array<{ id: string; title: string; value: number; currency: string }> }>(['company-open-deals', id, dealSearch],
    () => axios.get(`/api/crm/companies/${id}/deals?search=${encodeURIComponent(dealSearch)}`).then(r => r.data), { enabled: dealOpen, retry: false })

  const c = d?.company
  const addr = c?.address ? [c.address.line, c.address.city, c.address.region, c.address.postal_code, c.address.country].filter(Boolean).join(', ') : ''
  const owner = people.find(p => p.id === c?.owner_id) || null
  const canEdit = access.canEdit

  return (
    <DashboardLayout title={c?.name}>
      <div className="space-y-6">
        {q.isLoading ? (
          <div className="space-y-4" aria-busy="true"><Skeleton className="h-8 w-1/3" /><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-64" /></div>
        ) : q.isError || !d || !c ? (
          <Card><LoadError title={(q.error as { response?: { status?: number } })?.response?.status === 404 ? t('not_found') : t('load_failed')} description={insErrorText(q.error, ti)} onRetry={() => q.refetch()} /></Card>
        ) : (
          <>
            <PageHeader back={{ href: '/dashboard/crm/companies', label: t('back') }} title={<span dir="auto">{c.name}</span>}
              description={c.industry || undefined}
              actions={canEdit ? (
                <div className="flex gap-2">
                  <Button variant="secondary" icon={PencilSquareIcon} onClick={() => setEditOpen(true)}>{t('edit')}</Button>
                  <Button variant="ghost" icon={TrashIcon} aria-label={t('delete')} onClick={() => setDelOpen(true)} className="hover:text-danger" />
                </div>
              ) : undefined} />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <StatCard label={t('kpi_contacts')} value={<span className="tabular">{fmtNumber(d.rollups.contacts)}</span>} icon={UsersIcon} />
              <StatCard label={t('kpi_open_deals')} value={<Totals list={d.rollups.open_totals} currency={d.rollups.deal_currency} />} icon={BriefcaseIcon} sub={d.rollups.open_deals === 1 ? t('kpi_deals_one') : t('kpi_deals_sub', { n: fmtNumber(d.rollups.open_deals) })} />
              <StatCard label={t('kpi_won')} value={<Totals list={d.rollups.won_totals} currency={d.rollups.deal_currency} />} icon={BanknotesIcon} sub={d.rollups.won_deals === 1 ? t('kpi_deals_one') : t('kpi_deals_sub', { n: fmtNumber(d.rollups.won_deals) })} subTone="success" />
              <StatCard label={t('kpi_orders')} value={<Totals list={d.rollups.orders_totals} currency={d.rollups.deal_currency} />} icon={ShoppingBagIcon} sub={d.rollups.orders === 1 ? t('kpi_orders_one') : t('kpi_orders_sub', { n: fmtNumber(d.rollups.orders) })} />
              <StatCard label={t('kpi_tickets')} value={<span className="tabular">{fmtNumber(d.rollups.open_tickets)}</span>} icon={LifebuoyIcon} sub={d.rollups.tickets === 1 ? t('kpi_tickets_one') : t('kpi_tickets_sub', { n: fmtNumber(d.rollups.tickets) })} subTone={d.rollups.open_tickets ? 'warning' : 'muted'} />
            </div>

            <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
              <div className="min-w-0 space-y-4">
                <Tabs value={tab} onChange={setTab} idPrefix="company" aria-label={c.name}
                  tabs={[
                    { id: 'contacts', label: t('tab_contacts'), icon: UsersIcon, count: d.contacts.length },
                    { id: 'deals', label: t('tab_deals'), icon: BriefcaseIcon, count: d.deals.length },
                    { id: 'orders', label: t('tab_orders'), icon: ShoppingBagIcon, count: d.orders.length },
                    { id: 'tickets', label: t('tab_tickets'), icon: LifebuoyIcon, count: d.tickets.length },
                    ...(d.records.length ? [{ id: 'records', label: t('tab_records'), icon: CubeTransparentIcon, count: d.records.length }] : []),
                  ]} />
                <div role="tabpanel" id={`company-panel-${tab}`} aria-labelledby={`company-tab-${tab}`}>
                  {tab === 'contacts' && (
                    <div className="space-y-4">
                      {d.suggestions.length > 0 && canEdit && (
                        <Card padding="sm" className="border-brand-teal/30 bg-brand-teal/5">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-ink">{t('suggested_title')}</p>
                              <p className="text-xs text-muted">{t('suggested_desc', { domain: c.domain || '' })}</p>
                            </div>
                            <Button size="sm" icon={UserPlusIcon} loading={link.isLoading} onClick={() => link.mutate({ ids: d.suggestions.map(s => s.id) })}>{t('link_all')}</Button>
                          </div>
                          <ul className="mt-2 flex flex-wrap gap-1.5">{d.suggestions.map(s => <li key={s.id}><Badge size="sm"><bdi>{contactLabel(s)}</bdi></Badge></li>)}</ul>
                        </Card>
                      )}
                      <Card padding="none">
                        {canEdit && <div className="flex justify-end border-b border-line-soft p-3"><Button size="sm" icon={PlusIcon} onClick={() => setAddOpen(true)}>{t('add_contact')}</Button></div>}
                        {d.contacts.length === 0 ? <EmptyState icon={UsersIcon} title={t('contacts_empty')} size="sm" /> : (
                          <ul className="divide-y divide-line-soft">
                            {d.contacts.map(p => (
                              <li key={p.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                                <div className="min-w-0 flex-1">
                                  <Link href={`/dashboard/crm/contacts/${p.id}`} className="block truncate text-sm font-medium text-ink hover:text-link" dir="auto">{contactLabel(p)}</Link>
                                  <span className="flex items-center gap-2 text-xs text-muted">{p.email && <span dir="ltr" className="truncate">{p.email}</span>}<StageBadge stage={p.lifecycle_stage} size="sm" /></span>
                                </div>
                                <div className="flex items-center gap-2 sm:w-64">
                                  <div className="flex-1"><RoleInput companyId={id} contact={p} canEdit={canEdit} /></div>
                                  {canEdit && <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('remove')} onClick={() => unlink.mutate(p.id)} className="hover:text-danger" />}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </Card>
                    </div>
                  )}
                  {tab === 'deals' && (
                    <Card padding="none">
                      {canEdit && <div className="flex justify-end border-b border-line-soft p-3"><Button size="sm" icon={LinkIcon} onClick={() => setDealOpen(true)}>{t('attach_deal')}</Button></div>}
                      {d.deals.length === 0 ? <EmptyState icon={BriefcaseIcon} title={t('deals_empty')} size="sm" /> : (
                        <ul className="divide-y divide-line-soft">
                          {d.deals.map(x => (
                            <li key={x.id} className="flex items-center gap-3 px-4 py-3">
                              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: x.stage?.color || '#94A3B8' }} aria-hidden="true" />
                              <div className="min-w-0 flex-1">
                                <Link href={`/dashboard/crm/deals?deal=${x.id}`} className="block truncate text-sm font-medium text-ink hover:text-link" dir="auto">{x.title}</Link>
                                <span className="text-xs text-muted">{x.stage?.name}{x.expected_close_date ? ` · ${fmtDate(x.expected_close_date)}` : ''}</span>
                              </div>
                              <Badge tone={STATUS_TONE[x.status]} size="sm">{t(`st_${x.status}`)}</Badge>
                              <MoneyText v={x.value} currency={x.currency} />
                              {canEdit && x.company_id === id && <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('unlink')} onClick={() => unlinkDeal.mutate(x.id)} />}
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  )}
                  {tab === 'orders' && (
                    <Card padding="none">
                      {d.orders.length === 0 ? <EmptyState icon={ShoppingBagIcon} title={t('orders_empty')} size="sm" /> : (
                        <ul className="divide-y divide-line-soft">
                          {d.orders.map(o => (
                            <li key={`${o.kind}-${o.id}`} className="flex items-center gap-3 px-4 py-3">
                              <ShoppingBagIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                              <div className="min-w-0 flex-1">
                                <Link href={o.kind === 'commerce' ? `/dashboard/commerce/orders/${o.id}` : '/dashboard/crm/cod'} className="text-sm font-medium text-ink hover:text-link">{o.ref || '—'}</Link>
                                <span className="block text-xs text-muted">{fmtDate(o.created_at)}</span>
                              </div>
                              {o.kind === 'commerce' ? <OrderStatusBadge status={o.status} size="sm" /> : <Badge size="sm" tone={COD_TONE[o.status] || 'neutral'} dot>{tcod(`st_${o.status}` as keyof typeof codDict.en)}</Badge>}
                              <MoneyText v={o.amount} currency={o.currency} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  )}
                  {tab === 'tickets' && (
                    <Card padding="none">
                      {d.tickets.length === 0 ? <EmptyState icon={LifebuoyIcon} title={t('tickets_empty')} size="sm" /> : (
                        <ul className="divide-y divide-line-soft">
                          {d.tickets.map(x => (
                            <li key={x.id} className="flex items-center gap-3 px-4 py-3">
                              <span className="text-xs tabular text-muted">#{x.number}</span>
                              <Link href={`/dashboard/tickets/${x.id}`} className="min-w-0 flex-1 truncate text-sm font-medium text-ink hover:text-link" dir="auto">{x.subject}</Link>
                              <TicketStatusBadge status={x.status} />
                              <span className="hidden text-xs text-muted sm:block">{fmtRelative(x.created_at)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </Card>
                  )}
                  {tab === 'records' && (
                    <Card padding="none">
                      <ul className="divide-y divide-line-soft">
                        {d.records.map(r => (
                          <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                            <CubeTransparentIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                            <Link href={`/dashboard/crm/objects/${r.type?.key}?record=${r.id}`} className="min-w-0 flex-1 truncate text-sm font-medium text-ink hover:text-link" dir="auto">{r.title || '—'}</Link>
                            <Badge size="sm">{r.type?.label}</Badge>
                          </li>
                        ))}
                      </ul>
                    </Card>
                  )}
                </div>
              </div>

              <Card as="aside" className="h-fit space-y-4">
                <h2 className="text-sm font-semibold text-ink">{t('details')}</h2>
                <dl className="space-y-3 text-sm">
                  {c.domain && <div className="flex items-start gap-2"><GlobeAltIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dd dir="ltr">{c.website ? <a href={c.website} target="_blank" rel="noreferrer noopener" className="text-link hover:underline">{c.domain}</a> : c.domain}</dd></div>}
                  {c.phone && <div className="flex items-start gap-2"><PhoneIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dd dir="ltr">{c.phone}</dd></div>}
                  {addr && <div className="flex items-start gap-2"><MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dd dir="auto">{addr}</dd></div>}
                  {c.size && <div className="flex items-start gap-2"><BuildingOffice2Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dd>{t('employees', { v: c.size })}</dd></div>}
                  <div><dt className="text-xs text-muted">{t('f_owner')}</dt><dd className="mt-1"><PersonChip person={owner} former={!!c.owner_id && people.length > 0} me={me} /></dd></div>
                  {c.tags?.length > 0 && <div><dt className="text-xs text-muted">{t('f_tags')}</dt><dd className="mt-1 flex flex-wrap gap-1">{c.tags.map(x => <Badge key={x} size="sm">{x}</Badge>)}</dd></div>}
                  {c.notes && <div><dt className="text-xs text-muted">{t('f_notes')}</dt><dd className="mt-1 whitespace-pre-line text-body" dir="auto">{c.notes}</dd></div>}
                </dl>
              </Card>
            </div>
          </>
        )}
      </div>

      {c && <CompanyForm open={editOpen} onClose={() => setEditOpen(false)} company={c} onSaved={() => refresh()} />}
      <ConfirmDialog open={delOpen} onClose={() => setDelOpen(false)} onConfirm={() => del.mutate()} title={t('delete_title')} description={t('delete_desc')} confirmLabel={t('delete')} cancelLabel={t('cancel')} destructive loading={del.isLoading} />
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title={t('add_contact_title', { name: c?.name || '' })} icon={UserPlusIcon} size="md"
        footer={<><Button variant="secondary" onClick={() => setAddOpen(false)}>{t('cancel')}</Button><Button disabled={!pick} loading={link.isLoading} onClick={() => pick && link.mutate({ ids: [pick.id], role })}>{t('add')}</Button></>}>
        <div className="space-y-4">
          <ContactPicker value={pick} onChange={setPick} />
          <Field label={t('role')}><Input value={role} onChange={e => setRole(e.target.value)} placeholder={t('role_ph')} maxLength={80} dir="auto" /></Field>
        </div>
      </Modal>
      <Modal open={dealOpen} onClose={() => setDealOpen(false)} title={t('attach_deal_title')} icon={LinkIcon} size="md">
        <div className="space-y-3">
          <SearchInput value={dealSearch} onChange={setDealSearch} placeholder={t('search_deals_ph')} aria-label={t('search_deals_ph')} />
          {openDeals.isLoading ? <Skeleton className="h-24" /> : (openDeals.data?.deals || []).length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('no_deals_to_link')}</p> : (
            <ul className="max-h-80 divide-y divide-line-soft overflow-y-auto rounded-xl border border-line-soft">
              {openDeals.data!.deals.map(x => (
                <li key={x.id}>
                  <button type="button" onClick={() => linkDeal.mutate(x.id)} disabled={linkDeal.isLoading} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-start hover:bg-surface-2">
                    <span className="min-w-0 flex-1 truncate text-sm text-ink" dir="auto">{x.title}</span>
                    <MoneyText v={x.value} currency={x.currency} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>
    </DashboardLayout>
  )
}

/** One line per currency: amounts of different currencies are never added up. */
function Totals({ list, currency }: { list: Money[]; currency: string | null }) {
  const rows = list?.length ? list : [{ currency: currency || '', amount: 0 }]
  return <span className={rows.length > 1 ? 'block text-lg leading-snug' : 'block'}>{rows.map(m => <TotalLine key={m.currency} {...m} />)}</span>
}
function TotalLine({ currency, amount }: Money) {
  const money = useMoney(currency || null)
  return <span className="block tabular">{money(amount)}</span>
}

function MoneyText({ v, currency }: { v: number; currency: string | null }) {
  const money = useMoney(currency)
  return <span className="w-24 shrink-0 text-end text-sm tabular text-ink">{money(v)}</span>
}
