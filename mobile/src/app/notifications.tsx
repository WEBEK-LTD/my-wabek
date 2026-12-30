// The person's notifications (the bell of the web): everything the account was told,
// also what came while the phone was off. GET / PUT / DELETE /api/notifications.
import React, { useState } from 'react'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useWT, type WorkKey } from '@/i18n/work'
import { api } from '@/lib/api'
import { useMorePages } from '@/lib/paged'
import { useApi } from '@/lib/useApi'
import { byDay, daysAgo, noticeTarget, NOTICE_FILTERS, type Notice, type NoticeFilter, type NoticeType } from '@/lib/work/core'
import { C } from '@/lib/theme'
import { Btn, Chips, Empty, IconBtn, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, usePrompt, useRunner } from '@/components/CrmKit'
import { openWeb } from '@/components/GrowthKit'
import { Icon, type IconName } from '@/components/Icon'
import { showOptions } from '@/components/OptionsSheet'

interface Answer { notifications: Notice[]; unread_count: number; next_before: string | null }

const LOOK: Record<NoticeType, [IconName, string, string]> = {
  info: ['bell', C.blueBg, C.blue], system: ['bell', C.blueBg, C.blue], message: ['chat', C.pinkBg, C.pink], campaign: ['send', C.chip, C.chipInk],
  success: ['checkCircle', C.successBg, C.success], warning: ['alert', C.warningBg, C.warning], error: ['alert', C.dangerBg, C.danger],
}

export default function Notifications() {
  const { t, lang, fmtDate, fmtNumber, fmtTime } = useI18n()
  const wt = useWT()
  const toast = useToast()
  const { run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const [filter, setFilter] = useState<NoticeFilter>('all')
  const query = { limit: 30, lang, ...(filter === 'unread' ? { unread: 1 } : filter === 'all' ? {} : { type: filter }) }
  const d = useApi<Answer>('/api/notifications', { query, pollMs: 60000 })
  const more = useMorePages<Answer>(JSON.stringify(query), d.data, last => (last.next_before ? api<Answer>('/api/notifications', { query: { ...query, before: last.next_before } }) : null))
  const seen = new Set<string>()
  const rows = more.all.flatMap(a => a.notifications).filter(n => !seen.has(n.id) && !!seen.add(n.id))
  const unread = d.data?.unread_count || 0
  /** Read here already, before the server's next answer. */
  const [readIds, setReadIds] = useState<Set<string>>(new Set())
  const isNew = (n: Notice) => !n.is_read && !readIds.has(n.id)
  const next = more.all[more.all.length - 1]?.next_before

  const open = (n: Notice) => {
    if (isNew(n)) {
      setReadIds(s => new Set(s).add(n.id))
      void api('/api/notifications', { method: 'PUT', body: { id: n.id } }).then(d.silentReload, () => undefined)
    }
    const to = noticeTarget(n)
    if (to && 'screen' in to) router.push(to.screen as '/inbox')
    else if (to) void openWeb(to.web)
  }
  const markAll = () => void run('read', () => api('/api/notifications', { method: 'PUT', body: {} }), wt('wk_no_marked'), () => { more.reset(); void d.silentReload() })
  const removeAll = async () => {
    if (!(await ask({ title: wt('wk_no_delete_all_title'), message: wt('wk_no_delete_all_sub'), noInput: true, confirm: wt('wk_no_delete_all'), destructive: true }))) return
    await run('all', () => api('/api/notifications', { method: 'DELETE', body: { all: true } }), wt('wk_no_deleted'), () => { more.reset(); void d.silentReload() })
  }
  const remove = (n: Notice) => showOptions(n.text?.title || n.title || wt('wk_no_title'), [
    { label: wt('wk_no_delete'), destructive: true, run: () => void run(n.id, () => api('/api/notifications', { method: 'DELETE', body: { id: n.id } }), wt('wk_no_deleted'), () => { more.reset(); void d.silentReload() }) },
  ], t('cancel'))
  const menu = () => showOptions(wt('wk_no_title'), [
    ...(unread ? [{ label: wt('wk_no_mark_all'), run: markAll }] : []),
    { label: wt('wk_no_delete_all'), destructive: true, run: () => void removeAll() },
  ], t('cancel'))
  const dayName = (iso: string) => { const n = daysAgo(iso); return n === 0 ? wt('wk_no_today') : n === 1 ? wt('wk_no_yesterday') : fmtDate(iso) }

  return (
    <Screen>
      <TopBar title={wt('wk_no_title')} subtitle={d.data ? (unread ? wt('wk_no_unread_n', { n: fmtNumber(unread) }) : wt('wk_no_all_read')) : undefined}
        right={rows.length ? <IconBtn name="more" label={wt('wk_no_options')} size={40} onPress={menu} /> : undefined} />
      <Chips items={NOTICE_FILTERS.map(f => ({ key: f, label: wt(`wk_no_f_${f}` as WorkKey), count: f === 'unread' ? unread : undefined }))} value={filter} onChange={setFilter} />
      {d.error && !d.data ? <GateView error={d.error} area={wt('wk_no_title')} onRetry={d.reload} /> : d.loading && !d.data ? <Loader /> : (
        <FlatList
          data={byDay(rows)}
          keyExtractor={x => ('row' in x ? x.row.id : `day-${x.day}`)}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={d.refreshing} onRefresh={() => { more.reset(); void d.refresh() }} tintColor={C.teal} />}
          onEndReachedThreshold={0.4}
          onEndReached={() => void more.loadMore()}
          renderItem={({ item: x }) => ('row' in x
            ? <Row n={x.row} fresh={isNew(x.row)} time={fmtTime(x.row.created_at)} newLabel={wt('wk_no_new')} deleteLabel={wt('wk_no_delete')} onPress={() => open(x.row)} onLongPress={() => remove(x.row)} />
            : <T w="semibold" size={12.5} color={C.muted} style={{ marginTop: 14, marginBottom: 8, paddingHorizontal: 4 }} accessibilityRole="header">{dayName(x.day)}</T>)}
          ListEmptyComponent={<Empty icon="bell" title={wt(filter === 'all' ? 'wk_no_empty' : 'wk_no_empty_filter')} subtitle={filter === 'all' ? wt('wk_no_empty_sub') : undefined} />}
          ListFooterComponent={next ? <Btn title={wt('wk_no_more')} variant="outline" size="sm" style={{ marginTop: 12, alignSelf: 'center' }} loading={more.loading} onPress={() => void more.loadMore()} /> : undefined}
        />
      )}
      {prompt}
    </Screen>
  )
}

