// Landing pages and link-in-bio pages with 30-day stats and a share link (GET /api/landing-pages — allow_landing_pages). Editing stays on the web.
import React, { useState } from 'react'
import { Share, View } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import * as WebBrowser from 'expo-web-browser'
import { useI18n } from '@/i18n'
import { useApi } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { useSalesT, type SalesKey } from '@/i18n/sales'
import { Badge, Card, Empty, IconBtn, Ltr, Segmented, T, useToast } from '@/components/ui'
import { AreaScreen, Note, openWeb } from '@/components/SalesKit'

interface Page { id: string; kind: 'landing' | 'bio'; slug: string; title: string; status: 'draft' | 'published' | 'unpublished'; views: number; clicks: number; leads: number; published_at: string | null }
type Kind = 'all' | 'landing' | 'bio'

export default function LandingPages() {
  const { fmtNumber } = useI18n()
  const st = useSalesT()
  const toast = useToast()
  const [kind, setKind] = useState<Kind>('all')
  const r = useApi<{ pages: Page[]; base_url: string }>('/api/landing-pages')
  const pages = (r.data?.pages || []).filter(p => kind === 'all' || p.kind === kind)
  const urlOf = (p: Page) => `${(r.data?.base_url || '').replace(/\/+$/, '')}/${p.kind === 'bio' ? 'bio' : 'p'}/${p.slug}`

  return (
    <AreaScreen title={st('lp_title')} area={st('lp_title')} loading={r.loading && !r.data} error={!r.data ? r.error : null}
      onRetry={r.reload} refreshing={r.refreshing} onRefresh={r.refresh}>
      <Segmented<Kind> value={kind} onChange={setKind} items={[{ key: 'all', label: st('lp_all') }, { key: 'landing', label: st('lp_landing') }, { key: 'bio', label: st('lp_bio') }]} />
      {pages.length === 0 ? <Empty icon="link" title={st('lp_empty')} /> : pages.map(p => {
        const live = p.status === 'published'
        const conv = p.views ? Math.round((p.leads / p.views) * 1000) / 10 : null
        return (
          <Card key={p.id} style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <T w="bold" size={15} numberOfLines={1}>{p.title}</T>
                <Ltr size={12} color={C.brandInk} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{urlOf(p).replace(/^https?:\/\//, '')}</Ltr>
              </View>
              <Badge tone={live ? 'success' : 'neutral'} dot label={st(`lp_st_${p.status}` as SalesKey)} />
            </View>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              <Badge tone="violet" label={p.kind === 'bio' ? st('lp_bio') : st('lp_landing')} />
              <Badge label={st('lp_views', { n: fmtNumber(p.views || 0) })} />
              <Badge label={st('lp_clicks', { n: fmtNumber(p.clicks || 0) })} />
              <Badge tone="brand" label={st('lp_leads', { n: fmtNumber(p.leads || 0) })} />
              {conv != null ? <Badge label={`${fmtNumber(conv)}%`} /> : null}
            </View>
            {live ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <IconBtn name="send" label={st('lp_share')} size={40} onPress={() => void Share.share({ message: `${p.title}\n${urlOf(p)}` })} />
                <IconBtn name="copy" label={st('lp_copy')} size={40} onPress={() => void Clipboard.setStringAsync(urlOf(p)).then(() => toast(st('lp_copied')))} />
                <IconBtn name="globe" label={st('lp_open')} size={40} onPress={() => void WebBrowser.openBrowserAsync(urlOf(p))} />
              </View>
            ) : null}
          </Card>
        )
      })}
      <Note text={st('lp_edit_web')} action={{ label: st('open_web'), onPress: () => openWeb('/dashboard/landing-pages') }} />
    </AreaScreen>
  )
}
