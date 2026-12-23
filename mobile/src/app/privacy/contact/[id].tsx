// One customer's consent: current state per purpose and the full consent history (crm/governance).
import React from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { useApi } from '@/lib/useApi'
import type { ContactPrivacy } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Card, Loader, Ltr, Screen, T, TopBar } from '@/components/ui'
import { CardTitle, GateView, InfoRow, TimelineItem } from '@/components/CrmKit'
import { Guard } from '@/components/ops/OpsKit'
import { usePhone } from '@/lib/usePhone'

const PURPOSES = ['marketing', 'service', 'transactional', 'profiling']

export default function ContactConsent() {
  const o = useOpsT()
  return (
    <Screen>
      <Guard feature="allow_privacy_center" perm="governance" area={o('pv_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtDate, fmtTime } = useI18n()
  const { phoneText, who } = usePhone()
  const { id } = useLocalSearchParams<{ id: string }>()
  const q = useApi<ContactPrivacy>(id ? `/api/governance/privacy/contacts/${id}` : null)
  if (q.loading && !q.data) return <><TopBar title={o('pv_contact')} /><Loader /></>
  if (!q.data) return <><TopBar title={o('pv_contact')} /><GateView error={q.error} area={o('pv_title')} onRetry={q.reload} /></>
  const { contact, consent, history } = q.data
  return (
    <>
      <TopBar title={who(contact.name, contact.phone, o('pv_contact'))} subtitle={o('pv_contact')} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
        <Card>
          {contact.phone ? <InfoRow icon="phone" label={o('pv_phone')} value={phoneText(contact.phone) || '—'} ltr onPress={() => router.push(`/contact/${contact.id}`)} /> : null}
          <InfoRow icon="alert" label={o('pv_opted_out')} value={o(contact.opted_out ? 'ops_yes' : 'ops_no')} valueColor={contact.opted_out ? C.danger : undefined} last />
        </Card>
        <Card style={{ gap: 4 }}>
          <CardTitle>{o('pv_now')}</CardTitle>
          {PURPOSES.map((p, i) => {
            const c = consent[p] || consent.all
            return (
              <View key={p} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: i === PURPOSES.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
                <T size={14} style={{ flex: 1 }}>{o(`pv_purpose_${p}` as OpsKey)}</T>
                {c ? <Ltr size={11.5} color={C.muted}>{fmtDate(c.at)}</Ltr> : null}
                <Badge label={c ? o(`pv_s_${c.status}` as OpsKey) : o('pv_s_unknown')} tone={!c ? 'neutral' : c.status === 'granted' ? 'success' : 'danger'} />
              </View>
            )
          })}
        </Card>
        <Card style={{ gap: 8 }}>
          <CardTitle>{o('pv_history')}</CardTitle>
          {history.length === 0 ? <T size={13.5} color={C.muted}>{o('pv_consent_empty')}</T> : history.map((h, i) => (
            <TimelineItem key={h.id} icon={h.status === 'granted' ? 'check' : 'close'} tone={h.status === 'granted' ? 'success' : 'danger'}
              title={`${o(`pv_s_${h.status}` as OpsKey)} · ${o(`pv_purpose_${h.purpose}` as OpsKey)}`}
              when={`${fmtDate(h.created_at)} ${fmtTime(h.created_at)} · ${o(`pv_ch_${h.channel}` as OpsKey)}`}
              body={h.source} last={i === history.length - 1} />
          ))}
        </Card>
      </ScrollView>
    </>
  )
}
