// Custom object types (GET /api/crm/objects — b2b section, allow_custom_objects). Schemas are designed on the web.
import React from 'react'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { useSalesT } from '@/i18n/sales'
import { Empty } from '@/components/ui'
import { AreaScreen, NavCard, Note, openWeb } from '@/components/SalesKit'

interface ObjType { id: string; key: string; label: string; label_plural: string | null; description: string | null; records_count: number }

export default function Objects() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const r = useApi<{ types: ObjType[] }>('/api/crm/objects')
  const types = r.data?.types || []
  return (
    <AreaScreen title={st('ob_title')} area={st('ob_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      {types.length === 0 ? <Empty icon="grid" title={st('ob_empty')} /> : (
        <NavCard items={types.map(x => ({
          key: x.id, icon: 'doc' as const, title: x.label_plural || x.label,
          subtitle: [st('ob_n_records', { n: fmtNumber(x.records_count) }), x.description].filter(Boolean).join(' · '),
          onPress: () => router.push({ pathname: '/objects/[key]', params: { key: x.key } }),
        }))} />
      )}
      <Note text={st('ob_design_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/crm/objects') }} />
    </AreaScreen>
  )
}
