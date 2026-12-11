import React, { useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, TextInput, View } from 'react-native'
import { useI18n } from '@/i18n'
import { useGT } from '@/i18n/growth'
import { api } from '@/lib/api'
import { usePaged } from '@/lib/paged'
import { C, F } from '@/lib/theme'
import { REPLY_MAX, REVIEW_FILTERS, fillReplyTemplate, stars, type ReviewFilter } from '@/lib/growth/core'
import type { GoogleReview, ReviewConnection, ReviewStats } from '@/lib/growth/types'
import { Avatar, Badge, Btn, Chips, Empty, Loader, Ltr, Screen, T, Toggle, TopBar, useToast } from '@/components/ui'
import { GateView, usePrompt, useRunner } from '@/components/CrmKit'
import { Guard, Notice, OptionChips, Panel, Sheet, Tiles, openWeb, useCanEdit } from '@/components/GrowthKit'

interface Answer {
  total?: number; configured: boolean; connection: (ReviewConnection & { location_title: string | null }) | null; stats: ReviewStats | null
  reviews: GoogleReview[]; has_more: boolean; templates: { id: string; name: string; body: string }[]
}

export default function Reviews() {
  const gt = useGT()
  return (
    <Screen>
      <TopBar title={gt('gr_reviews')} subtitle={gt('gr_reviews_sub')} />
      <Guard feature="allow_google_reviews" perm="channels" area={gt('gr_reviews')}><Body /></Guard>
    </Screen>
  )
}

