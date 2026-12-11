// My business card: the QR to show a customer, share the card or vCard link, and how it performs (field team).
import React, { useState } from 'react'
import { RefreshControl, ScrollView, Share, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useOpsT } from '@/i18n/ops'
import { api, API_URL } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useApi } from '@/lib/useApi'
import type { BusinessCard, CardsAnswer } from '@/lib/ops/types'
import { C, shadow } from '@/lib/theme'
import { Avatar, Badge, Btn, Card, Chips, Empty, Loader, Ltr, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, Stat, useRunner } from '@/components/CrmKit'
import { Guard } from '@/components/ops/OpsKit'
import { QrCode } from '@/components/ops/QrCode'

type Days = '7' | '30' | '90'

export default function MyCard() {
  const o = useOpsT()
  return (
    <Screen>
      <TopBar title={o('bc_title')} subtitle={o('bc_sub')} />
      <Guard feature="allow_business_cards" perm="field_team" area={o('bc_title')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const o = useOpsT()
  const { fmtNumber } = useI18n()
  const { me } = useAuth()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [days, setDays] = useState<Days>('30')
  const [qr, setQr] = useState<'card' | 'vcard'>('card')
  const q = useApi<CardsAnswer>('/api/field/cards', { query: { days } })
  if (q.loading && !q.data) return <Loader />
  if (!q.data) return <GateView error={q.error} area={o('bc_title')} onRetry={q.reload} />
  const card: BusinessCard | undefined = q.data.cards.find(c => c.member_id === q.data!.me)

  if (!card) {
    const create = () => run('create', () => api('/api/field/cards', { method: 'POST', body: { member_id: q.data!.me, full_name: me?.name || me?.email || '' } }), o('bc_created'), q.silentReload)
    return <Empty icon="card" title={o('bc_none')} subtitle={o('bc_none_sub')} action={{ label: busy === 'create' ? o('ops_loading_more') : o('bc_create'), onPress: () => void create() }} />
  }

  const vcard = `${API_URL}/api/public/cards/${card.slug}/vcard`
  const link = qr === 'card' ? card.url : vcard
  const share = async () => {
    try { await Share.share({ message: o('bc_share_text', { name: card.full_name, url: card.url }), url: card.url }) } catch { /* closed */ }
    void api(`/api/public/cards/${card.slug}/event`, { method: 'POST', auth: false, body: { kind: 'share' } }).catch(() => undefined)
  }
  const copy = async (v: string) => { await Clipboard.setStringAsync(v); toast(o('bc_copied')) }
  const s = card.stats

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={C.teal} />}>
      <View style={[{ borderRadius: 26, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }, shadow.card]}>
        <View style={{ height: 8, backgroundColor: card.theme_color || C.teal }} />
        <View style={{ padding: 18, alignItems: 'center', gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, alignSelf: 'stretch' }}>
            <Avatar name={card.full_name} size={48} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <T w="bold" size={17} numberOfLines={1}>{card.full_name}</T>
              <T size={12.5} color={C.muted} numberOfLines={1}>{[card.job_title, card.company].filter(Boolean).join(' · ')}</T>
            </View>
            {!card.is_active ? <Badge label={o('bc_off')} tone="warning" /> : null}
          </View>
          <View style={{ padding: 10, borderRadius: 18, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: C.lineSoft }}>
            <QrCode value={link} size={210} label={o(qr === 'card' ? 'bc_qr_card' : 'bc_qr_vcard')} />
          </View>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {(['card', 'vcard'] as const).map(k => (
              <Btn key={k} title={o(k === 'card' ? 'bc_qr_card' : 'bc_qr_vcard')} size="sm" variant={qr === k ? 'dark' : 'outline'} onPress={() => setQr(k)} />
            ))}
          </View>
          <Ltr size={12} color={C.muted} numberOfLines={1} selectable>{link.replace(/^https?:\/\//, '')}</Ltr>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Btn title={o('bc_share')} icon="send" variant="teal" size="md" style={{ flex: 1 }} onPress={() => void share()} />
        <Btn title={o('bc_copy')} icon="copy" variant="outline" size="md" style={{ flex: 1 }} onPress={() => void copy(link)} />
      </View>
      <Btn title={o('bc_open')} icon="eye" variant="ghost" size="sm" onPress={() => void WebBrowser.openBrowserAsync(card.url)} />

      <View style={{ marginHorizontal: -16 }}>
        <Chips items={(['7', '30', '90'] as Days[]).map(k => ({ key: k, label: o('bc_days', { n: k }) }))} value={days} onChange={setDays} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Stat value={fmtNumber(s.views)} label={o('bc_views')} />
        <Stat value={fmtNumber(s.saves)} label={o('bc_saves')} tone="brand" />
        <Stat value={fmtNumber(s.leads_period)} label={o('bc_leads')} tone="success" />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Stat value={fmtNumber(s.whatsapp)} label={o('bc_whatsapp')} />
        <Stat value={fmtNumber(s.calls)} label={o('bc_calls')} />
        <Stat value={fmtNumber(s.conversations)} label={o('bc_chats')} />
      </View>
      <Card><T size={12.5} color={C.muted}>{o('bc_edit_hint')}</T></Card>
    </ScrollView>
  )
}
