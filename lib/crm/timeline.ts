// Contact 360° timeline: one newest-first stream over every source a contact
// has. Server-only.
//
//   message   — conversation messages (needs Inbox view: content)
//   campaign  — campaign messages received (needs Inbox or Campaigns view)
//   store     — store notifications (Wix / WooCommerce / WHMCS orders, bookings…:
//               outbound messages sent with source "notification")
//   link_click— tracked-link clicks attributed to the contact's phone
//   note · task · task_done · lifecycle · merge · deal · created
//
// Paging: `before` is the `next_before` of the page before (a time, inclusive).
// Each source returns at most PAGE rows; a source with more of them is only
// known down to its last row, so a page ends above the newest such row (and
// above event PAGE + 1) and the next one starts with it: nothing is skipped,
// also when many events have the same time.
import { contactDeals } from './contact-deals'
import type { DB, Person } from './server'
import { applyAccess, messageFilter, type RecordAccess } from '@/lib/governance/scope'

export const TIMELINE_KINDS = ['message', 'campaign', 'store', 'link_click', 'note', 'task', 'lifecycle', 'deal'] as const
export type TimelineFilter = (typeof TIMELINE_KINDS)[number]

export interface TimelineEvent {
  id: string
  kind: 'message' | 'campaign' | 'store' | 'link_click' | 'note' | 'task' | 'task_done' | 'lifecycle' | 'merge' | 'deal' | 'created'
  at: string
  direction?: 'inbound' | 'outbound'
  text?: string | null
  status?: string | null
  msg_type?: string | null
  campaign?: { id: string; name: string | null }
  link?: { code: string | null; url: string | null; country: string | null }
  note?: { id: string; body: string; pinned: boolean; author: string | null; author_id: string | null; edited: boolean }
  task?: { id: string; title: string; priority: string; status: string; due_at: string | null; assignee: string | null }
  lifecycle?: { from: string | null; to: string; reason: string; by: string | null }
  deal?: { id: string; title: string; stage: string | null; status: string; value: number | null; currency: string | null }
  merged?: { name: string | null; phone: string | null; by: string | null }
}

const PAGE = 40

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

