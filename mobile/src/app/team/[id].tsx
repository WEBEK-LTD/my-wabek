// One team member (the owner only): access, numbers, suspend, remove. PUT / DELETE /api/team/:id.
import React, { useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { useWT, type WorkKey } from '@/i18n/work'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { accessCount, MEMBER_TONE, memberState, type Access, type TeamAnswer } from '@/lib/work/core'
import { C } from '@/lib/theme'
import { Avatar, Btn, Empty, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { ActionBar, GateView, usePrompt, useRunner } from '@/components/CrmKit'
import { ToneBadge } from '@/components/GrowthKit'
import { AccessEditor } from '@/components/work/AccessEditor'

export default function MemberScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { lang, fmtDate, fmtNumber } = useI18n()
  const wt = useWT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const d = useApi<TeamAnswer>('/api/team', { query: { catalog: lang } })
  /** What was changed here and not saved yet. */
  const [draft, setDraft] = useState<{ access: Access; numbers: string[] | null } | null>(null)
  const m = d.data?.members.find(x => x.id === id)
  const catalog = d.data?.catalog

  if (d.error && !d.data) return <Screen><TopBar title={wt('wk_tm_title')} /><GateView error={d.error} area={wt('wk_tm_title')} onRetry={d.reload} /></Screen>
  if (!d.data) return <Screen><TopBar title={wt('wk_tm_title')} /><Loader /></Screen>
  if (!m) return <Screen><TopBar title={wt('wk_tm_title')} /><Empty icon="users" title={wt('wk_tm_gone')} /></Screen>

  const name = m.name || m.email || '—'
  const state = memberState(m)
  const saved = { access: { preset: m.preset, areas: m.permissions }, numbers: m.numbers_limited ? m.allowed_instances : null }
  const now = draft || saved
  const count = catalog ? accessCount(now.access.areas, catalog) : null
  const save = () => run('save', () => api(`/api/team/${m.id}`, { method: 'PUT', body: { permissions: now.access, instances: now.numbers || [], numbers_limited: !!now.numbers } }), wt('wk_tm_saved'), () => { void d.silentReload().then(() => setDraft(null)) })
  const setStatus = async (status: 'active' | 'suspended') => {
    const off = status === 'suspended'
    const keys = off && m.api_keys ? ` ${wt('wk_tm_suspend_keys', { n: fmtNumber(m.api_keys) })}` : ''
    if (!(await ask({ title: wt(off ? 'wk_tm_suspend_q' : 'wk_tm_activate_q', { name }), message: wt(off ? 'wk_tm_suspend_sub' : 'wk_tm_activate_sub') + keys, noInput: true, confirm: wt(off ? 'wk_tm_suspend' : 'wk_tm_activate'), destructive: off }))) return
    await run('status', () => api(`/api/team/${m.id}`, { method: 'PUT', body: { status } }), wt(off ? 'wk_tm_suspended' : 'wk_tm_activated'), d.silentReload)
  }
  const remove = async () => {
    const open = m.status === 'pending'
    if (!(await ask({ title: wt(open ? 'wk_tm_cancel_q' : 'wk_tm_remove_q', { name }), message: wt(open ? 'wk_tm_cancel_sub' : 'wk_tm_remove_sub'), noInput: true, confirm: wt(open ? 'wk_tm_cancel_invite' : 'wk_tm_remove'), destructive: true }))) return
    if (await run('remove', () => api(`/api/team/${m.id}`, { method: 'DELETE' }), wt('wk_tm_removed'))) { if (router.canGoBack()) router.back(); else router.replace('/team') }
  }

  return (
    <Screen>
      <TopBar title={name} />
      <ScrollView contentContainerStyle={{ paddingBottom: 28, gap: 14 }} refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={() => { setDraft(null); void d.refresh() }} tintColor={C.teal} />}>
        <View style={{ paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Avatar name={name} size={56} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Ltr size={13} color={C.muted} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{m.email || ''}</Ltr>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <ToneBadge label={wt(`wk_tm_s_${state}` as WorkKey)} tone={MEMBER_TONE[state] || 'neutral'} />
              <T size={12} color={C.muted}>{`${wt('wk_tm_added')} ${fmtDate(m.created_at)}`}</T>
            </View>
          </View>
        </View>
        {count ? <T size={13} color={C.muted} style={{ paddingHorizontal: 20 }}>{now.access.preset === 'admin' ? wt('wk_tm_access_all') : wt('wk_tm_access_n', { edit: fmtNumber(count.edit), view: fmtNumber(count.view) })}</T> : null}
        {catalog && m.status !== 'suspended' ? (
          <AccessEditor catalog={catalog} value={now.access} onChange={access => setDraft({ ...now, access })} instances={d.data.instances} numbers={now.numbers} onNumbers={numbers => setDraft({ ...now, numbers })} />
        ) : null}
        <View style={{ paddingHorizontal: 16, gap: 10 }}>
          {m.status === 'suspended' ? <Btn title={wt('wk_tm_activate')} variant="teal" size="md" loading={busy === 'status'} onPress={() => void setStatus('active')} />
            : m.status === 'active' ? <Btn title={wt('wk_tm_suspend')} variant="outline" size="md" loading={busy === 'status'} onPress={() => void setStatus('suspended')} /> : null}
          <Btn title={wt(m.status === 'pending' ? 'wk_tm_cancel_invite' : 'wk_tm_remove')} variant="danger" size="md" loading={busy === 'remove'} onPress={() => void remove()} />
        </View>
      </ScrollView>
      {draft ? <ActionBar><Btn title={wt('wk_tm_save')} variant="teal" size="md" style={{ flex: 1 }} loading={busy === 'save'} onPress={() => void save()} /></ActionBar> : null}
      {prompt}
    </Screen>
  )
}
