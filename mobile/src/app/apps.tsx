import React, { useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { Image } from 'expo-image'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useMoney } from '@/lib/money'
import { C } from '@/lib/theme'
import { pickLang } from '@/lib/growth/core'
import type { MktApp, MktInstall } from '@/lib/growth/types'
import { Badge, Btn, Empty, Loader, Ltr, Screen, Segmented, T, TopBar, useToast } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { GateView, SearchBox, useDebounced, usePrompt, useRunner } from '@/components/CrmKit'
import { Guard, Notice, openWeb, useCanEdit } from '@/components/GrowthKit'

interface Answer { apps: MktApp[]; installs: MktInstall[]; installed_app_ids: string[]; limit: number; used: number }

export default function Apps() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_apps')} subtitle={gt('gr_apps_sub')} />
      <Guard feature="allow_marketplace" perm="apps" area={gt('gr_apps')}><Body /></Guard>
    </Screen>
  )
}

function AppIcon({ app }: { app: MktApp }) {
  return app.icon_url ? <Image source={{ uri: app.icon_url }} style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: C.lineSoft }} contentFit="cover" accessibilityIgnoresInvertColors />
    : <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: C.pinkBg, alignItems: 'center', justifyContent: 'center' }}><Icon name="grid" size={20} color={C.pink} /></View>
}

function Body() {
  const { lang, fmtNumber, fmtRelative } = useI18n()
  const gt = useGT()
  const money = useMoney()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const canEdit = useCanEdit('apps')
  const [tab, setTab] = useState<'installed' | 'browse'>('installed')
  const [search, setSearch] = useState('')
  const q = useDebounced(search.trim())
  const d = useApi<Answer>('/api/platform-growth/marketplace/apps', { query: { q } })
  if (d.error && !d.data) return <GateView error={d.error} area={gt('gr_apps')} onRetry={d.reload} />
  const installed = new Set((d.data?.installs || []).map(i => i.app.id))

  const uninstall = async (i: MktInstall) => {
    const r = await ask({ title: gt('gr_m_uninstall_title', { name: i.app.name }), message: gt('gr_m_uninstall_sub'), noInput: true, confirm: gt('gr_m_uninstall'), destructive: true })
    if (r) await run(i.id, () => api(`/api/platform-growth/marketplace/installs/${i.id}`, { method: 'DELETE' }), gt('gr_m_uninstalled'), d.silentReload)
  }
  const header = (
    <View style={{ gap: 12, paddingBottom: 10 }}>
      <View style={{ paddingHorizontal: 16 }}>
        <Segmented value={tab} onChange={setTab} items={[{ key: 'installed', label: gt('gr_m_installed'), badge: d.data?.installs.length ? String(d.data.installs.length) : undefined }, { key: 'browse', label: gt('gr_m_browse') }]} />
      </View>
      {d.data && d.data.limit >= 0 ? <T size={12} color={C.muted} style={{ paddingHorizontal: 18 }}>{gt('gr_m_usage', { n: fmtNumber(d.data.used), max: fmtNumber(d.data.limit) })}</T> : null}
      {tab === 'browse' ? <><Notice tone="info" icon="globe" text={gt('gr_m_install_web')} /><View style={{ paddingHorizontal: 16 }}><SearchBox value={search} onChange={setSearch} placeholder={gt('gr_m_search')} /></View></> : null}
      {d.loading && !d.data ? <Loader /> : null}
    </View>
  )
  const refresh = <RefreshControl refreshing={d.refreshing} onRefresh={d.refresh} tintColor={C.teal} />
  const sep = () => <View style={{ height: 10 }} />

  if (tab === 'installed') return (
    <FlatList data={d.data?.installs || []} keyExtractor={i => i.id} refreshControl={refresh} contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }} ListHeaderComponent={header} ItemSeparatorComponent={sep}
      renderItem={({ item }) => (
        <View style={{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppIcon app={item.app} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="semibold" size={15} numberOfLines={1}>{item.app.name}</T>
              <T size={12} color={C.muted} numberOfLines={1}>{gt('gr_m_installed_when', { when: fmtRelative(item.installed_at) })}</T>
            </View>
            <Badge label={item.status === 'active' ? (item.connected ? gt('gr_m_connected') : gt('gr_m_active')) : gt('gr_m_pending')} tone={item.status === 'active' ? 'success' : 'warning'} dot />
          </View>
          {canEdit ? <Btn title={gt('gr_m_uninstall')} variant="outline" size="sm" loading={busy === item.id} onPress={() => void uninstall(item)} /> : null}
        </View>
      )}
      ListEmptyComponent={d.loading && !d.data ? undefined : <Empty icon="grid" title={gt('gr_m_none')} action={{ label: gt('gr_m_browse'), onPress: () => setTab('browse') }} />} />
  )
  return (
    <FlatList data={d.data?.apps || []} keyExtractor={a => a.id} refreshControl={refresh} contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }} ListHeaderComponent={header} ItemSeparatorComponent={sep}
      renderItem={({ item }) => (
        <View style={{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <AppIcon app={item} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="semibold" size={15} numberOfLines={1}>{item.name}</T>
              <T size={12} color={C.muted} numberOfLines={2}>{pickLang(item.tagline, lang)}</T>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Ltr size={12.5} color={C.warning}>{item.rating_count ? `★ ${fmtNumber(item.rating_avg)} (${fmtNumber(item.rating_count)})` : '☆'}</Ltr>
            <T size={12.5} color={C.muted}>{item.pricing_model === 'free' || !item.price ? gt('gr_m_free') : money(item.price, item.currency)}</T>
            {item.partner_name ? <T size={12.5} color={C.muted} numberOfLines={1}>{gt('gr_m_by', { name: item.partner_name })}</T> : null}
          </View>
          {installed.has(item.id) ? <Badge label={gt('gr_m_installed')} tone="success" dot />
            : canEdit ? <Btn title={gt('gr_m_install')} icon="globe" variant="teal" size="sm" onPress={() => void openWeb('/dashboard/marketplace').then(() => d.silentReload())} /> : null}
        </View>
      )}
      ListEmptyComponent={d.loading && !d.data ? undefined : <Empty icon="search" title={gt('gr_m_no_apps')} />} />
  )
}
