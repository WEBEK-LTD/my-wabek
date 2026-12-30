import React, { useCallback, useEffect, useState } from 'react'
import { Alert, Linking, Platform, Pressable, ScrollView, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { LinearGradient } from 'expo-linear-gradient'
import * as WebBrowser from 'expo-web-browser'
import Constants from 'expo-constants'
import { useFieldT } from '@/i18n/field'
import { useI18n } from '@/i18n'
import { useAuth } from '@/lib/auth'
import { useSignOut } from '@/lib/useSignOut'
import { api, API_URL } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { setItem, KEYS } from '@/lib/storage'
import { pushPermission, registerPush, savedPushPrefs, updatePush, type PushPrefs } from '@/lib/push'
import { biometricInfo, isLockEnabled, setLockEnabled, authenticate, type Biometric } from '@/lib/lock'
import { C, shadow } from '@/lib/theme'
import type { DashboardStats } from '@/lib/types'
import { Avatar, Btn, Card, DeepBg, ListRow, Ltr, SectionTitle, T, Toggle, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { Cols } from '@/components/Cols'
import { TabBar, TAB_BAR_SPACE } from '@/components/TabBar'
import { useOpsT } from '@/i18n/ops'
import { useWT } from '@/i18n/work'
import { useFeatures } from '@/lib/features'
import { useManager } from '@/lib/ops/useManager'
import { MenuSection } from '@/components/ops/MenuSection'
import type { WorkspacesAnswer } from '@/lib/ops/types'

type PlanFeatures = { plan: { id: string; name: string } | null; features: { max_messages_month?: number | null } }

export default function Account() {
  const ft = useFieldT()
  const { t, lang, setLang, fmtDate, fmtNumber } = useI18n()
  const { me, isAdmin } = useAuth()
  const confirmSignOut = useSignOut()
  const toast = useToast()
  const o = useOpsT()
  const wt = useWT()
  const { can } = useFeatures()
  const { isOwner, isManager } = useManager()
  // Agency mode: inside a client workspace the plan flags are the client's, so also keep the
  // switcher while away from home or when client workspaces are linked (owners only).
  const ws = useApi<WorkspacesAnswer>(isOwner ? '/api/governance/workspaces' : null)
  const showWorkspaces = isOwner && !ws.data?.member && (can({ feature: 'allow_agency_mode' }) || (!!ws.data?.current && ws.data.current !== ws.data.home?.id) || (ws.data?.clients || []).some(c => c.status === 'active'))
  const plan = useApi<PlanFeatures>('/api/billing/plan-features')
  const stats = useApi<DashboardStats>('/api/dashboard/stats')
  const [bio, setBio] = useState<Biometric>({ available: false, kind: 'face' })
  const [lock, setLock] = useState(false)
  const [prefs, setPrefs] = useState<PushPrefs>({ messages: true, numbers: true, campaigns: true })
  const [perm, setPerm] = useState<string>('granted')

  useEffect(() => {
    void biometricInfo().then(setBio)
    void isLockEnabled().then(setLock)
    void savedPushPrefs().then(p => setPrefs(cur => ({ ...cur, ...p })))
  }, [])
  useFocusEffect(useCallback(() => { void pushPermission().then(setPerm) }, []))

  const method = bio.kind === 'face' ? t('biometric_face') : t('biometric_finger')
  const used = stats.data?.stats.messages_used_this_month ?? stats.data?.stats.sent_this_month ?? 0
  const max = plan.data?.features?.max_messages_month ?? null
  const pct = max && max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0
  const renew = me?.plan_expires_at ? t('plan_until', { date: fmtDate(me.plan_expires_at) }) : me?.trial_ends_at ? t('trial_until', { date: fmtDate(me.trial_ends_at) }) : ''
  const twoStep = me?.otp_mode === 'always' ? t('two_step_always') : me?.otp_mode === 'new_device' ? t('two_step_new') : t('two_step_off')
  const web = (path: string) => () => void WebBrowser.openBrowserAsync(`${API_URL}${path}`)

  const toggleLock = async (on: boolean) => {
    if (on && !bio.available) return toast(t('biometric_unavailable'), 'error')
    if (on && !(await authenticate(t('unlock_prompt'), t('cancel')))) return
    await setLockEnabled(on)
    setLock(on)
  }

  const setPref = async (k: keyof PushPrefs, v: boolean) => {
    const next = { ...prefs, [k]: v }
    setPrefs(next)
    await setItem(KEYS.pushPrefs, JSON.stringify(next))
    try {
      if (!(await updatePush({ prefs: { [k]: v } })) && v) await registerPush()
    } catch { /* saved on the phone; sent with the registration at the next start */ }
  }

  const switchLang = () => {
    const next = lang === 'en' ? 'ar' : 'en'
    const apply = async () => {
      // Emails and notices of this person follow (the account's language on the server).
      await Promise.allSettled([api('/api/settings/profile', { method: 'PUT', body: { language: next } }), updatePush({ locale: next })])
      await setLang(next)
    }
    if (Platform.OS === 'web') return void apply()
    Alert.alert(t('restart_title'), t('restart_body'), [{ text: t('cancel'), style: 'cancel' }, { text: t('restart'), onPress: () => void apply() }])
  }

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE }}>
        <DeepBg rounded style={{ paddingBottom: 70 }}>
          <SafeAreaView edges={['top']} style={{ paddingHorizontal: 20, paddingTop: 10 }}>
            <T w="bold" size={26} color={C.onDeep} accessibilityRole="header">{t('account')}</T>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 18 }}>
              <LinearGradient colors={[C.tealLight, C.green]} style={{ width: 62, height: 62, borderRadius: 22, padding: 2 }}>
                <View style={{ flex: 1, borderRadius: 20, backgroundColor: C.deep, alignItems: 'center', justifyContent: 'center' }}>
                  <T w="bold" size={24} color={C.green} style={{ lineHeight: 32 }}>{(me?.name || me?.email || '?').charAt(0).toUpperCase()}</T>
                </View>
              </LinearGradient>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="semibold" size={18} color={C.onDeep} numberOfLines={1}>{me?.name || '—'}</T>
                <Ltr size={13} color={C.onDeepMuted} numberOfLines={1}>{me?.email || ''}</Ltr>
              </View>
              <Btn title={t('edit')} variant="glass" size="sm" onPress={() => router.push('/settings/profile')} />
            </View>
          </SafeAreaView>
        </DeepBg>

        <View style={[{ marginTop: -50, marginHorizontal: 16, padding: 16, borderRadius: 24, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }, shadow.card]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <LinearGradient colors={[C.tealLight, C.green]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ height: 26, paddingHorizontal: 10, borderRadius: 13, justifyContent: 'center' }}>
              <T w="bold" size={12} color={C.deep} style={{ lineHeight: 16 }}>{plan.data?.plan?.name || t('plan_free')}</T>
            </LinearGradient>
            <T size={13} color={C.muted} style={{ flex: 1 }} numberOfLines={1}>{renew}</T>
            {/* Plans are bought with the store's billing only: App Store on iOS, Google Play on Android
                (App Store guideline 3.1.1, Google Play Payments policy) — never a web payment link. */}
            <Pressable accessibilityRole="link" onPress={() => router.push('/plans')} hitSlop={8}>
              <T w="semibold" size={13} color={C.chipInk}>{t(plan.data?.plan ? 'manage_plan' : 'upgrade_plan')}</T>
            </Pressable>
          </View>
          {max && stats.data && !stats.data.restricted ? (
            <>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 }}>
                <T size={12.5} color={C.muted}>{t('messages_this_month')}</T>
                <Ltr w="semibold" size={12.5}>{`${fmtNumber(used)} / ${max < 0 ? '∞' : fmtNumber(max)}`}</Ltr>
              </View>
              <View style={{ marginTop: 6, height: 8, borderRadius: 4, backgroundColor: C.lineSoft, overflow: 'hidden' }}>
                <LinearGradient colors={pct > 85 ? [C.warning, C.dangerDot] : [C.teal, C.green]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ width: `${max < 0 ? 0 : pct}%`, height: '100%' }} />
              </View>
            </>
          ) : null}
        </View>

        <View style={{ marginHorizontal: 16 }}>
          {isAdmin ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('admin_panel')} onPress={() => router.push('/admin')} style={[{ marginTop: 14, padding: 14, borderRadius: 22, backgroundColor: C.deep, borderWidth: 1, borderColor: 'rgba(181,156,245,0.35)', flexDirection: 'row', alignItems: 'center', gap: 12 }, shadow.card]}>
              <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: 'rgba(181,156,245,0.18)', alignItems: 'center', justifyContent: 'center' }}><Icon name="shieldCheck" size={22} color={C.violetLight} /></View>
              <View style={{ flex: 1 }}>
                <T w="bold" size={15} color={C.onDeep}>{t('admin_panel')}</T>
                <T size={12.5} color={C.onDeepMuted}>{t('admin_only')}</T>
              </View>
              <Icon name="chevron" size={18} color={C.onDeep} />
            </Pressable>
          ) : null}

          <Pressable accessibilityRole="button" accessibilityLabel={t('contact_support')} onPress={() => router.push('/support')} style={[{ marginTop: 14, borderRadius: 22, overflow: 'hidden' }, shadow.glow]}>
            <LinearGradient colors={[C.teal, C.deep2]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' }}><Icon name="headset" size={22} color="#FFFFFF" /></View>
              <View style={{ flex: 1 }}>
                <T w="bold" size={15} color="#FFFFFF">{t('contact_support')}</T>
                <T size={12.5} color="rgba(255,255,255,0.85)">{t('contact_support_sub')}</T>
              </View>
              <Icon name="chevron" size={18} color="#FFFFFF" />
            </LinearGradient>
          </Pressable>

          <Cols gap={16}>
          <View>
          <MenuSection title={t('section_account')} items={[
            { key: 'profile', icon: 'user', title: t('profile'), onPress: () => router.push('/settings/profile') },
            { key: 'crm', icon: 'grid', tone: 'blue', title: t('home_crm_title'), subtitle: t('account_crm_sub'), onPress: () => router.push('/crm') },
            { key: 'notices', icon: 'bell', tone: 'pink', title: wt('wk_no_title'), onPress: () => router.push('/notifications') },
            { key: 'team', icon: 'users', tone: 'violet', title: t('team'), subtitle: wt('wk_tm_sub'), onPress: () => router.push('/team') },
            { key: 'lang', icon: 'globe', tone: 'warning', title: t('language'), value: t('switch_language'), onPress: switchLang },
          ]} />

          {/* Plans & setup (track M4): plan comparison from the real plan columns, setup wizard, industry templates */}
          <MenuSection title={o('acc_plan_setup')} items={[
            { key: 'plans', icon: 'card', tone: 'success', title: o('pc_title'), subtitle: plan.data?.plan?.name || t('plan_free'), onPress: () => router.push('/setup/plans') },
            { key: 'setup', show: isManager, icon: 'flag', title: o('st_title'), subtitle: o('st_sub'), onPress: () => router.push('/setup') },
            { key: 'templates', show: can({ feature: 'allow_industry_templates' }), icon: 'template', tone: 'violet', title: o('tp_title'), subtitle: o('tp_sub'), onPress: () => router.push('/templates') },
          ]} />

          {/* Field team (crm/field-team): visits that work offline, challenges, business card, warranty, kiosks */}
          <MenuSection title={ft('field_menu')} items={[
            { key: 'visits', show: can({ feature: 'allow_field_map', perm: 'field_team' }), icon: 'flag', title: ft('field_menu'), subtitle: ft('field_menu_sub'), onPress: () => router.push('/visits') },
            { key: 'challenges', show: can({ feature: 'allow_team_challenges', perm: 'field_team' }), icon: 'star', tone: 'warning', title: ft('challenges_menu'), onPress: () => router.push('/challenges') },
            { key: 'card', show: can({ feature: 'allow_business_cards', perm: 'field_team' }), icon: 'card', tone: 'blue', title: o('bc_title'), subtitle: o('bc_menu_sub'), onPress: () => router.push('/card') },
            { key: 'warranty', show: can({ feature: 'allow_warranty_labels', perm: 'field_team' }), icon: 'scan', tone: 'success', title: o('wr_title'), subtitle: o('wr_menu_sub'), onPress: () => router.push('/warranty') },
            { key: 'kiosk', show: can({ feature: 'allow_kiosk', perm: 'field_team' }), icon: 'tablet', tone: 'violet', title: o('ks_title'), onPress: () => router.push('/kiosk') },
          ]} />

          {/* Voice & video, sending quality, support desk results (track M4) */}
          <MenuSection title={o('acc_channels')} items={[
            { key: 'calls', show: can({ feature: 'allow_voice_bot', perm: 'voice_video' }), icon: 'call', tone: 'blue', title: o('calls_title'), subtitle: o('calls_menu_sub'), onPress: () => router.push('/calls') },
            { key: 'videos', show: can({ feature: 'allow_ai_videos', perm: 'voice_video' }), icon: 'video', tone: 'violet', title: o('videos_title'), onPress: () => router.push('/videos') },
            { key: 'health', show: can({ feature: 'allow_number_health', perm: 'send_quality' }), icon: 'pulse', tone: 'success', title: o('nh_title'), subtitle: o('nh_sub'), onPress: () => router.push('/number-health') },
            { key: 'csat', show: can({ feature: 'allow_csat', perm: 'support' }), icon: 'smile', tone: 'warning', title: o('cs_title'), onPress: () => router.push('/support-desk/csat') },
          ]} />

          </View>
          <View>
          <MenuSection title={t('section_security')} items={[
            { key: 'password', icon: 'lock', title: t('change_password'), onPress: () => router.push('/settings/password') },
            { key: 'two-step', icon: 'shieldCheck', tone: 'success', title: t('two_step'), value: twoStep, onPress: () => router.push('/settings/two-step') },
            { key: 'lock', show: Platform.OS !== 'web', icon: 'face', tone: 'violet', title: t('app_lock', { method }), subtitle: t('app_lock_sub', { method }), right: <Toggle value={lock} onChange={v => void toggleLock(v)} label={t('app_lock', { method })} /> },
            { key: 'sessions', icon: 'key', tone: 'warning', title: o('ss_title'), subtitle: o('ss_menu_sub'), onPress: () => router.push('/security/sessions') },
            { key: 'devices', icon: 'devices', tone: 'blue', title: t('devices'), onPress: () => router.push('/settings/devices') },
            { key: 'workspaces', show: showWorkspaces, icon: 'swap', tone: 'violet', title: o('ws_title'), subtitle: o('ws_menu_sub'), onPress: () => router.push('/security/workspaces') },
          ]} />

          {/* Governance (crm/governance): read-only audit trail and privacy; backups and recycle bin for owner / team admins */}
          <MenuSection title={o('acc_governance')} items={[
            { key: 'audit', show: can({ feature: 'allow_audit_log', perm: 'governance' }), icon: 'list', tone: 'violet', title: o('au_title'), subtitle: o('au_sub'), onPress: () => router.push('/audit') },
            { key: 'privacy', show: can({ feature: 'allow_privacy_center', perm: 'governance' }), icon: 'shield', tone: 'success', title: o('pv_title'), subtitle: o('pv_menu_sub'), onPress: () => router.push('/privacy') },
            { key: 'backups', show: isManager && can({ feature: 'allow_backups' }), icon: 'database', tone: 'blue', title: o('bk_title'), onPress: () => router.push('/security/backups') },
            { key: 'bin', show: isManager && can({ feature: 'allow_backups' }), icon: 'restore', tone: 'warning', title: o('rb_title'), subtitle: o('rb_menu_sub'), onPress: () => router.push('/security/recycle-bin') },
          ]} />

          <SectionTitle>{t('section_notifications')}</SectionTitle>
          <Card padded={false} style={{ overflow: 'hidden' }}>
            {perm === 'denied' ? (
              <ListRow icon="alert" iconBg={C.dangerBg} iconColor={C.danger} title={t('notif_off_system')} value={t('open_settings')} onPress={() => void Linking.openSettings()} />
            ) : null}
            <ListRow icon="chat" iconBg={C.pinkBg} iconColor={C.pink} title={t('notif_messages')} right={<Toggle value={prefs.messages} onChange={v => void setPref('messages', v)} label={t('notif_messages')} />} />
            <ListRow icon="unlink" iconBg={C.dangerBg} iconColor={C.danger} title={t('notif_numbers')} right={<Toggle value={prefs.numbers} onChange={v => void setPref('numbers', v)} label={t('notif_numbers')} />} />
            <ListRow icon="trend" title={t('notif_campaigns')} right={<Toggle value={prefs.campaigns} onChange={v => void setPref('campaigns', v)} label={t('notif_campaigns')} />} last />
          </Card>

          <SectionTitle>{t('section_help')}</SectionTitle>
          <Card padded={false} style={{ overflow: 'hidden' }}>
            <ListRow icon="mail" title={t('support_tickets')} onPress={() => router.push('/support')} />
            <ListRow icon="book" iconBg={C.blueBg} iconColor={C.blue} title={t('help_center')} onPress={web('/docs')} />
            <ListRow icon="shield" iconBg={C.successBg} iconColor={C.success} title={t('privacy')} onPress={web('/privacy')} />
            <ListRow icon="doc" iconBg={C.warningBg} iconColor={C.warning} title={t('terms')} onPress={web('/terms')} last />
          </Card>

          </View>
          </Cols>

          <View style={{ marginTop: 18, gap: 10, width: '100%', maxWidth: 520, alignSelf: 'center' }}>
            <Btn title={t('sign_out')} icon="logout" variant="outline" size="md" onPress={confirmSignOut} />
            {!me?.sub_account_of ? <Btn title={t('delete_account')} variant="dangerText" size="md" onPress={() => router.push('/settings/delete')} /> : null}
            <Ltr size={12} color={C.faint} style={{ textAlign: 'center' }}>{`WABEK · ${t('version', { v: Constants.expoConfig?.version || '1.0.0' })}`}</Ltr>
          </View>
        </View>
      </ScrollView>
      <TabBar active="account" />
    </View>
  )
}