function Body() {
  const { t, fmtNumber } = useI18n()
  const gt = useGT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const canEdit = useCanEdit('channels')
  const [filter, setFilter] = useState<ReviewFilter>('all')
  const [replying, setReplying] = useState<GoogleReview | null>(null)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const list = usePaged<Answer, GoogleReview>('/api/google-reviews', { filter }, { pick: r => r.reviews, style: 'page1', size: 25 })
  const conn = list.data?.connection
  const s = list.data?.stats

  if (list.error && !list.data) return <GateView error={list.error} area={gt('gr_reviews')} onRetry={list.reload} />
  if (list.data && !conn) return <Empty icon="star" title={gt('gr_rv_connect')} subtitle={gt('gr_rv_connect_sub')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/google-reviews') }} />

  const saveSetting = (patch: Record<string, unknown>) => run('settings', () => api('/api/google-reviews', { method: 'PUT', body: patch }), gt('gr_saved'), list.silentReload)

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={list.items}
        keyExtractor={r => r.id}
        contentContainerStyle={{ paddingBottom: 40, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => void list.loadMore()}
        ListHeaderComponent={
          <View style={{ gap: 12, paddingBottom: 10 }}>
            {s ? <Tiles items={[
              { label: gt('gr_rv_average'), value: s.average === null ? '—' : `${fmtNumber(s.average)} ★`, tone: 'brand' },
              { label: gt('gr_rv_unanswered'), value: fmtNumber(s.unanswered), tone: s.unanswered ? 'warning' : 'ink' },
              { label: gt('gr_rv_response_rate'), value: s.responseRate === null ? '—' : `${fmtNumber(s.responseRate)}%`, tone: 'success' },
            ]} /> : null}
            {conn?.last_sync_error ? <Notice tone="danger" text={gt('gr_rv_sync_error')} action={{ label: gt('gr_open_web'), onPress: () => void openWeb('/dashboard/google-reviews') }} /> : null}
            {conn ? (
              <Pressable accessibilityRole="button" accessibilityLabel={gt('gr_rv_alerts')} onPress={() => setAlertsOpen(true)}
                style={{ marginHorizontal: 16, minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, borderRadius: 16, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }}>
                <T w="medium" size={14} style={{ flex: 1 }} numberOfLines={1}>{conn.location_title || gt('gr_reviews')}</T>
                <Badge label={conn.alerts_enabled ? gt('gr_rv_alerts_on') : gt('gr_rv_alerts_off')} tone={conn.alerts_enabled ? 'success' : 'neutral'} dot />
              </Pressable>
            ) : null}
            <Chips<ReviewFilter> value={filter} onChange={setFilter} items={REVIEW_FILTERS.map(f => ({ key: f, label: f === 'all' ? t('cx_all') : f === 'unanswered' ? gt('gr_rv_unanswered') : gt('gr_rv_negative'), count: f === 'unanswered' ? s?.unanswered : f === 'negative' ? s?.negative : undefined }))} />
            {list.loading && !list.data ? <Loader /> : null}
          </View>
        }
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        renderItem={({ item }) => <ReviewCard r={item} threshold={conn?.negative_threshold || 2} onReply={canEdit ? () => setReplying(item) : undefined} />}
        ListFooterComponent={list.loadingMore ? <ActivityIndicator color={C.teal} style={{ marginTop: 12 }} /> : undefined}
        ListEmptyComponent={list.loading && !list.data ? undefined : <Empty icon="star" title={filter === 'unanswered' ? gt('gr_rv_all_answered') : gt('gr_rv_empty')} />}
      />
      <ReplySheet review={replying} business={conn?.location_title || ''} templates={list.data?.templates || []} onClose={() => setReplying(null)} onDone={list.silentReload} />
      <Sheet visible={alertsOpen} title={gt('gr_rv_alerts')} onClose={() => setAlertsOpen(false)}>
        {conn ? (
          <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1 }}><T w="medium" size={14}>{gt('gr_rv_alerts_toggle')}</T><T size={12} color={C.muted}>{gt('gr_rv_alerts_toggle_sub')}</T></View>
              <Toggle value={conn.alerts_enabled} label={gt('gr_rv_alerts_toggle')} disabled={!canEdit || busy === 'settings'} onChange={v => void saveSetting({ alerts_enabled: v })} />
            </View>
            <View style={{ gap: 8 }}>
              <T w="medium" size={14}>{gt('gr_rv_threshold')}</T>
              <OptionChips<string> value={String(conn.negative_threshold)} onChange={k => canEdit && void saveSetting({ negative_threshold: Number(k) })}
                items={['1', '2', '3'].map(k => ({ key: k, label: gt('gr_rv_threshold_n', { n: k }) }))} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1 }}><T w="medium" size={14}>{gt('gr_rv_auto_ticket')}</T><T size={12} color={C.muted}>{gt('gr_rv_auto_ticket_sub')}</T></View>
              <Toggle value={conn.auto_ticket} label={gt('gr_rv_auto_ticket')} disabled={!canEdit || busy === 'settings'} onChange={v => void saveSetting({ auto_ticket: v })} />
            </View>
          </ScrollView>
        ) : null}
      </Sheet>
    </View>
  )
}

