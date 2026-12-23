import React, { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useGT, type GrowthKey } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { PORTAL_SECTIONS, sectionMap, type PortalSection } from '@/lib/growth/core'
import type { PortalActivity, PortalSession, PortalSettings } from '@/lib/growth/types'
import { Btn, Empty, Loader, Screen, Segmented, T, Toggle, TopBar, useToast } from '@/components/ui'
import { GateView, InfoRow, usePrompt, useRunner } from '@/components/CrmKit'
import { Guard, LinkBox, Notice, Panel, Tiles, openWeb, useCanEdit } from '@/components/GrowthKit'
import { usePhone } from '@/lib/usePhone'

interface SettingsAnswer { access: { allowed: boolean }; migrated: boolean; settings?: PortalSettings; available_sections?: Record<string, boolean>; portal_url?: string | null; stats?: { active_sessions: number; logins_30d: number }; code_problem?: { count: number } | null }
interface ActivityAnswer { migrated: boolean; activity: PortalActivity[]; sessions: PortalSession[] }
const KINDS = ['login', 'ticket_created', 'ticket_reply', 'appointment_cancelled', 'profile_updated', 'consent_changed', 'file_downloaded', 'code_failed']

export default function Portal() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_portal')} subtitle={gt('gr_portal_sub')} />
      <Guard feature="allow_customer_portal" perm="portal" area={gt('gr_portal')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { fmtNumber, fmtRelative } = useI18n()
  const { who } = usePhone()
  const gt = useGT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const canEdit = useCanEdit('portal')
  const [tab, setTab] = useState<'settings' | 'people' | 'activity'>('settings')
  const s = useApi<SettingsAnswer>('/api/portal/settings')
  const a = useApi<ActivityAnswer>('/api/portal/activity')
  const st = s.data?.settings
  const onRefresh = () => { void s.refresh(); void a.refresh() }

  if (s.error && !s.data) return <GateView error={s.error} area={gt('gr_portal')} onRetry={s.reload} />
  if (!s.data) return <Loader />
  if (!s.data.migrated || !st) return <Empty icon="clock" title={gt('gr_not_ready')} />

  const sections = sectionMap(st.sections)
  const available = (k: PortalSection) => s.data?.available_sections?.[k] !== false
  const save = (patch: Record<string, unknown>, ok: string) => run('save', () => api('/api/portal/settings', { method: 'PUT', body: patch }), ok, s.silentReload)
  const toggleEnabled = async (on: boolean) => {
    if (on && !st.slug) { toast(gt('gr_p_need_slug'), 'error'); return }
    await save({ enabled: on }, on ? gt('gr_p_on') : gt('gr_p_off'))
  }
  const signOut = async (sess: PortalSession) => {
    const name = who(sess.contact?.name, sess.phone)
    const r = await ask({ title: gt('gr_p_signout_title', { name }), message: gt('gr_p_signout_sub'), noInput: true, confirm: gt('gr_p_signout'), destructive: true })
    if (r) await run(sess.id, () => api('/api/portal/activity', { method: 'DELETE', query: { session_id: sess.id } }), gt('gr_p_signed_out'), a.silentReload)
  }

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 40, gap: 14 }} refreshControl={<RefreshControl refreshing={s.refreshing || a.refreshing} onRefresh={onRefresh} tintColor={C.teal} />}>
      {!s.data.access.allowed ? <Notice text={gt('gr_p_plan_off')} /> : null}
      <Panel>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <T w="bold" size={15}>{st.enabled ? gt('gr_p_live') : gt('gr_p_hidden')}</T>
            <T size={12.5} color={C.muted}>{st.enabled ? gt('gr_p_live_sub') : gt('gr_p_hidden_sub')}</T>
          </View>
          <Toggle value={st.enabled} label={gt('gr_p_enable')} disabled={!canEdit || busy === 'save' || !s.data.access.allowed} onChange={v => void toggleEnabled(v)} />
        </View>
        {s.data.portal_url ? <LinkBox url={s.data.portal_url} shareText={gt('gr_p_share_text', { name: st.business_name || '' }).trim()} label={gt('gr_p_link')} /> : <Notice text={gt('gr_p_need_slug')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/crm/portal') }} />}
      </Panel>
      {st.enabled && s.data.code_problem ? <Notice text={gt('gr_p_code_problem', { n: fmtNumber(s.data.code_problem.count) })} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/crm/portal') }} /> : null}
      {s.data.stats ? <Tiles items={[{ label: gt('gr_p_active_sessions'), value: fmtNumber(s.data.stats.active_sessions), tone: 'brand' }, { label: gt('gr_p_logins_30d'), value: fmtNumber(s.data.stats.logins_30d) }]} /> : null}
      <View style={{ paddingHorizontal: 16 }}>
        <Segmented value={tab} onChange={setTab} items={[{ key: 'settings', label: gt('gr_p_tab_sections') }, { key: 'people', label: gt('gr_p_tab_people') }, { key: 'activity', label: gt('gr_p_tab_activity') }]} />
      </View>
      {tab === 'settings' ? (
        <Panel title={gt('gr_p_sections')}>
          <T size={12.5} color={C.muted}>{gt('gr_p_sections_sub')}</T>
          {PORTAL_SECTIONS.map((k, i) => (
            <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, borderTopWidth: i ? 1 : 0, borderTopColor: C.lineSoft }}>
              <View style={{ flex: 1 }}>
                <T size={14} color={available(k) ? C.ink : C.faint}>{gt(`gr_ps_${k}` as GrowthKey)}</T>
                {!available(k) ? <T size={11.5} color={C.faint}>{gt('gr_p_not_in_plan')}</T> : null}
              </View>
              <Toggle value={sections[k] && available(k)} label={gt(`gr_ps_${k}` as GrowthKey)} disabled={!canEdit || !available(k) || busy === 'save'}
                onChange={v => void save({ sections: { ...sections, [k]: v } }, gt('gr_saved'))} />
            </View>
          ))}
          <Btn title={gt('gr_p_branding_web')} icon="globe" variant="outline" size="sm" onPress={() => void openWeb('/dashboard/crm/portal')} />
        </Panel>
      ) : tab === 'people' ? (
        <Panel title={gt('gr_p_signed_in')}>
          {a.loading && !a.data ? <Loader /> : (a.data?.sessions || []).length === 0 ? <T size={13} color={C.muted}>{gt('gr_p_nobody')}</T> : (a.data?.sessions || []).map((x, i, arr) => (
            <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 56, borderBottomWidth: i === arr.length - 1 ? 0 : 1, borderBottomColor: C.lineSoft }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="medium" size={14} numberOfLines={1}>{who(x.contact?.name, x.phone)}</T>
                <T size={12} color={C.muted}>{gt('gr_p_last_seen', { when: fmtRelative(x.last_seen_at || x.created_at) })}</T>
              </View>
              {canEdit ? <Btn title={gt('gr_p_signout')} variant="outline" size="sm" loading={busy === x.id} onPress={() => void signOut(x)} /> : null}
            </View>
          ))}
        </Panel>
      ) : (
        <Panel title={gt('gr_p_tab_activity')}>
          {a.loading && !a.data ? <Loader /> : (a.data?.activity || []).length === 0 ? <T size={13} color={C.muted}>{gt('gr_p_no_activity')}</T> : (a.data?.activity || []).map((x, i, arr) => (
            <InfoRow key={x.id} label={who(x.contact?.name, x.contact?.phone)} value={`${KINDS.includes(x.kind) ? gt(`gr_pa_${x.kind}` as GrowthKey) : x.kind} · ${fmtRelative(x.created_at)}`} last={i === arr.length - 1} />
          ))}
        </Panel>
      )}
      {prompt}
    </ScrollView>
  )
}
