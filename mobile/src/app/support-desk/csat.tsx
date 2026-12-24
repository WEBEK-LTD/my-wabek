// Customer satisfaction: score, response rate, per-agent results and the latest answers (support desk).
import React, { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT } from '@/i18n/ops'
import { useApi } from '@/lib/useApi'
import type { CsatAnswer, CsatStats } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Card, Chips, Empty, Loader, SectionTitle, Screen, T, TopBar } from '@/components/ui'
import { GateView, Stat } from '@/components/CrmKit'
import { Guard, Row } from '@/components/ops/OpsKit'
import { usePhone } from '@/lib/usePhone'

type Days = '7' | '30' | '90'

export default function Csat() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('cs_title')} subtitle={o('cs_sub')} />
      <Guard feature="allow_csat" perm="support" area={o('cs_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtNumber, fmtRelative } = useI18n()
  const { who } = usePhone()
  const [days, setDays] = useState<Days>('30')
  const q = useApi<CsatAnswer>('/api/crm/csat', { query: { days } })
  if (q.loading && !q.data) return <Loader />
  if (!q.data) return <GateView error={q.error} area={o('cs_title')} onRetry={q.reload} />
  const d = q.data
  const nps = d.settings.survey_kind === 'nps'
  const headline = (s: CsatStats) => (nps ? (s.nps === null ? '—' : fmtNumber(s.nps)) : s.csat === null ? '—' : `${s.csat}%`)
  const name = (id: string | null) => (id ? d.people.find(p => p.id === id)?.name || '—' : o('cs_no_agent'))
  const max = nps ? 10 : 5

  return (
    <ScrollView contentContainerStyle={{ paddingVertical: 12, gap: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
      <Chips items={(['7', '30', '90'] as Days[]).map(k => ({ key: k, label: o('cs_days', { n: k }) }))} value={days} onChange={setDays} />
      <View style={{ paddingHorizontal: 16, gap: 12 }}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Stat value={headline(d.overall)} label={o(nps ? 'cs_nps' : 'cs_csat')} tone="success" />
          <Stat value={d.overall.average === null ? '—' : `${d.overall.average.toFixed(1)}/${max}`} label={o('cs_average')} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Stat value={fmtNumber(d.overall.sent)} label={o('cs_sent')} />
          <Stat value={fmtNumber(d.overall.answered)} label={o('cs_answered')} tone="brand" />
          <Stat value={d.overall.response_rate === null ? '—' : `${Math.round(d.overall.response_rate)}%`} label={o('cs_rate')} />
        </View>
        {d.agents.length ? (
          <>
            <SectionTitle>{o('cs_agents')}</SectionTitle>
            <Card padded={false} style={{ overflow: 'hidden' }}>
              {d.agents.map((a, i) => (
                <Row key={a.agent_id || 'none'} icon="user" title={name(a.agent_id)} subtitle={o('cs_agent_line', { n: fmtNumber(a.responses), sent: fmtNumber(a.sent) })}
                  right={<T w="bold" size={15} color={C.success} style={{ writingDirection: 'ltr' }}>{headline(a)}</T>} last={i === d.agents.length - 1} />
              ))}
            </Card>
          </>
        ) : null}
        <SectionTitle>{o('cs_latest')}</SectionTitle>
        {d.latest.length === 0 ? <Empty icon="smile" title={o('cs_empty')} /> : (
          <Card padded={false} style={{ overflow: 'hidden' }}>
            {d.latest.map((r, i) => {
              const good = r.score !== null && (r.kind === 'nps' ? r.score >= 9 : r.score >= 4)
              const bad = r.score !== null && (r.kind === 'nps' ? r.score <= 6 : r.score <= 2)
              return (
                <Row key={r.id} icon="smile" tone={good ? 'success' : bad ? 'danger' : 'warning'}
                  title={who(r.contact?.name, r.contact?.phone)}
                  subtitle={r.comment || null}
                  meta={[r.answered_at ? fmtRelative(r.answered_at) : '', name(r.agent_id), r.ticket ? `#${r.ticket.number}` : ''].filter(Boolean).join(' · ')}
                  right={<T w="bold" size={16} color={good ? C.success : bad ? C.danger : C.warning} style={{ writingDirection: 'ltr' }}>{r.score === null ? '—' : `${r.score}/${r.kind === 'nps' ? 10 : 5}`}</T>}
                  onPress={r.ticket ? () => router.push(`/tickets/${r.ticket!.id}`) : undefined}
                  last={i === d.latest.length - 1} />
              )
            })}
          </Card>
        )}
      </View>
    </ScrollView>
  )
}
