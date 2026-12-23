// One custom object record (GET /api/crm/objects/:key/records/:id).
import React from 'react'
import { Linking } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { useFeatures } from '@/lib/features'
import { displayValue, type ObjField } from '@/lib/sales/logic'
import { useSalesT } from '@/i18n/sales'
import { Card, IconBtn } from '@/components/ui'
import { InfoRow } from '@/components/CrmKit'
import { AreaScreen } from '@/components/SalesKit'
import { usePhone } from '@/lib/usePhone'

interface Rec { id: string; title: string; values: Record<string, string>; created_at: string; updated_at: string; contact_id: string | null; company_id: string | null; deal_id: string | null; contact: { name: string | null; phone: string } | null; company: { name: string } | null; deal: { title: string } | null }

export default function ObjectRecord() {
  const { key, id } = useLocalSearchParams<{ key: string; id: string }>()
  const { fmtDate } = useI18n()
  const { who } = usePhone()
  const st = useSalesT()
  const { can } = useFeatures()
  const r = useApi<{ type: { label: string; fields: ObjField[] }; record: Rec }>(key && id ? `/api/crm/objects/${key}/records/${id}` : null)
  const d = r.data
  const canEdit = can({ feature: 'allow_custom_objects', perm: 'b2b', need: 'edit' })

  return (
    <AreaScreen title={d?.record.title || st('ob_title')} subtitle={d?.type.label} area={st('ob_title')} loading={r.loading && !d} error={!d ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}
      right={d && canEdit ? <IconBtn name="note" label={st('ob_edit')} size={40} onPress={() => router.push({ pathname: '/objects/[key]/edit', params: { key: key!, id: id! } })} /> : undefined}>
      {d ? (
        <>
          <Card>
            {d.type.fields.map((f, i) => {
              const v = displayValue(f, d.record.values?.[f.key])
              return <InfoRow key={f.key} label={f.label} value={v || '—'} ltr={f.type === 'number' || f.type === 'currency' || f.type === 'date' || f.type === 'file'}
                onPress={f.type === 'file' && v ? () => void Linking.openURL(v) : undefined} last={i === d.type.fields.length - 1} />
            })}
          </Card>
          {d.record.contact || d.record.company || d.record.deal ? (
            <Card>
              {d.record.contact ? <InfoRow icon="user" label={st('ob_contact')} value={who(d.record.contact.name, d.record.contact.phone)} onPress={() => router.push({ pathname: '/contact/[id]', params: { id: d.record.contact_id! } })} /> : null}
              {d.record.company ? <InfoRow icon="building" label={st('ob_company')} value={d.record.company.name} onPress={() => router.push({ pathname: '/companies/[id]', params: { id: d.record.company_id! } })} /> : null}
              {d.record.deal ? <InfoRow icon="trend" label={st('ob_deal')} value={d.record.deal.title} onPress={() => router.push({ pathname: '/deals/[id]', params: { id: d.record.deal_id! } })} last /> : null}
            </Card>
          ) : null}
          <Card>
            <InfoRow label={st('ob_created')} value={fmtDate(d.record.created_at)} />
            <InfoRow label={st('ob_updated')} value={fmtDate(d.record.updated_at)} last />
          </Card>
        </>
      ) : null}
    </AreaScreen>
  )
}