function Row({ n, fresh, time, newLabel, deleteLabel, onPress, onLongPress }: { n: Notice; fresh: boolean; time: string; newLabel: string; deleteLabel: string; onPress: () => void; onLongPress: () => void }) {
  const [icon, bg, fg] = LOOK[n.link?.startsWith('/dashboard/campaigns') && n.type !== 'warning' && n.type !== 'error' ? 'campaign' : n.type] || LOOK.info
  const title = n.text?.title || n.title || '', body = n.text?.body || n.body || ''
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={[fresh ? newLabel : '', title, body, time].filter(Boolean).join(', ')} onPress={onPress} onLongPress={onLongPress}
      accessibilityActions={[{ name: 'delete', label: deleteLabel }]} onAccessibilityAction={onLongPress}
      style={({ pressed }) => [{ flexDirection: 'row', gap: 12, padding: 13, marginBottom: 8, borderRadius: 18, backgroundColor: fresh ? C.surface : 'transparent', borderWidth: 1, borderColor: fresh ? C.line : C.lineSoft }, pressed && { opacity: 0.7 }]}>
      <View style={{ width: 38, height: 38, borderRadius: 13, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={18} color={fg} /></View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1 }}><T w={fresh ? 'semibold' : 'medium'} size={14} numberOfLines={2} style={{ alignSelf: 'flex-start' }}>{title}</T></View>
          {fresh ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: C.teal }} /> : null}
        </View>
        {body ? <T size={13} color={C.muted} numberOfLines={4} style={{ alignSelf: 'flex-start' }}>{body}</T> : null}
        <T size={11.5} color={C.muted}>{time}</T>
      </View>
    </Pressable>
  )
}
