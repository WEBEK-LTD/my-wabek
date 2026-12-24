// Company 360: rollups, people, linked deals, orders, tickets and records (GET /api/crm/companies/:id).
import React, { useState } from 'react'
import { Linking, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Avatar, Badge, Card, ListRow, Segmented, T } from '@/components/ui'
import { InfoRow } from '@/components/CrmKit'
import { AreaScreen, Grid, Kpi } from '@/components/SalesKit'
import { usePhone } from '@/lib/usePhone'

interface C360 {
  company: { id: string; name: string; domain: string | null; industry: string | null; size: string | null; phone: string | null; website: string | null; address: { line?: string; city?: string; country?: string } | null; notes: string | null }
  contacts: { id: string; name: string | null; phone: string; company_role: string | null; lifecycle_stage: string; lead_score: number | null; churn_risk: number | null; rfm_segment: string | null }[]
  deals: { id: string; title: string; value: number; currency: string; status: string; stage: { name: string; color: string | null } | null }[]
  orders: { id: string; kind: string; ref: string | null; amount: number; currency: string; status: string; created_at: string }[]
  tickets: { id: string; number: number | null; subject: string; status: string }[]
  records: { id: string; title: string; type: { key: string; label: string } | null }[]
  rollups: { contacts: number; open_deals: number; open_deals_value: number; won_deals: number; won_value: number; orders: number; orders_value: number; open_tickets: number; deal_currency: string | null; open_totals?: Money[]; won_totals?: Money[]; orders_totals?: Money[] }
}
interface Money { currency: string; amount: number }
type Tab = 'people' | 'deals' | 'more'