export async function contactTimeline(db: DB, opts: {
  ownerId: string
  contact: { id: string; phone: string; created_at: string }
  people: Person[]
  before?: string | null
  only?: TimelineFilter[] | null
  canInbox: boolean
  canCampaigns: boolean
  /** Numbers of the caller (getAllowedInstances): messages on others are left out. */
  instances: string[] | null
  /** Who is looking: other people's deals, tasks and conversations stay out. */
  access: RecordAccess
}): Promise<{ events: TimelineEvent[]; next_before: string | null }> {
  const { ownerId, contact } = opts
  const before = timelineCursor(opts.before)
  const want = (k: TimelineFilter) => !opts.only?.length || opts.only.includes(k)
  const nameOf = (id: string | null | undefined) => (id ? opts.people.find(p => p.id === id)?.name || null : null)
  const upTo = <T extends { lte: (c: string, v: string) => T }>(q: T, col = 'created_at') => (before ? q.lte(col, before) : q)

  const none = Promise.resolve({ data: [] as Row[], error: null })
  const threads = await messageFilter(opts.access, contact.id)
  const wantMessages = threads && opts.canInbox && want('message')
  const wantCampaigns = threads && (opts.canInbox || opts.canCampaigns) && want('campaign')
  const wantStore = threads && (opts.canInbox || opts.canCampaigns) && want('store')

  const msgQuery = () => {
    const q = threads!(upTo(db.from('messages').select('id, direction, content, type, status, campaign_id, created_at, meta')
      .eq('user_id', ownerId).eq('contact_id', contact.id)))
    return opts.instances ? q.in('instance_id', opts.instances) : q
  }

  // Store notifications are plain messages too: they are read along when both are shown.
  const chatQuery = () => (wantStore ? msgQuery() : msgQuery().or('meta->>source.is.null,meta->>source.neq.notification'))

  const [msgs, camps, store, clicks, notes, tasks, life, merges, deals] = await Promise.all([
    wantMessages ? chatQuery().is('campaign_id', null).order('created_at', { ascending: false }).limit(PAGE) : none,
    wantCampaigns ? msgQuery().not('campaign_id', 'is', null).order('created_at', { ascending: false }).limit(PAGE) : none,
    wantStore && !wantMessages ? msgQuery().is('campaign_id', null).eq('meta->>source', 'notification').order('created_at', { ascending: false }).limit(PAGE) : none,
    want('link_click')
      ? upTo(db.from('link_clicks').select('id, clicked_at, country, tracked_links!inner(user_id, short_code, original_url)')
        .eq('tracked_links.user_id', ownerId).eq('contact_phone', contact.phone), 'clicked_at').order('clicked_at', { ascending: false }).limit(PAGE)
      : none,
    want('note') ? upTo(db.from('crm_notes').select('*').eq('user_id', ownerId).eq('contact_id', contact.id)).order('created_at', { ascending: false }).limit(PAGE) : none,
    want('task') ? upTo(applyAccess(db.from('crm_tasks').select('*').eq('user_id', ownerId).eq('contact_id', contact.id), opts.access, 'task')).order('created_at', { ascending: false }).limit(PAGE) : none,
    want('lifecycle') ? upTo(db.from('crm_lifecycle_history').select('*').eq('user_id', ownerId).eq('contact_id', contact.id)).order('created_at', { ascending: false }).limit(PAGE) : none,
    !opts.only?.length ? upTo(db.from('crm_merge_log').select('id, merged_snapshot, merged_by, created_at').eq('user_id', ownerId).eq('primary_contact_id', contact.id)).order('created_at', { ascending: false }).limit(PAGE) : none,
    want('deal') ? contactDeals(db, ownerId, contact.id, opts.access).catch(() => []) : Promise.resolve([]),
  ])
  for (const r of [msgs, camps, store, notes, tasks, life]) if (r.error) throw r.error
  // Clicks and merges are extras: without them the rest is still shown.

  const events: TimelineEvent[] = []

  const msgRows = (msgs.data || []) as Row[]
  const isStore = (m: Row) => m?.meta && typeof m.meta === 'object' && m.meta.source === 'notification'
  for (const m of msgRows) {
    if (isStore(m)) {
      events.push({ id: `s-${m.id}`, kind: 'store', at: m.created_at, direction: 'outbound', text: m.content || null, status: m.status })
      continue
    }
    events.push({ id: `m-${m.id}`, kind: 'message', at: m.created_at, direction: m.direction === 'outbound' ? 'outbound' : 'inbound', text: m.content || null, status: m.status || null, msg_type: m.type || null })
  }
  for (const m of (store.data || []) as Row[]) {
    events.push({ id: `s-${m.id}`, kind: 'store', at: m.created_at, direction: 'outbound', text: opts.canInbox ? m.content || null : null, status: m.status })
  }
  const campRows = (camps.data || []) as Row[]
  if (campRows.length) {
    const ids = Array.from(new Set(campRows.map(m => m.campaign_id as string)))
    const { data: cs } = await db.from('campaigns').select('id, name').eq('user_id', ownerId).in('id', ids)
    const names = new Map((cs || []).map(c => [c.id as string, c.name as string]))
    for (const m of campRows) {
      events.push({
        id: `c-${m.id}`, kind: 'campaign', at: m.created_at, direction: 'outbound', status: m.status || null,
        text: opts.canInbox ? m.content || null : null, campaign: { id: m.campaign_id, name: names.get(m.campaign_id) || null },
      })
    }
  }
  if (!clicks.error) {
    for (const c of (clicks.data || []) as Row[]) {
      const l = Array.isArray(c.tracked_links) ? c.tracked_links[0] : c.tracked_links
      events.push({ id: `l-${c.id}`, kind: 'link_click', at: c.clicked_at, link: { code: l?.short_code || null, url: l?.original_url || null, country: c.country || null } })
    }
  }
  for (const n of (notes.data || []) as Row[]) {
    events.push({ id: `n-${n.id}`, kind: 'note', at: n.created_at, note: { id: n.id, body: n.body, pinned: !!n.pinned, author: nameOf(n.author_id), author_id: n.author_id || null, edited: !!n.edited_at } })
  }
  for (const t of (tasks.data || []) as Row[]) {
    const task = { id: t.id, title: t.title, priority: t.priority, status: t.status, due_at: t.due_at, assignee: nameOf(t.assignee_id) }
    events.push({ id: `t-${t.id}`, kind: 'task', at: t.created_at, task })
    if (t.status === 'done' && t.completed_at && (!before || !later(t.completed_at, before))) {
      events.push({ id: `td-${t.id}`, kind: 'task_done', at: t.completed_at, task })
    }
  }
  for (const h of (life.data || []) as Row[]) {
    events.push({ id: `h-${h.id}`, kind: 'lifecycle', at: h.created_at, lifecycle: { from: h.from_stage, to: h.to_stage, reason: h.reason, by: nameOf(h.changed_by) } })
  }
  if (!merges.error) {
    for (const m of (merges.data || []) as Row[]) {
      const snap = (m.merged_snapshot || {}) as Row
      events.push({ id: `g-${m.id}`, kind: 'merge', at: m.created_at, merged: { name: snap.name || null, phone: snap.phone || null, by: nameOf(m.merged_by) } })
    }
  }
  for (const d of deals) {
    if (before && later(d.created_at, before)) continue
    events.push({ id: `d-${d.id}`, kind: 'deal', at: d.created_at, deal: { id: d.id, title: d.title, stage: d.stage, status: d.status, value: d.value, currency: d.currency } })
  }

  events.sort((a, b) => (later(a.at, b.at) ? -1 : later(b.at, a.at) ? 1 : 0))
  const { page, next } = timelinePage(events, [msgs, camps, store, clicks, notes, tasks, life, merges].map(r => (r.data || []) as Row[])
    .filter(r => r.length >= PAGE).map(r => String(r[r.length - 1].created_at ?? r[r.length - 1].clicked_at)))

  // The contact's creation closes the stream.
  if (!next && !opts.only?.length && (!before || !later(contact.created_at, before))) {
    page.push({ id: `created-${contact.id}`, kind: 'created', at: contact.created_at })
  }
  return { events: page, next_before: next }
}

