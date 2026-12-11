import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { payoutCandidate, type AffBalance } from '@/lib/growth/core'
import { Badge, Btn, Empty, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, InfoRow, usePrompt, useRunner } from '@/components/CrmKit'
import { LinkBox, Notice, Panel, Tiles, openWeb } from '@/components/GrowthKit'

interface Answer {
  program: { enabled: boolean; base_rate_pct: number; cookie_days: number; recurring_months: number; min_payout: number; hold_days: number }
  profile: { code: string; status: 'pending' | 'approved' | 'rejected' | 'suspended'; link: string; has_payout_details: boolean; payout_method: string } | null
  stats?: { clicks: number; clicks_30d: number; signups: number; paid: number; current_rate_pct: number }
  balances?: AffBalance[]
  commissions?: { id: string; amount: number; currency: string; status: string; created_at: string }[]
  payouts?: { id: string; amount: number; currency: string; status: string; requested_at: string; paid_at: string | null }[]
}

export default function Affiliate() {
  const gt = useGT()
  const { me } = useAuth()
  return (
    <Screen>
      <TopBar title={gt('gr_affiliate')} subtitle={gt('gr_affiliate_sub')} />
      {me?.sub_account_of ? <Empty icon="shield" title={gt('gr_af_owner_only')} /> : <Body />}
    </Screen>
  )
}

function Body() {
  const { fmtNumber, fmtDate } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const d = useApi<Answer>('/api/platform-growth/affiliates/me')
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_affiliate')} onRetry={d.reload} />
  if (!d.data) return <Loader />
  const { program, profile } = d.data
  const refresh = <RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />

  if (!profile) {
    return (
      <ScrollView contentContainerStyle={{ paddingBottom: 40, gap: 14 }} refreshControl={refresh}>
        <Panel title={gt('gr_af_join')}>
          <T size={13.5} color={C.muted}>{program.enabled ? gt('gr_af_terms', { rate: fmtNumber(program.base_rate_pct), months: program.recurring_months, days: program.cookie_days }) : gt('gr_af_closed')}</T>
          {program.enabled ? <Btn title={gt('gr_af_apply_web')} icon="globe" variant="teal" size="md" onPress={() => void openWeb('/dashboard/affiliate')} /> : null}
        </Panel>
      </ScrollView>
    )
  }
  if (profile.status === 'pending' || profile.status === 'rejected') {
    return <Empty icon={profile.status === 'pending' ? 'clock' : 'xCircle'} title={gt(`gr_af_st_${profile.status}` as GrowthKey)} subtitle={gt(`gr_af_st_${profile.status}_sub` as GrowthKey)} />
  }

  const s = d.data.stats
  const bal = d.data.balances || []
  const open = (d.data.payouts || []).some(p => p.status === 'requested' || p.status === 'approved')
  const cand = payoutCandidate(bal, program.min_payout, open)
  const requestPayout = async () => {
    if (!cand) return
    const r = await ask({ title: gt('gr_af_payout_title'), message: gt('gr_af_payout_sub', { amount: money(cand.amount, cand.currency) }), noInput: true, confirm: gt('gr_af_payout') })
    if (r) await run('payout', () => api('/api/platform-growth/affiliates/payouts', { method: 'POST', body: { amount: cand.amount, currency: cand.currency } }), gt('gr_af_payout_sent'), d.silentReload)
  }

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 40, gap: 14 }} refreshControl={refresh}>
      {profile.status === 'suspended' ? <Notice tone="danger" text={gt('gr_af_suspended')} /> : null}
      <Panel title={gt('gr_af_my_link')}>
        <LinkBox url={profile.link} shareText={gt('gr_af_share_text')} />
        {s ? <T size={12.5} color={C.muted}>{gt('gr_af_rate', { rate: fmtNumber(s.current_rate_pct) })}</T> : null}
      </Panel>
      {s ? <Tiles items={[
        { label: gt('gr_af_clicks_30d'), value: fmtNumber(s.clicks_30d) },
        { label: gt('gr_af_signups'), value: fmtNumber(s.signups), tone: 'brand' },
        { label: gt('gr_af_paid'), value: fmtNumber(s.paid), tone: 'success' },
      ]} /> : null}
      <Panel title={gt('gr_af_balance')}>
        {bal.length === 0 ? <T size={13} color={C.muted}>{gt('gr_af_no_commissions')}</T> : bal.map((b, i) => (
          <View key={b.currency}>
            <InfoRow label={`${gt('gr_af_available')} (${b.currency})`} value={money(b.available, b.currency)} ltr valueColor={C.success} />
            <InfoRow label={gt('gr_af_pending')} value={money(b.pending, b.currency)} ltr />
            <InfoRow label={gt('gr_af_paid_out')} value={money(b.paid, b.currency)} ltr last={i === bal.length - 1} />
          </View>
        ))}
        {!profile.has_payout_details ? <Notice text={gt('gr_af_no_details')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/affiliate') }} /> : null}
        <Btn title={open ? gt('gr_af_payout_open') : cand ? gt('gr_af_payout_amount', { amount: money(cand.amount, cand.currency) }) : gt('gr_af_payout_min', { min: fmtNumber(program.min_payout) })}
          variant="teal" size="md" disabled={!cand || !profile.has_payout_details || profile.status !== 'approved'} loading={busy === 'payout'} onPress={() => void requestPayout()} />
      </Panel>
      <Panel title={gt('gr_af_commissions')}>
        {(d.data.commissions || []).length === 0 ? <T size={13} color={C.muted}>{gt('gr_af_no_commissions')}</T> : (d.data.commissions || []).slice(0, 20).map((c, i, arr) => (
          <View key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: i === arr.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
            <T size={13} color={C.muted} style={{ flex: 1 }}>{fmtDate(c.created_at)}</T>
            <Badge label={gt(`gr_afc_${c.status}` as GrowthKey)} tone={c.status === 'reversed' ? 'danger' : c.status === 'approved' ? 'success' : 'warning'} />
            <Ltr w="semibold" size={14}>{money(c.amount, c.currency)}</Ltr>
          </View>
        ))}
      </Panel>
      <Panel title={gt('gr_af_payouts')}>
        {(d.data.payouts || []).length === 0 ? <T size={13} color={C.muted}>{gt('gr_af_no_payouts')}</T> : (d.data.payouts || []).map((p, i, arr) => (
          <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: i === arr.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
            <T size={13} color={C.muted} style={{ flex: 1 }}>{fmtDate(p.paid_at || p.requested_at)}</T>
            <Badge label={gt(`gr_afp_${p.status}` as GrowthKey)} tone={p.status === 'paid' ? 'success' : p.status === 'rejected' ? 'danger' : 'brand'} />
            <Ltr w="semibold" size={14}>{money(p.amount, p.currency)}</Ltr>
          </View>
        ))}
      </Panel>
      {prompt}
    </ScrollView>
  )
}
