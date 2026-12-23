// AI replies waiting for a person ("ask before reply" mode of the AI agent):
// approve, edit then send, or reject. GET /api/ai-crm/actions, POST /api/ai-crm/actions/review.
import React, { useState } from 'react'
import { Alert, FlatList, Platform, RefreshControl, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n } from '@/i18n'
import { useInboxT, type InboxKey } from '@/i18n/inbox'
import { api, ApiError } from '@/lib/api'
import { useFeatures } from '@/lib/features'
import { useApi, useErrorText } from '@/lib/useApi'
import { chatHref, reviewRuns, type AgentAction, type ReviewRun } from '@/lib/inbox/logic'
import { C } from '@/lib/theme'
import { Avatar, Btn, Empty, Loader, Screen, T, TopBar, useToast } from '@/components/ui'
import { GateView, usePrompt } from '@/components/CrmKit'
import { usePhone } from '@/lib/usePhone'

const KIND_KEY: Record<string, InboxKey> = { book: 'ib_k_book', send_quote: 'ib_k_send_quote', payment_link: 'ib_k_payment_link' }

export default function AiReview() {
  const { t, fmtRelative } = useI18n()
  const ti = useInboxT()
  const toast = useToast()
  const errText = useErrorText()
  const { can, ready } = useFeatures()
  const { who } = usePhone()
  const allowed = !ready || can({ feature: 'allow_ai_agent', perm: 'ai_agent' })
  const r = useApi<{ actions: AgentAction[]; contacts: { id: string; name: string | null; phone: string | null }[]; pending_reviews: number }>(allowed ? '/api/ai-crm/actions' : null, { query: { status: 'pending_review', limit: 100 }, pollMs: 20000 })
  const [busy, setBusy] = useState<string | null>(null)
  const [prompt, ask] = usePrompt()
  const runs = reviewRuns(r.data?.actions || [])
  const contacts = new Map((r.data?.contacts || []).map(c => [c.id, c]))

  const decide = async (run: ReviewRun, decision: 'approve' | 'reject', reply?: string) => {
    setBusy(`${run.runId}:${decision}`)
    try {
      await api('/api/ai-crm/actions/review', { method: 'POST', body: { run_id: run.runId, decision, ...(reply !== undefined ? { reply } : {}) } })
      toast(ti(decision === 'approve' ? 'ib_review_sent' : 'ib_review_rejected'))
      r.setData(d => (d ? { ...d, actions: d.actions.filter(a => a.run_id !== run.runId), pending_reviews: Math.max(0, (d.pending_reviews || 1) - 1) } : d))
    } catch (e) {
      const code = e instanceof ApiError ? e.code : ''
      toast(code === 'expired' ? ti('ib_review_expired') : code === 'already_decided' || code === 'not_found' ? ti('ib_review_decided') : code === 'gone' ? ti('ib_review_gone')
        : code === 'reply_limit' ? ti('ib_review_limit') : code === 'send_failed' ? ti('ib_review_not_sent') : errText(e), 'error')
      void r.silentReload()
    } finally {
      setBusy(null)
    }
  }

  const edit = async (run: ReviewRun) => {
    const v = await ask({ title: ti('ib_review_edit'), initial: run.reply, multiline: true, required: true, confirm: ti('ib_review_send_edit') })
    if (v) await decide(run, 'approve', v.text)
  }

  const reject = (run: ReviewRun) => {
    if (Platform.OS === 'web') { void decide(run, 'reject'); return }
    Alert.alert(ti('ib_review_reject'), ti('ib_review_reject_q'), [
      { text: t('cancel'), style: 'cancel' },
      { text: ti('ib_review_reject'), style: 'destructive', onPress: () => void decide(run, 'reject') },
    ])
  }

  return (
    <Screen>
      <TopBar title={ti('ib_review_title')} subtitle={runs.length ? ti('ib_review_n', { n: runs.length }) : ti('ib_review_sub')} />
      {!allowed ? <GateView error={new ApiError(403, 'plan', { code: can({ feature: 'allow_ai_agent' }) ? 'member_forbidden' : 'plan_feature' })} area={ti('ib_review_title')} />
        : r.loading && !r.data ? <Loader />
          : r.error && !r.data ? <GateView error={r.error} area={ti('ib_review_title')} onRetry={r.reload} />
            : (
              <FlatList
                data={runs}
                keyExtractor={x => x.runId}
                contentContainerStyle={{ padding: 16, gap: 12, flexGrow: 1 }}
                refreshControl={<RefreshControl refreshing={r.refreshing} onRefresh={r.refresh} tintColor={C.teal} />}
                ListEmptyComponent={<Empty icon="sparkle" title={ti('ib_review_empty')} subtitle={ti('ib_review_empty_sub')} />}
                renderItem={({ item }) => {
                  const c = item.contactId ? contacts.get(item.contactId) : null
                  const name = who(c?.name, c?.phone)
                  const extra = item.actions.map(k => ti(KIND_KEY[k] || 'ib_k_other'))
                  return (
                    <View style={{ padding: 14, borderRadius: 20, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, gap: 10 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Avatar name={name} size={38} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <T w="semibold" size={14.5} numberOfLines={1}>{name}</T>
                          <T size={11.5} color={item.expired ? C.danger : C.muted}>{item.expired ? ti('ib_review_expired') : fmtRelative(item.createdAt)}</T>
                        </View>
                        {item.contactId ? <Btn title={ti('ib_open_chat')} size="sm" variant="ghost" onPress={() => router.push(chatHref('', item.contactId as string) as never)} /> : null}
                      </View>
                      <View style={{ padding: 12, borderRadius: 14, backgroundColor: C.chip }}>
                        <T size={14} selectable>{item.reply}</T>
                      </View>
                      {extra.length ? <T size={12} color={C.warning}>{ti('ib_review_actions', { list: Array.from(new Set(extra)).join(', ') })}</T> : null}
                      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        <Btn title={ti('ib_review_approve')} icon="check" size="sm" variant="teal" disabled={item.expired || !item.reply} loading={busy === `${item.runId}:approve`} onPress={() => void decide(item, 'approve')} style={{ flexGrow: 1 }} />
                        <Btn title={ti('ib_review_edit')} size="sm" variant="outline" disabled={item.expired} onPress={() => void edit(item)} style={{ flexGrow: 1 }} />
                        <Btn title={ti('ib_review_reject')} size="sm" variant="dangerText" loading={busy === `${item.runId}:reject`} onPress={() => reject(item)} style={{ flexGrow: 1 }} />
                      </View>
                    </View>
                  )
                }}
              />
            )}
      {prompt}
    </Screen>
  )
}