/* ── Times with microseconds (a Date only keeps milliseconds) ─────────────── */

const micros = (at: string): bigint => {
  const m = /^(.*?T\d\d:\d\d:\d\d)(?:\.(\d+))?(.*)$/.exec(at.replace(/^(\S+) (\d\d:)/, '$1T$2'))
  return m ? BigInt(Date.parse(m[1] + (m[3] || 'Z'))) * BigInt(1000) + BigInt((m[2] || '').padEnd(6, '0').slice(0, 6)) : BigInt(Date.parse(at)) * BigInt(1000)
}
const later = (a: string, b: string) => micros(a) > micros(b)
const fromMicros = (n: bigint) => `${new Date(Number(n / BigInt(1000))).toISOString().slice(0, 20)}${String(n % BigInt(1_000_000)).padStart(6, '0')}Z`

/** A `before` from the query string; null when it is no time. */
export function timelineCursor(v: string | null | undefined): string | null {
  const at = String(v || '').replace(/ (\d\d:\d\d)$/, '+$1') // "+00:00" that was not encoded
  return at && !Number.isNaN(Date.parse(at)) ? fromMicros(micros(at)) : null
}

/** The events (newest first) that belong on this page and where the next one starts. `known`: how far down each source with more rows was read. */
export function timelinePage<T extends { at: string }>(events: T[], known: string[], size = PAGE): { page: T[]; next: string | null } {
  const ends = [...known, ...(events.length > size ? [events[size].at] : [])]
  if (!ends.length) return { page: events, next: null }
  const cut = ends.reduce((a, b) => (later(b, a) ? b : a))
  const page = events.filter(e => later(e.at, cut))
  if (page.length) return { page, next: fromMicros(micros(cut)) }
  // More than a page at one and the same time: all that were read, then what is older.
  return { page: events.filter(e => !later(cut, e.at)), next: fromMicros(micros(cut) - BigInt(1)) }
}
