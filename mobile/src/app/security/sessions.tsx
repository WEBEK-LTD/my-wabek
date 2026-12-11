// My sign-in sessions: where I'm signed in, sign out one or all others (crm/governance).
import React from 'react'
import { Platform, RefreshControl, ScrollView, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useOpsT, type OpsKey } from '@/i18n/ops'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import type { SessionsAnswer, SessionRow } from '@/lib/ops/types'
import { C } from '@/lib/theme'
import { Badge, Btn, Card, Empty, IconBtn, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, usePrompt, useRunner } from '@/components/CrmKit'
import { Row } from '@/components/ops/OpsKit'

const isApp = (s: SessionRow) => /^app\b/i.test(s.device || '')

export default function Sessions() {
  const o = useOpsT()
  const { fmtRelative, fmtDate } = useI18n()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const q = useApi<SessionsAnswer>('/api/governance/security/sessions')

  const revoke = async (body: Record<string, unknown>, title: string, message: string, key: string) => {
    const ok = await ask({ title, message, confirm: o('ss_sign_out'), destructive: true, noInput: true })
    if (!ok) return
    await run(key, () => api('/api/governance/security/sessions', { method: 'DELETE', body }), o('ss_done'), q.silentReload)
  }

  const list = q.data?.mine || []
  const others = list.filter(s => s.id !== q.data?.current)
  return (
    <Screen>
      {prompt}
      <TopBar title={o('ss_title')} subtitle={o('ss_sub')} />
      {q.loading && !q.data ? <Loader /> : q.error && !q.data ? <GateView error={q.error} area={o('ss_title')} onRetry={q.reload} /> : (
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
          {list.length === 0 ? <Empty icon="devices" title={o('ss_empty')} /> : (
            <Card padded={false} style={{ overflow: 'hidden' }}>
              {list.map((s, i) => {
                const current = s.id === q.data?.current
                return (
                  <Row key={s.id} icon={isApp(s) ? 'phone' : 'globe'} tone={current ? 'success' : 'brand'}
                    title={s.device || o('ss_unknown_device')}
                    subtitle={[o(`ss_m_${['password', 'otp', 'sso', 'workspace'].includes(s.method) ? s.method : 'other'}` as OpsKey), s.ip_address].filter(Boolean).join(' · ')}
                    meta={o('ss_seen', { when: fmtRelative(s.last_seen_at), since: fmtDate(s.created_at) })}
                    right={current ? <Badge label={o('ss_this_device')} tone="success" /> : <IconBtn name="logout" label={o('ss_sign_out')} size={38} onPress={() => void revoke({ id: s.id }, o('ss_sign_out'), o('ss_sign_out_q', { device: s.device || o('ss_unknown_device') }), s.id)} />}
                    last={i === list.length - 1} />
                )
              })}
            </Card>
          )}
          {others.length ? (
            <Btn title={o('ss_sign_out_others', { n: others.length })} icon="logout" variant="outline" size="md" loading={busy === 'all'}
              onPress={() => void revoke({ all_others: true }, o('ss_sign_out_others', { n: others.length }), o('ss_sign_out_others_q'), 'all')} />
          ) : null}
          <View style={{ paddingHorizontal: 4 }}><T size={12} color={C.muted}>{o(Platform.OS === 'web' ? 'ss_hint_web' : 'ss_hint')}</T></View>
        </ScrollView>
      )}
    </Screen>
  )
}