export default function Company() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t, fmtNumber, fmtDate } = useI18n()
  const st = useSalesT()
  const money = useMoney()
  const { who } = usePhone()
  const [tab, setTab] = useState<Tab>('people')
  // One amount per currency; a server without the lists sends the figure of the main currency.
  const totals = (list: Money[] | undefined, value: number, currency: string | null) =>
    (list?.length ? list : [{ currency: currency || '', amount: list ? 0 : value }]).map(m => money(m.amount, m.currency || null, { compact: true })).join(' + ')
  const r = useApi<C360>(id ? `/api/crm/companies/${id}` : null)
  const d = r.data
  const ro = d?.rollups
  const addr = d?.company.address ? [d.company.address.line, d.company.address.city, d.company.address.country].filter(Boolean).join(', ') : ''

  return (
    <AreaScreen title={d?.company.name || st('co_title')} subtitle={d?.company.industry || undefined} area={st('co_title')}
      loading={r.loading && !d} error={!d ? r.error : null} onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {d && ro ? (
        <>
          <Grid>
            <Kpi label={st('co_open_deals')} value={`${fmtNumber(ro.open_deals)} · ${totals(ro.open_totals, ro.open_deals_value, ro.deal_currency)}`} />
            <Kpi label={st('co_won')} value={totals(ro.won_totals, ro.won_value, ro.deal_currency)} tone={C.success} />
            <Kpi label={st('co_orders')} value={`${fmtNumber(ro.orders)} · ${totals(ro.orders_totals, ro.orders_value, ro.deal_currency)}`} />
            <Kpi label={st('co_open_tickets')} value={fmtNumber(ro.open_tickets)} tone={ro.open_tickets ? C.warning : undefined} />
          </Grid>
          {d.company.domain || d.company.phone || d.company.website || addr || d.company.size ? (
            <Card>
              {d.company.domain ? <InfoRow icon="globe" label={st('co_domain')} value={d.company.domain} ltr /> : null}
              {d.company.website ? <InfoRow icon="link" label={st('co_website')} value={d.company.website} ltr onPress={() => void Linking.openURL(d.company.website!)} /> : null}
              {d.company.phone ? <InfoRow icon="call" label={st('call')} value={d.company.phone} ltr onPress={() => void Linking.openURL(`tel:${d.company.phone}`)} /> : null}
              {d.company.size ? <InfoRow icon="users" label={st('co_size_label')} value={d.company.size} ltr /> : null}
              {addr ? <InfoRow icon="pin" label={st('co_address')} value={addr} last /> : null}
            </Card>
          ) : null}
          <Segmented<Tab> value={tab} onChange={setTab} items={[
            { key: 'people', label: st('co_people'), badge: d.contacts.length ? String(d.contacts.length) : undefined },
            { key: 'deals', label: st('co_deals'), badge: d.deals.length ? String(d.deals.length) : undefined },
            { key: 'more', label: st('co_more') },
          ]} />
          {tab === 'people' ? (
            <Card padded={false}>
              {d.contacts.length === 0 ? <T size={13} color={C.muted} style={{ padding: 14 }}>{st('co_no_people')}</T> : d.contacts.map((c, i) => {
                const name = who(c.name, c.phone)
                return (
                  <ListRow key={c.id} title={name} last={i === d.contacts.length - 1}
                    subtitle={[c.company_role, st(`stage_${c.lifecycle_stage}` as SalesKey), c.rfm_segment ? st(`rfm_${c.rfm_segment}` as SalesKey) : ''].filter(Boolean).join(' · ')}
                    right={<View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>{c.churn_risk != null && c.churn_risk >= 35 ? <Badge tone={c.churn_risk >= 60 ? 'danger' : 'warning'} label={st('in_risk_score', { n: fmtNumber(c.churn_risk) })} /> : null}<Avatar name={name} size={30} /></View>}
                    onPress={() => router.push({ pathname: '/contact/[id]', params: { id: c.id } })} />
                )
              })}
            </Card>
          ) : tab === 'deals' ? (
            <Card padded={false}>
              {d.deals.length === 0 ? <T size={13} color={C.muted} style={{ padding: 14 }}>{st('co_no_deals')}</T> : d.deals.map((x, i) => (
                <ListRow key={x.id} icon="trend" title={x.title} last={i === d.deals.length - 1} value={money(x.value, x.currency, { compact: true })}
                  subtitle={x.status === 'open' ? x.stage?.name || '' : st(`deal_${x.status}` as SalesKey)}
                  onPress={() => router.push({ pathname: '/deals/[id]', params: { id: x.id } })} />
              ))}
            </Card>
          ) : (
            <>
              <Card padded={false}>
                {d.orders.length === 0 && d.tickets.length === 0 && d.records.length === 0 ? <T size={13} color={C.muted} style={{ padding: 14 }}>{st('co_nothing')}</T> : null}
                {d.orders.slice(0, 20).map(o => (
                  <ListRow key={`o${o.id}`} icon="bag" title={o.ref ? `#${o.ref}` : st('co_order')} subtitle={`${t(`${o.kind === 'commerce' ? 'ord' : 'cod'}_st_${o.status}` as Key)} · ${fmtDate(o.created_at, { day: 'numeric', month: 'short' })}`} value={money(o.amount, o.currency)}
                    onPress={o.kind === 'commerce' ? () => router.push({ pathname: '/orders/[id]', params: { id: o.id } }) : undefined} />
                ))}
                {d.tickets.map(x => (
                  <ListRow key={`t${x.id}`} icon="ticket" iconBg={C.pinkBg} iconColor={C.pink} title={x.subject} subtitle={`${x.number ? `#${x.number} · ` : ''}${t(`tk_st_${x.status}` as Key)}`}
                    onPress={() => router.push({ pathname: '/tickets/[id]', params: { id: x.id } })} />
                ))}
                {d.records.map(x => (
                  <ListRow key={`r${x.id}`} icon="doc" iconBg={C.violetBg} iconColor={C.violet} title={x.title} subtitle={x.type?.label || ''}
                    onPress={x.type ? () => router.push({ pathname: '/objects/[key]/[id]', params: { key: x.type!.key, id: x.id } }) : undefined} />
                ))}
              </Card>
              {d.company.notes ? <Card><T size={13.5} selectable>{d.company.notes}</T></Card> : null}
            </>
          )}
        </>
      ) : null}
    </AreaScreen>
  )
}
