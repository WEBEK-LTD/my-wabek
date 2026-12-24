// Number health: quality, messaging tier, warm-up and this month's spend vs budget (wave A, send quality).
import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { parseTier, qualityTone, severityTone, warmupPct } from '@/lib/ops/logic'
import type { CostsAnswer, HealthAnswer, HealthNumber } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Empty, Loader, Ltr, Screen, SectionTitle, T, TopBar, useToast } from '@/components/ui'
import { CardTitle, GateView, InfoRow, useRunner } from '@/components/CrmKit'
import { Guard, Meter, Row } from '@/components/ops/OpsKit'

const ALERTS = ['quality_drop', 'flagged', 'unflagged', 'restricted', 'limit_near', 'tier_down', 'tier_up', 'web_score', 'budget_near', 'budget_reached', 'account_event']

export default function NumberHealth() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('nh_title')} subtitle={o('nh_sub')} />
      <Guard feature="allow_number_health" perm="send_quality" area={o('nh_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtNumber, fmtRelative } = useI18n()
  const h = useApi<HealthAnswer>('/api/number-health', { pollMs: 60000 })
  const costs = useApi<CostsAnswer>('/api/messaging-costs')
  if (h.loading && !h.data) return <Loader />
  if (h.error && !h.data) return <GateView error={h.error} area={o('nh_title')} onRetry={h.reload} />
  const d = h.data!
  if (d.locked) return <Empty icon="lock" title={o('nh_locked')} action={{ label: o('ops_see_plans'), onPress: () => router.push('/setup/plans') }} />
  if (d.not_migrated) return <Empty icon="clock" title={o('ops_not_ready')} />
  const b = costs.data?.budget
  const unread = d.alerts.filter(a => !a.read_at)

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={h.refreshing} onRefresh={() => { void h.refresh(); void costs.refresh() }} tintColor={C.teal} />}>
      {costs.data && !costs.data.locked && !costs.data.not_migrated ? (
        <Card style={{ gap: 8 }}>
          <CardTitle>{o('nh_budget')}</CardTitle>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <Ltr w="bold" size={24}>{`${costs.data.currency || 'USD'} ${fmtNumber(costs.data.total ?? 0, { maximumFractionDigits: 2 })}`}</Ltr>
            {b?.amount ? <Ltr size={13} color={C.muted}>{`/ ${fmtNumber(b.amount, { maximumFractionDigits: 2 })}`}</Ltr> : null}
          </View>
          {b?.amount ? <Meter value={b.pct} tone={b.capped ? 'danger' : (b.pct ?? 0) >= b.alert_pct ? 'warning' : 'brand'} /> : <T size={12.5} color={C.muted}>{o('nh_no_budget')}</T>}
          <T size={12} color={C.muted}>{o('nh_messages_month', { n: fmtNumber(costs.data.messages ?? 0) })}{b?.capped && b.block ? ` · ${o('nh_budget_blocked')}` : ''}</T>
        </Card>
      ) : null}

      {d.numbers.length === 0 ? <Empty icon="phone" title={o('nh_empty')} /> : d.numbers.map(n => <NumberCard key={n.id} n={n} onChanged={h.silentReload} />)}

      {d.alerts.length ? (
        <>
          <SectionTitle>{unread.length ? o('nh_alerts_unread', { n: fmtNumber(unread.length) }) : o('nh_alerts')}</SectionTitle>
          <Card padded={false} style={{ overflow: 'hidden' }}>
            {d.alerts.slice(0, 15).map((a, i, arr) => (
              <Row key={a.id} icon="alert" tone={severityTone(a.severity)} title={o(`nh_alert_${ALERTS.includes(a.kind) ? a.kind : 'other'}` as OpsKey)}
                subtitle={d.numbers.find(n => n.id === a.instance_id)?.name || null} meta={fmtRelative(a.created_at)}
                right={!a.read_at ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: C.dangerDot }} /> : null}
                last={i === arr.length - 1} />
            ))}
          </Card>
        </>
      ) : null}
    </ScrollView>
  )
}

