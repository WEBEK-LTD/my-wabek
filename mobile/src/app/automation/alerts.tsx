// No-reply alerts: conversations still waiting for our reply (GET /api/crm/automation/noreply — allow_noreply_alerts).
import React from 'react'
import { Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useSalesT } from '@/i18n/sales'
import { Avatar, Badge, Card, Empty, Ltr, T } from '@/components/ui'
import { InfoRow } from '@/components/CrmKit'
import { AreaScreen } from '@/components/SalesKit'
import { usePhone } from '@/lib/usePhone'

interface Alert {
  conversation_id: string; contact_id: string | null; waiting_since: string; alerted_at: string | null; escalated_at: string | null
  contact: { name: string | null; phone: string | null } | null; alerted_to_name: string | null; escalated_to_name: string | null
}

export default function NoReplyAlerts() {
  const { fmtRelative, fmtNumber } = useI18n()
  const { phoneText, who } = usePhone()
  const st = useSalesT()
  const r = useApi<{ items: Alert[] }>('/api/crm/automation/noreply', { pollMs: 60000 })
  const s = useApi<{ settings: { noreply_enabled: boolean; noreply_minutes: number; escalate_enabled: boolean; escalate_minutes: number } }>('/api/crm/automation/settings')
  const items = r.data?.items || []
  const cfg = s.data?.settings

  return (
    <AreaScreen title={st('au_alerts')} area={st('au_alerts')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={() => { r.refresh(); s.refresh() }}>
      {cfg ? (
        <Card>
          <InfoRow label={st('al_alert_after')} value={cfg.noreply_enabled ? st('unit_min', { n: fmtNumber(cfg.noreply_minutes) }) : st('au_paused')} />
          <InfoRow label={st('al_escalate_after')} value={cfg.escalate_enabled ? st('unit_min', { n: fmtNumber(cfg.escalate_minutes) }) : st('au_paused')} last />
        </Card>
      ) : null}
      {items.length === 0 ? <Empty icon="checkCircle" title={st('al_empty')} subtitle={st('al_empty_sub')} /> : (
        <Card padded={false}>
          {items.map((a, i) => {
            const name = who(a.contact?.name, a.contact?.phone)
            return (
              <Pressable key={a.conversation_id} accessibilityRole="button" accessibilityLabel={name} disabled={!a.contact_id}
                onPress={() => a.contact_id && router.push({ pathname: '/contact/[id]', params: { id: a.contact_id } })}
                style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderBottomWidth: i === items.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }, pressed && { backgroundColor: C.surface2 }]}>
                <Avatar name={name} size={40} />
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <T w="semibold" size={14.5} numberOfLines={1}>{name}</T>
                  <T size={12} color={C.danger}>{st('al_waiting', { when: fmtRelative(a.waiting_since) })}</T>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {a.escalated_at ? <Badge tone="danger" label={st('al_escalated', { name: a.escalated_to_name || '' })} />
                      : a.alerted_at ? <Badge tone="warning" label={st('al_alerted', { name: a.alerted_to_name || '' })} />
                        : <Badge tone="neutral" label={st('al_pending')} />}
                  </View>
                </View>
                {a.contact?.name && a.contact.phone ? <Ltr size={11} color={C.muted}>{phoneText(a.contact.phone)}</Ltr> : null}
              </Pressable>
            )
          })}
        </Card>
      )}
    </AreaScreen>
  )
}