function ReviewCard({ r, threshold, onReply }: { r: GoogleReview; threshold: number; onReply?: () => void }) {
  const { fmtRelative } = useI18n()
  const gt = useGT()
  const negative = (r.star || 0) > 0 && (r.star || 0) <= threshold
  const who = r.is_anonymous || !r.reviewer_name ? gt('gr_rv_anonymous') : r.reviewer_name
  return (
    <View style={{ marginHorizontal: 16, padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: negative && !r.reply ? '#F2C6BF' : C.line, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Avatar name={who} size={36} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <T w="semibold" size={14.5} numberOfLines={1}>{who}</T>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ltr size={13} color={negative ? C.danger : C.warning} accessibilityLabel={gt('gr_rv_stars', { n: r.star || 0 })}>{stars(r.star)}</Ltr>
            <T size={11.5} color={C.muted}>{fmtRelative(r.review_created_at)}</T>
          </View>
        </View>
        {r.ticket_number ? <Badge label={`#${r.ticket_number}`} tone="violet" /> : null}
      </View>
      {r.comment ? <T size={13.5} selectable>{r.comment}</T> : <T size={13} color={C.muted}>{gt('gr_rv_no_comment')}</T>}
      {r.reply ? (
        <View style={{ padding: 10, borderRadius: 14, backgroundColor: C.chip, gap: 2 }}>
          <T w="semibold" size={12} color={C.chipInk}>{gt('gr_rv_your_reply')}</T>
          <T size={13} color={C.chipInk}>{r.reply}</T>
        </View>
      ) : null}
      {onReply ? <Btn title={r.reply ? gt('gr_rv_edit_reply') : gt('gr_rv_reply')} icon="chat" variant={r.reply ? 'outline' : 'teal'} size="sm" onPress={onReply} /> : null}
    </View>
  )
}

function ReplySheet({ review, business, templates, onClose, onDone }: { review: GoogleReview | null; business: string; templates: { id: string; name: string; body: string }[]; onClose: () => void; onDone: () => void }) {
  const { isRTL } = useI18n()
  const gt = useGT()
  const toast = useToast()
  const { busy, run } = useRunner(toast)
  const [prompt, ask] = usePrompt()
  const [text, setText] = useState('')
  useEffect(() => { if (review) setText(review.reply || '') }, [review])
  if (!review) return null
  const send = async () => {
    const ok = await run('reply', () => api('/api/google-reviews/reply', { method: 'POST', body: { id: review.id, comment: text.trim() } }), gt('gr_rv_replied'), onDone)
    if (ok) onClose()
  }
  const remove = async () => {
    const r = await ask({ title: gt('gr_rv_delete_reply'), noInput: true, confirm: gt('gr_delete'), destructive: true })
    if (!r) return
    const ok = await run('delete', () => api('/api/google-reviews/reply', { method: 'DELETE', query: { id: review.id } }), gt('gr_deleted'), onDone)
    if (ok) onClose()
  }
  return (
    <Sheet visible={!!review} title={gt('gr_rv_reply_to', { name: review.reviewer_name || gt('gr_rv_anonymous') })} onClose={onClose}>
      {templates.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {templates.map(tp => (
            <Pressable key={tp.id} accessibilityRole="button" accessibilityLabel={tp.name} onPress={() => setText(fillReplyTemplate(tp.body, review.reviewer_name, business))}
              style={{ height: 36, paddingHorizontal: 12, borderRadius: 12, justifyContent: 'center', backgroundColor: C.chip }}>
              <T w="medium" size={12.5} color={C.chipInk}>{tp.name}</T>
            </Pressable>
          ))}
        </ScrollView>
      ) : null}
      <TextInput value={text} onChangeText={setText} multiline maxLength={REPLY_MAX} placeholder={gt('gr_rv_reply_ph')} placeholderTextColor="#8AA0A2" accessibilityLabel={gt('gr_rv_reply')}
        style={{ minHeight: 120, maxHeight: 240, borderRadius: 14, borderWidth: 1.5, borderColor: C.lineStrong, backgroundColor: C.surface2, padding: 12, fontFamily: F.regular, fontSize: 15, color: C.ink, textAlignVertical: 'top', writingDirection: isRTL ? 'rtl' : 'ltr', textAlign: isRTL ? 'right' : 'left' }} />
      <T size={11.5} color={C.muted}>{gt('gr_rv_public_note')}</T>
      <View style={{ flexDirection: 'row', gap: 10, paddingBottom: 12 }}>
        {review.reply ? <Btn title={gt('gr_delete')} variant="outline" size="md" style={{ flex: 1 }} loading={busy === 'delete'} onPress={() => void remove()} /> : null}
        <Btn title={gt('gr_rv_publish')} icon="send" variant="teal" size="md" style={{ flex: 1.5 }} disabled={!text.trim()} loading={busy === 'reply'} onPress={() => void send()} />
      </View>
      {prompt}
    </Sheet>
  )
}
