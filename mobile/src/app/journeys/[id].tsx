// One journey: totals, pause / resume, a read-only map (vertical step list with per-step stats) and its enrolments.
// GET /api/journeys/:id, /api/journeys/:id/stats, /api/journeys/:id/enrolments?status=; POST /api/journeys/:id/status.
import React, { useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useI18n } from '@/i18n'
import { api } from '@/lib/api'
import { useApi } from '@/lib/useApi'
import { useMorePages } from '@/lib/paged'
import { useFeatures } from '@/lib/features'
import { C } from '@/lib/theme'
import { journeySteps, type JEdge, type JNode } from '@/lib/sales/logic'
import { hasSalesKey, useSalesT, type SalesKey } from '@/i18n/sales'
import { Avatar, Badge, Btn, Card, Chips, Ltr, Segmented, T, useToast } from '@/components/ui'
import { SearchBox, useDebounced, useRunner } from '@/components/CrmKit'
import { MoreButton } from '@/components/ops/OpsKit'
import { Icon, type IconName } from '@/components/Icon'
import { AreaScreen, Grid, Kpi, Note } from '@/components/SalesKit'
import { usePhone } from '@/lib/usePhone'

interface Journey { id: string; name: string; description: string | null; status: 'draft' | 'active' | 'paused' | 'archived'; published_version: number | null; draft_graph: { nodes: JNode[]; edges: JEdge[] } | null; published_graph?: { nodes: JNode[]; edges: JEdge[] } | null; enrolled_total: number; converted_total: number }
interface Stats { version: number; nodes: Record<string, { entered?: number; converted?: number; exited?: number; failed?: number; waiting?: number }>; totals: Record<string, number> }
interface Enr { id: string; contact_id: string | null; phone: string | null; status: string; current_node: string | null; entered_at: string; finished_at: string | null; last_error: string | null; contact_name: string | null }
type People = { enrolments: Enr[]; next_cursor?: string | null }
type Tab = 'map' | 'people'
type EStatus = 'active' | 'waiting' | 'completed' | 'converted' | 'exited' | 'failed'
const TONE = { active: 'success', paused: 'warning', draft: 'neutral', archived: 'neutral' } as const

const iconOf = (type: string): IconName => type.startsWith('trigger') ? 'bolt' : type.startsWith('wait') ? 'clock' : type.startsWith('cond') ? 'forward'
  : type === 'goal' ? 'trophy' : type === 'exit' ? 'xCircle' : /wa_|sms|instagram/.test(type) ? 'whatsapp' : type.includes('email') ? 'mail' : type.includes('task') ? 'tasks' : type.includes('deal') ? 'trend' : 'sparkle'

/** Short description of a node's settings. */
function detail(n: JNode, n2s: (v: number) => string, st: ReturnType<typeof useSalesT>): string {
  const c = (n.config || {}) as Record<string, unknown>
  if (n.type === 'wait.duration' && c.amount) return st('jn_wait_for', { n: n2s(Number(c.amount)), unit: hasSalesKey(`jn_unit_${c.unit}`) ? st(`jn_unit_${c.unit}` as SalesKey) : String(c.unit || '') })
  const v = c.text ?? c.subject ?? c.title ?? c.name ?? c.tag ?? c.event ?? c.field ?? c.url
  return typeof v === 'string' ? v : ''
}

