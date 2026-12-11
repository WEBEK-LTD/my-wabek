// Agency mode: switch between your own account and the client workspaces linked to it.
import React, { useState } from 'react'
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api, ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useFeatures } from '@/lib/features'
import { useApi, useErrorText } from '@/lib/useApi'
import type { WorkspacesAnswer } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Card, Empty, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { Row } from '@/components/ops/OpsKit'

const SWITCH_ERRORS = ['two_factor_required', 'owner_only', 'plan_feature', 'not_found']

export default function Workspaces() {
  const o = useOpsT()
  const toast = useToast()
  const errText = useErrorText()
  const { refreshMe } = useAuth()
  const features = useFeatures()
  const q = useApi<WorkspacesAnswer>('/api/governance/workspaces')
  const [busy, setBusy] = useState<string | null>(null)

  // The server answers with a new session token (X-Session-Token), which lib/api.ts stores;
  // then everything is reloaded for the other account.
  const go = async (id: string | null, name: string) => {
    setBusy(id || 'home')
    try {
      await api('/api/governance/workspaces/switch', { method: 'POST', body: { workspace_id: id } })
      await refreshMe()
      await features.refresh()
      toast(o('ws_switched', { name }))
      router.replace('/home')
    } catch (e) {
      toast(e instanceof ApiError && e.code && SWITCH_ERRORS.includes(e.code) ? o(`ws_err_${e.code}` as OpsKey) : errText(e), 'error')
    } finally { setBusy(null) }
  }

  const d = q.data
  const clients = (d?.clients || []).filter(c => c.status === 'active' && c.client)
  const atHome = !d?.current || d.current === d?.home?.id
  return (
    <Screen>
      <TopBar title={o('ws_title')} subtitle={o('ws_sub')} />
      {q.loading && !d ? <Loader /> : !d ? <GateView error={q.error} area={o('ws_title')} onRetry={q.reload} /> : d.member ? <Empty icon="shield" title={o('ops_owner_only')} /> : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
          <Card padded={false} style={{ overflow: 'hidden' }}>
            <Row icon="home" tone={atHome ? 'success' : 'brand'} title={d.home?.name || d.home?.email || o('ws_home')} subtitle={o('ws_home')}
              right={busy === 'home' ? <ActivityIndicator color={C.teal} /> : atHome ? <Badge label={o('ws_current')} tone="success" /> : null}
              onPress={atHome || busy ? undefined : () => void go(null, d.home?.name || o('ws_home'))} last={clients.length === 0} />
            {clients.map((c, i) => {
              const on = d.current === c.client!.id
              return (
                <Row key={c.id} icon="building" tone={on ? 'success' : 'brand'} title={c.label || c.client!.name || c.client!.email || '—'}
                  subtitle={`${c.client!.email || ''} · ${o(`ws_role_${c.role}` as OpsKey)}`}
                  right={busy === c.client!.id ? <ActivityIndicator color={C.teal} /> : on ? <Badge label={o('ws_current')} tone="success" /> : null}
                  onPress={on || busy ? undefined : () => void go(c.client!.id, c.label || c.client!.name || '')} last={i === clients.length - 1} />
              )
            })}
          </Card>
          {clients.length === 0 ? <Empty icon="building" title={o('ws_empty')} subtitle={d.agency_enabled ? o('ws_empty_sub') : o('ws_not_enabled')} /> : null}
          <View style={{ paddingHorizontal: 4 }}><T size={12} color={C.muted}>{o('ws_hint')}</T></View>
        </ScrollView>
      )}
    </Screen>
  )
}
