// Lead assignment settings (read-only here) + recent automatic assignments.
// GET /api/crm/automation/settings, /api/crm/automation/assignments, /api/crm/automation/meta (people names).
import React from 'react'
import { View } from 'react-native'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Avatar, Badge, Card, T } from '@/components/ui'
import { CardTitle, InfoRow } from '@/components/CrmKit'
import { AreaScreen, Note, openWeb } from '@/components/SalesKit'

interface Settings {
  assign_enabled: boolean; assign_strategy: 'round_robin' | 'load'; assign_pool: string[]; assign_conversations: boolean; assign_deals: boolean
  respect_availability: boolean; respect_shifts: boolean; reassign_on_leave: boolean
  noreply_enabled: boolean; noreply_minutes: number; escalate_enabled: boolean; escalate_minutes: number; escalate_to: string | null
}
interface Item { id: string; member_id: string | null; reason: string; created_at: string; contact_label: string | null; deal_title: string | null; rule_name: string | null }

export default function Assignment() {
  const { fmtRelative } = useI18n()
  const st = useSalesT()
  const s = useApi<{ settings: Settings }>('/api/crm/automation/settings')
  const meta = useApi<{ people: { id: string; name: string }[] }>('/api/crm/automation/meta')
  const log = useApi<{ items: Item[] }>('/api/crm/automation/assignments')
  const name = (id: string | null) => meta.data?.people.find(p => p.id === id)?.name || '—'
  const x = s.data?.settings
  const yes = (v: boolean) => (v ? st('yes') : st('no'))

  return (
    <AreaScreen title={st('au_assignment')} area={st('au_assignment')} loading={s.loading && !s.data} error={!s.data ? s.error : null}
      onRetry={s.reload} refreshing={s.refreshing} onRefresh={() => { s.refresh(); log.refresh(); meta.refresh() }}>
      {x ? (
        <>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <T w="bold" size={15} style={{ flex: 1 }}>{st('as_auto')}</T>
              <Badge tone={x.assign_enabled ? 'success' : 'neutral'} dot label={x.assign_enabled ? st('au_active') : st('au_paused')} />
            </View>
            <InfoRow label={st('as_strategy')} value={st(`as_strategy_${x.assign_strategy}` as SalesKey)} />
            <InfoRow label={st('as_conversations')} value={yes(x.assign_conversations)} />
            <InfoRow label={st('as_deals')} value={yes(x.assign_deals)} />
            <InfoRow label={st('as_availability')} value={yes(x.respect_availability)} />
            <InfoRow label={st('as_shifts')} value={yes(x.respect_shifts)} />
            <InfoRow label={st('as_reassign_leave')} value={yes(x.reassign_on_leave)} last />
          </Card>
          <Card>
            <CardTitle>{st('as_pool')}</CardTitle>
            {x.assign_pool.length === 0 ? <T size={13} color={C.muted}>{st('as_pool_all')}</T> : (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {x.assign_pool.map(id => (
                  <View key={id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingEnd: 10, borderRadius: 99, backgroundColor: C.lineSoft }}>
                    <Avatar name={name(id)} size={26} /><T size={12.5}>{name(id)}</T>
                  </View>
                ))}
              </View>
            )}
          </Card>
          <Card>
            <CardTitle>{st('as_recent')}</CardTitle>
            {(log.data?.items || []).length === 0 ? <T size={13} color={C.muted}>{st('as_recent_empty')}</T> : (log.data?.items || []).slice(0, 30).map((it, i, arr) => (
              <View key={it.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderBottomWidth: i === arr.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <Avatar name={name(it.member_id)} size={30} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <T w="medium" size={13.5} numberOfLines={1}>{[it.contact_label, it.deal_title].filter(Boolean).join(' · ') || '—'}</T>
                  <T size={11.5} color={C.muted} numberOfLines={1}>{`${name(it.member_id)} · ${it.rule_name || st(`as_reason_${it.reason}` as SalesKey)} · ${fmtRelative(it.created_at)}`}</T>
                </View>
              </View>
            ))}
          </Card>
          <Note text={st('as_edit_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/crm/assignment') }} />
        </>
      ) : null}
    </AreaScreen>
  )
}