export default function JourneyDetail() {
  const { who } = usePhone()
  const { id } = useLocalSearchParams<{ id: string }>()
  const { fmtNumber, fmtRelative, isRTL } = useI18n()
  const st = useSalesT()
  const toast = useToast()
  const { can } = useFeatures()
  const { run, busy } = useRunner(toast)
  const [tab, setTab] = useState<Tab>('map')
  const [es, setEs] = useState<EStatus>('active')
  const j = useApi<{ journey: Journey; lapsed?: boolean }>(id ? `/api/journeys/${id}` : null)
  const s = useApi<Stats>(id ? `/api/journeys/${id}/stats` : null)
  const [find, setFind] = useState('')
  const q = useDebounced(find.trim())
  const e = useApi<People>(id && tab === 'people' ? `/api/journeys/${id}/enrolments` : null, { query: { status: es, q: q || undefined } })
  const list = useMorePages<People>(`${id}:${es}:${q}`, e.data, last => (!e.loading && last.next_cursor ? api<People>(`/api/journeys/${id}/enrolments`, { query: { status: es, q: q || undefined, cursor: last.next_cursor } }) : null))
  const people = list.all.flatMap(p => p.enrolments)
  const jr = j.data?.journey
  // The steps people walk through now; the draft may be ahead of them (older servers send only the draft).
  const graph = jr?.published_graph || jr?.draft_graph
  const steps = useMemo(() => journeySteps(graph?.nodes || [], graph?.edges || []), [graph])
  const nodeName = (nid: string | null) => { const n = steps.find(x => x.id === nid)?.node; return n ? n.label || (hasSalesKey(`jn_t_${n.type.replace(/\./g, '_')}`) ? st(`jn_t_${n.type.replace(/\./g, '_')}` as SalesKey) : n.type) : '' }
  const tot = s.data?.totals || {}
  const canEdit = can({ feature: 'allow_journeys', perm: 'journeys', need: 'edit' })

  return (
    <AreaScreen title={jr?.name || st('jn_title')} subtitle={jr?.description || undefined} area={st('jn_title')}
      loading={j.loading && !j.data} error={!j.data ? j.error : null} onRetry={j.reload} refreshing={j.refreshing} onRefresh={() => { list.reset(); j.refresh(); s.refresh(); e.refresh() }}>
      {jr ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Badge tone={TONE[jr.status]} dot label={st(`jn_st_${jr.status}` as SalesKey)} />
            {jr.published_version ? <Badge label={st('jn_version', { n: fmtNumber(jr.published_version) })} /> : null}
            <View style={{ flex: 1 }} />
            {canEdit && (jr.status === 'active' || (jr.status === 'paused' && jr.published_version)) ? (
              <Btn title={jr.status === 'active' ? st('jn_pause') : st('jn_resume')} size="sm" variant="outline" loading={busy === 'st'}
                onPress={() => void run('st', () => api(`/api/journeys/${jr.id}/status`, { method: 'POST', body: { status: jr.status === 'active' ? 'paused' : 'active' } }), jr.status === 'active' ? st('jn_paused_ok') : st('jn_resumed'), j.silentReload)} />
            ) : null}
          </View>
          {j.data?.lapsed ? <Note icon="alert" text={st('jn_lapsed')} /> : null}
          <Grid>
            <Kpi label={st('jn_in_now')} value={fmtNumber((tot.active || 0) + (tot.waiting || 0))} />
            <Kpi label={st('jn_enrolled')} value={fmtNumber(jr.enrolled_total || 0)} />
            <Kpi label={st('jn_converted')} value={fmtNumber(jr.converted_total || 0)} tone={C.success} />
            <Kpi label={st('jn_failed')} value={fmtNumber(tot.failed || 0)} tone={tot.failed ? C.danger : undefined} />
          </Grid>
          <Segmented<Tab> value={tab} onChange={setTab} items={[{ key: 'map', label: st('jn_map') }, { key: 'people', label: st('jn_people') }]} />
          {tab === 'map' ? (
            <Card>
              {jr.published_graph === null && steps.length ? <View style={{ gap: 4, marginBottom: 12, alignItems: 'flex-start' }}><Badge label={st('jn_draft')} /><T size={12.5} color={C.muted}>{st('jn_draft_note')}</T></View> : null}
              {steps.length === 0 ? <T size={13} color={C.muted}>{st('jn_no_steps')}</T> : steps.map((x, i) => {
                const ns = s.data?.nodes[x.id]
                const d = detail(x.node, fmtNumber, st)
                const last = i === steps.length - 1
                return (
                  <View key={x.id} style={{ flexDirection: 'row', gap: 10 }}>
                    <View style={{ alignItems: 'center' }}>
                      <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: x.type.startsWith('trigger') ? C.violetBg : x.type.startsWith('cond') ? C.warningBg : x.type === 'goal' ? C.successBg : C.chip, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name={iconOf(x.type)} size={15} color={x.type.startsWith('trigger') ? C.violet : x.type.startsWith('cond') ? C.warning : x.type === 'goal' ? C.success : C.chipInk} />
                      </View>
                      {!last ? <View style={{ flex: 1, width: 2, marginVertical: 3, backgroundColor: C.lineSoft }} /> : null}
                    </View>
                    <View style={{ flex: 1, minWidth: 0, paddingBottom: last ? 0 : 14, gap: 2 }}>
                      {x.branch ? <T w="semibold" size={11} color={C.warning}>{hasSalesKey(`jn_branch_${x.branch}`) ? st(`jn_branch_${x.branch}` as SalesKey) : x.branch}</T> : null}
                      <T w="semibold" size={13.5}>{nodeName(x.id)}</T>
                      {d ? <T size={12.5} color={C.muted} numberOfLines={2} style={{ textAlign: isRTL ? 'right' : 'left' }}>{d}</T> : null}
                      {ns && (ns.entered || ns.waiting) ? (
                        <Ltr size={11.5} color={C.muted} style={{ alignSelf: 'flex-start' }}>{[
                          st('jn_n_entered', { n: fmtNumber(ns.entered || 0) }), ns.waiting ? st('jn_n_waiting', { n: fmtNumber(ns.waiting) }) : '',
                          ns.converted ? st('jn_n_converted', { n: fmtNumber(ns.converted) }) : '', ns.failed ? st('jn_n_failed', { n: fmtNumber(ns.failed) }) : '',
                        ].filter(Boolean).join(' · ')}</Ltr>
                      ) : null}
                    </View>
                  </View>
                )
              })}
            </Card>
          ) : (
            <>
              <View style={{ marginHorizontal: -16 }}>
                <Chips<EStatus> value={es} onChange={setEs} items={(['active', 'waiting', 'completed', 'converted', 'exited', 'failed'] as EStatus[]).map(k => ({ key: k, label: st(`jn_e_${k}` as SalesKey), count: tot[k] || undefined }))} />
              </View>
              <SearchBox value={find} onChange={setFind} placeholder={st('jn_search')} />
              <Card padded={false}>
                {people.length === 0 ? <T size={13} color={C.muted} style={{ padding: 14 }}>{e.loading ? '…' : st('jn_no_people')}</T> : people.map((x, i) => {
                  const name = who(x.contact_name, x.phone)
                  return (
                    <Pressable key={x.id} accessibilityRole="button" accessibilityLabel={name} disabled={!x.contact_id}
                      onPress={() => x.contact_id && router.push({ pathname: '/contact/[id]', params: { id: x.contact_id } })}
                      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderTopWidth: i ? 1 : 0, borderTopColor: C.lineSoft }, pressed && { backgroundColor: C.surface2 }]}>
                      <Avatar name={name} size={36} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <T w="semibold" size={14} numberOfLines={1}>{name}</T>
                        <T size={11.5} color={x.last_error ? C.danger : C.muted} numberOfLines={2}>{x.last_error || [nodeName(x.current_node), fmtRelative(x.entered_at)].filter(Boolean).join(' · ')}</T>
                      </View>
                    </Pressable>
                  )
                })}
              </Card>
              {list.all[list.all.length - 1]?.next_cursor ? <MoreButton onPress={() => void list.loadMore()} loading={list.loading} /> : null}
            </>
          )}
        </>
      ) : null}
    </AreaScreen>
  )
}
