// Photo-match suggestions: customer photos matched to products; send the product cards.
// GET /api/crm/insights/photos?status=matched; POST /api/crm/insights/photos/:id/send {product_ids} (allow_photo_reco).
import React, { useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, View } from 'react-native'
import { Image } from 'expo-image'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { usePaged } from '@/lib/paged'
import { useMoney } from '@/lib/money'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Badge, Btn, Card, Chips, Empty, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, useRunner } from '@/components/CrmKit'
import { Icon } from '@/components/Icon'
import { usePhone } from '@/lib/usePhone'

interface Photo {
  id: string; contact_id: string | null; phone: string | null; media_url: string | null; status: string; description: string | null
  matches: { product_id: string; score: number }[] | null; products?: Record<string, Product>; replied_at: string | null; created_at: string; contact: { name: string | null; phone: string } | null
}
interface Product { id: string; name: string; price: number | null; currency: string | null; image_url: string | null }
type Status = 'matched' | 'no_match' | 'failed'

export default function Photos() {
  const { fmtRelative, fmtNumber } = useI18n()
  const st = useSalesT()
  const { who: nameOf } = usePhone()
  const money = useMoney()
  const toast = useToast()
  const { can } = useFeatures()
  const { run, busy } = useRunner(toast)
  const [status, setStatus] = useState<Status>('matched')
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const list = usePaged<{ photos: Photo[]; products: Record<string, Product>; total: number }, Photo>('/api/crm/insights/photos', { status },
    { pick: r => r.photos.map(ph => ({ ...ph, products: r.products || {} })), style: 'page1', size: 20 })
  const canSend = can({ feature: 'allow_photo_reco', perm: 'insights', need: 'edit' })

  const toggle = (photo: string, prod: string) => setPicked(p => {
    const cur = p[photo] ?? []
    return { ...p, [photo]: cur.includes(prod) ? cur.filter(x => x !== prod) : [...cur, prod].slice(0, 5) }
  })
  const send = (ph: Photo, ids: string[]) => void run(ph.id, () => api(`/api/crm/insights/photos/${ph.id}/send`, { method: 'POST', body: { product_ids: ids } }), st('ph_sent'), list.silentReload)

  return (
    <Screen>
      <TopBar title={st('in_photos')} />
      <View style={{ paddingBottom: 8 }}>
        <Chips<Status> value={status} onChange={setStatus} items={(['matched', 'no_match', 'failed'] as Status[]).map(k => ({ key: k, label: st(`ph_st_${k}` as SalesKey) }))} />
      </View>
      {list.loading && !list.data ? <Loader /> : list.error && !list.data ? <GateView error={list.error} area={st('in_photos')} onRetry={list.reload} /> : (
        <FlatList data={list.items} keyExtractor={x => x.id} contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 48, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          onEndReached={() => void list.loadMore()} onEndReachedThreshold={0.4}
          ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} /> : undefined}
          ListEmptyComponent={<Empty icon="image" title={st('ph_empty')} />}
          renderItem={({ item: ph }) => {
            const products = ph.products || {}
            const matches = (ph.matches || []).filter(m => products[m.product_id]).slice(0, 5)
            const sel = picked[ph.id] ?? matches.slice(0, 1).map(m => m.product_id)
            const who = nameOf(ph.contact?.name, ph.contact?.phone || ph.phone)
            return (
              <Card style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  {ph.media_url ? <Image source={{ uri: ph.media_url }} style={{ width: 84, height: 84, borderRadius: 14, backgroundColor: C.lineSoft }} contentFit="cover" accessibilityLabel={ph.description || st('in_photos')} />
                    : <View style={{ width: 84, height: 84, borderRadius: 14, backgroundColor: C.lineSoft, alignItems: 'center', justifyContent: 'center' }}><Icon name="image" size={24} color={C.faint} /></View>}
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <T w="semibold" size={14.5} numberOfLines={1}>{who}</T>
                    <T size={12} color={C.muted}>{fmtRelative(ph.created_at)}</T>
                    {ph.description ? <T size={12.5} numberOfLines={3}>{ph.description}</T> : null}
                    {ph.replied_at ? <Badge tone="success" label={st('ph_replied')} /> : null}
                  </View>
                </View>
                {matches.map(m => {
                  const p = products[m.product_id]
                  const on = sel.includes(m.product_id)
                  return (
                    <Pressable key={m.product_id} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={p.name} disabled={!canSend}
                      onPress={() => toggle(ph.id, m.product_id)}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 14, borderWidth: 1.5, borderColor: on ? C.teal : C.line, minHeight: 56 }}>
                      {p.image_url ? <Image source={{ uri: p.image_url }} style={{ width: 40, height: 40, borderRadius: 10 }} contentFit="cover" /> : <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: C.lineSoft }} />}
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <T w="medium" size={13.5} numberOfLines={1}>{p.name}</T>
                        <T size={12} color={C.muted}>{[p.price != null ? money(p.price, p.currency) : '', st('ph_match', { n: fmtNumber(Math.round(m.score)) })].filter(Boolean).join(' · ')}</T>
                      </View>
                      <Icon name={on ? 'checkCircle' : 'plus'} size={20} color={on ? C.teal : C.faint} />
                    </Pressable>
                  )
                })}
                {canSend && matches.length ? <Btn title={st('ph_send', { n: fmtNumber(sel.length) })} icon="send" size="md" variant="teal" disabled={!sel.length} loading={busy === ph.id} onPress={() => send(ph, sel)} /> : null}
              </Card>
            )
          }} />
      )}
    </Screen>
  )
}
