// Invite someone to the team (the owner only). POST /api/team → a link that is also e-mailed.
import React, { useState } from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useWT } from '@/i18n/work'
import { api, ApiError } from '@/lib/api'
import { useApi, useErrorText } from '@/lib/useApi'
import { withPreset, type Access, type TeamAnswer } from '@/lib/work/core'
import { C } from '@/lib/theme'
import { Btn, Empty, Field, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { ActionBar, GateView } from '@/components/CrmKit'
import { LinkBox, Notice, Panel } from '@/components/GrowthKit'
import { AccessEditor } from '@/components/work/AccessEditor'

export default function Invite() {
  const { lang } = useI18n()
  const wt = useWT()
  const toast = useToast()
  const errText = useErrorText()
  const d = useApi<TeamAnswer>('/api/team', { query: { catalog: lang } })
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [picked, setPicked] = useState<Access | null>(null)
  const [numbers, setNumbers] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState<{ url: string; emailed: boolean; email: string } | null>(null)
  /** Already on the team, but suspended. */
  const [back, setBack] = useState<{ id: string; name: string } | null>(null)
  const catalog = d.data?.catalog
  // Most invited people answer customers.
  const access = picked || (catalog ? withPreset('support', { preset: 'custom', areas: {} }, catalog) : null)

  const send = async () => {
    setBusy(true)
    setBack(null)
    try {
      const r = await api<{ inviteUrl: string; emailed?: boolean }>('/api/team', { method: 'POST', body: { name: name.trim(), email: email.trim(), permissions: access, instances: numbers || [], numbers_limited: !!numbers } })
      setSent({ url: r.inviteUrl, emailed: !!r.emailed, email: email.trim() })
    } catch (e) {
      const m = e instanceof ApiError && e.code === 'member_suspended' ? (e.data.member as { id: string; name: string | null } | undefined) : undefined
      if (m) setBack({ id: m.id, name: m.name || email.trim() })
      else toast(errText(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const again = () => { setSent(null); setName(''); setEmail('') }

  if (d.error && !d.data) return <Screen><TopBar title={wt('wk_tm_invite')} /><GateView error={d.error} area={wt('wk_tm_title')} onRetry={d.reload} /></Screen>
  if (!d.data || !access || !catalog) return <Screen><TopBar title={wt('wk_tm_invite')} />{d.loading ? <Loader /> : <Empty icon="users" title={wt('wk_tm_empty')} />}</Screen>
  if (sent) {
    return (
      <Screen>
        <TopBar title={wt('wk_tm_inv_ready')} />
        <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 28 }}>
          <Panel>
            <T size={14}>{sent.emailed ? wt('wk_tm_inv_mailed', { email: sent.email }) : wt('wk_tm_inv_not_mailed')}</T>
            <LinkBox label={wt('wk_tm_inv_link')} url={sent.url} shareText={wt('wk_tm_inv_share')} />
          </Panel>
          <View style={{ paddingHorizontal: 16 }}><Btn title={wt('wk_tm_inv_more')} variant="outline" size="md" onPress={again} /></View>
        </ScrollView>
      </Screen>
    )
  }
  return (
    <Screen>
      <TopBar title={wt('wk_tm_invite')} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14, paddingBottom: 28 }}>
          <T size={13.5} color={C.muted} style={{ paddingHorizontal: 20 }}>{wt('wk_tm_inv_sub')}</T>
          {back ? <Notice text={wt('wk_tm_inv_back', { name: back.name })} action={{ label: wt('wk_tm_open'), onPress: () => router.replace(`/team/${back.id}`) }} /> : null}
          <Panel>
            <Field label={wt('wk_tm_name')} value={name} onChangeText={setName} maxLength={100} autoComplete="off" />
            <Field label={wt('wk_tm_email')} value={email} onChangeText={setEmail} ltr keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="off" placeholder="name@company.com" maxLength={254} />
          </Panel>
          <AccessEditor catalog={catalog} value={access} onChange={setPicked} instances={d.data.instances} numbers={numbers} onNumbers={setNumbers} />
        </ScrollView>
      </KeyboardAvoidingView>
      <ActionBar><Btn title={wt('wk_tm_inv_send')} variant="teal" size="md" style={{ flex: 1 }} loading={busy} disabled={!name.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())} onPress={() => void send()} /></ActionBar>
    </Screen>
  )
}