function NumberCard({ n, onChanged }: { n: HealthNumber; onChanged: () => void }) {
  const o = useOpsT()
  const { fmtNumber, fmtRelative } = useI18n()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const tier = parseTier(n.messaging_limit_tier)
  const w = n.warmup
  const offline = !!n.state && !['connected', 'activating', 'reconnecting'].includes(n.state)
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="bold" size={15.5} numberOfLines={1}>{n.name || n.phone_number || '—'}</T>
          {n.phone_number ? <Ltr size={12} color={C.muted}>{n.phone_number}</Ltr> : null}
        </View>
        <Badge label={o(`nh_sev_${n.severity}` as OpsKey)} tone={severityTone(n.severity)} dot />
      </View>
      {offline ? <T size={12.5} color={C.danger}>{o('nh_offline')}</T> : null}
      <View>
        {n.type === 'cloud_api' ? (
          <>
            <InfoRow icon="shieldCheck" label={o('nh_quality')} value={n.quality_rating ? o(`nh_q_${n.quality_rating}` as OpsKey) : '—'} valueColor={n.quality_rating ? toneColor(qualityTone(n.quality_rating)) : undefined} />
            <InfoRow icon="trend" label={o('nh_tier')} value={tier ? (tier.unlimited ? o('nh_tier_unlimited') : o('nh_tier_day', { n: fmtNumber(tier.perDay) })) : o('nh_tier_unknown')} />
            {n.usage ? <InfoRow icon="users" label={o('nh_usage')} value={n.usage.pct !== null ? `${fmtNumber(n.usage.recipients)} · ${n.usage.pct}%` : fmtNumber(n.usage.recipients)} /> : null}
          </>
        ) : n.web ? (
          <>
            <InfoRow icon="pulse" label={o('nh_score')} value={`${n.web.score}/100`} valueColor={toneColor(severityTone(n.web.severity))} />
            <InfoRow icon="alert" label={o('nh_fail_rate')} value={`${Math.round(n.web.failureRate * 100)}%`} />
            {n.web.replyRate !== null ? <InfoRow icon="chat" label={o('nh_reply_rate')} value={`${Math.round(n.web.replyRate * 100)}%`} /> : null}
          </>
        ) : null}
        {n.flagged ? <InfoRow icon="flag" label={o('nh_status')} value={o('nh_flagged')} valueColor={C.danger} /> : null}
        <InfoRow icon="clock" label={o('nh_checked')} value={n.last_checked_at ? fmtRelative(n.last_checked_at) : '—'} last />
      </View>
      {n.web?.reasons?.length ? <T size={12.5} color={C.warning}>{n.web.reasons.map(r => o(`nh_r_${r}` as OpsKey)).join(' · ')}</T> : null}
      {w ? (
        <View style={{ gap: 6, padding: 12, borderRadius: 16, backgroundColor: C.bg }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <T w="semibold" size={13}>{o('nh_warmup')}</T>
            <T size={12.5} color={C.muted}>{o(`nh_w_${w.status}` as OpsKey)}</T>
          </View>
          <Meter value={warmupPct(w)} height={6} />
          <T size={12} color={C.muted}>{o('nh_warmup_day', { day: fmtNumber(Math.min(w.today.day, w.days)), days: fmtNumber(w.days), sent: fmtNumber(w.sent_today), cap: w.today.cap === null ? '∞' : fmtNumber(w.today.cap) })}</T>
        </View>
      ) : null}
      {n.type === 'cloud_api' ? (
        <Btn title={o('nh_refresh')} icon="refresh" variant="outline" size="sm" loading={busy === 'refresh'}
          onPress={() => void run('refresh', () => api('/api/number-health/refresh', { method: 'POST', body: { instance_id: n.id } }), o('nh_refreshed'), onChanged)} />
      ) : null}
    </Card>
  )
}

const toneColor = (t: string) => (t === 'success' ? C.success : t === 'warning' ? C.warning : t === 'danger' ? C.danger : C.muted)
