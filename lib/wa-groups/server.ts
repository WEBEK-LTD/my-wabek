// WhatsApp groups & Channels (#109) — server side. Every query is scoped to the
// account owner (user_id). Only WhatsApp Web (QR / Baileys) numbers: the Cloud
// API has no groups for ordinary accounts (see the docs).
import { supabaseAdmin } from '@/lib/supabase'
import { isAccountSuspended } from '@/lib/account-state'
import { callWAServer, isValidInstanceId } from '@/lib/wa-web'
import { assertSafeMediaUrl } from '@/lib/media-storage'
import { getAllowedInstances } from '@/lib/inbox-access'
import { checkPlanLimit, contactLimitError } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { newContacts } from '@/lib/outgoing-webhooks'
import { recordContactSource } from '@/lib/crm/source'
import { hasChFeature } from '@/lib/channels/plan'
import { groupErrorCode } from '@/lib/message-logs/reasons'
import { newContactFields, rowInAccess, type RecordAccess } from '@/lib/governance/scope'
import {
  cleanServerGroups, cleanChannelMeta, consentRecord, dailyCap, groupTag, isGroupJid, memberPhone, paceDelayMs, planExport,
  preview, remainingToday, utcDayStart, type ChannelMeta, type Member, type SendInput,
} from './core'

export type DB = ReturnType<typeof supabaseAdmin>

export interface WaInstance { id: string; phone_number: string | null; display_name: string | null; status: string }

/** The owner's WhatsApp Web numbers the acting person may use. */
export async function waWebInstances(db: DB, ownerId: string, actingUserId: string): Promise<WaInstance[]> {
  const { data, error } = await db.from('whatsapp_instances')
    .select('id, phone_number, display_name, status, instance_type')
    .eq('user_id', ownerId).eq('instance_type', 'wa_web').order('created_at', { ascending: true })
  if (error) throw error
  const allowed = await getAllowedInstances(db, actingUserId, ownerId)
  return (data || [])
    .filter(r => !allowed || allowed.includes(r.id as string))
    .map(r => ({ id: r.id as string, phone_number: (r.phone_number as string) || null, display_name: (r.display_name as string) || null, status: String(r.status || 'disconnected') }))
}

/** One instance of the owner that the acting person may use (null otherwise). */
export async function usableInstance(db: DB, ownerId: string, actingUserId: string, instanceId: unknown): Promise<WaInstance | null> {
  if (typeof instanceId !== 'string' || !isValidInstanceId(instanceId)) return null
  const list = await waWebInstances(db, ownerId, actingUserId)
  return list.find(i => i.id === instanceId) || null
}

export const waServerConfigured = () => !!(process.env.WA_WEB_SERVER_URL && process.env.WA_WEB_SERVER_SECRET)

// ── Sync ──────────────────────────────────────────────────────────────────────

/** Pulls the number's groups from the Baileys server; groups it left get left_at. */
export async function syncGroups(db: DB, ownerId: string, instanceId: string): Promise<{ synced: number; left: number }> {
  const raw = await callWAServer(`/instance/${instanceId}/groups`)
  const groups = cleanServerGroups(raw)
  const now = new Date().toISOString()
  for (let i = 0; i < groups.length; i += 200) {
    const rows = groups.slice(i, i + 200).map(g => ({
      user_id: ownerId, instance_id: instanceId, jid: g.jid, subject: g.subject || null, description: g.description || null,
      size: g.size, is_admin: g.isAdmin, announce: g.announce, is_community: false, synced_at: now, left_at: null, updated_at: now,
    }))
    const { error } = await db.from('wa_groups').upsert(rows, { onConflict: 'instance_id,jid' })
    if (error) throw error
  }
  const { data: known, error: kErr } = await db.from('wa_groups').select('id, jid').eq('user_id', ownerId).eq('instance_id', instanceId).is('left_at', null)
  if (kErr) throw kErr
  const live = new Set(groups.map(g => g.jid))
  const gone = (known || []).filter(r => !live.has(r.jid as string)).map(r => r.id as string)
  if (gone.length) await db.from('wa_groups').update({ left_at: now, updated_at: now }).in('id', gone).eq('user_id', ownerId)
  return { synced: groups.length, left: gone.length }
}

// ── Sending ───────────────────────────────────────────────────────────────────

/** Group messages this number sent today (UTC), for the daily cap. Failed attempts (message logs) do not count. */
export async function usedToday(db: DB, instanceId: string): Promise<number> {
  const { count, error } = await db.from('wa_group_messages').select('id', { count: 'exact', head: true })
    .eq('instance_id', instanceId).eq('direction', 'outbound').neq('status', 'failed').gte('created_at', utcDayStart())
  if (error) throw error
  return count || 0
}

export interface GroupRow { id: string; user_id: string; instance_id: string; jid: string; subject: string | null; announce: boolean; is_admin: boolean; left_at: string | null }

export type SendOutcome = { ok: true; id: string; messageId: string | null } | { ok: false; error: string; detail?: string }

// ── Message logs (migration 388): failed group / Channel sends ─────────────────

export interface GroupFailure {
  userId: string; groupId: string; instanceId: string; input: Partial<SendInput>; sentBy: string | null
  sendId?: string | null; error: string; detail?: string | null
}

let failureColumnsMissing = false

/**
 * Stores failed group sends as outbound wa_group_messages rows (status
 * 'failed', error_code, error): one row per group target. Never throws; before
 * migration 388 (no error_code column) nothing is stored, as before.
 */
export async function recordGroupFailures(db: DB, rows: GroupFailure[]): Promise<void> {
  if (!rows.length || failureColumnsMissing) return
  try {
    const { error } = await db.from('wa_group_messages').insert(rows.slice(0, 200).map(r => ({
      user_id: r.userId, group_id: r.groupId, instance_id: r.instanceId, direction: 'outbound',
      type: r.input.media_url ? (r.input.media_type || 'document') : 'text', content: r.input.text || '',
      media_url: r.input.media_url || null, media_mime_type: r.input.media_mime_type || null, media_filename: r.input.media_filename || null,
      status: 'failed', sent_by: r.sentBy, send_id: r.sendId || null,
      error_code: groupErrorCode(r.error, r.detail).slice(0, 60), error: (r.detail || r.error || '').slice(0, 500) || null,
    })))
    if (error) {
      if (isMissingDbObject(error)) failureColumnsMissing = true
      else console.error('[wa-groups] failure row:', error.message)
    }
  } catch (e) {
    console.error('[wa-groups] failure row:', (e as Error)?.message)
  }
}

/** A Channel post that was refused before the bridge (not an admin, number disconnected …). Never throws. */
export async function recordChannelPostFailure(db: DB, p: { userId: string; newsletterId: string; input: Partial<SendInput>; createdBy: string | null; error: string; detail?: string | null }): Promise<void> {
  if (failureColumnsMissing) return
  try {
    const { error } = await db.from('wa_newsletter_posts').insert({
      user_id: p.userId, newsletter_id: p.newsletterId, text: p.input.text || '', media_url: p.input.media_url || null, media_mime_type: p.input.media_mime_type || null,
      status: 'failed', error: (p.detail || p.error).slice(0, 500), error_code: groupErrorCode(p.error, p.detail).slice(0, 60), created_by: p.createdBy,
    })
    if (error) {
      if (isMissingDbObject(error)) failureColumnsMissing = true
      else console.error('[wa-groups] channel failure row:', error.message)
    }
  } catch (e) {
    console.error('[wa-groups] channel failure row:', (e as Error)?.message)
  }
}

/**
 * Sends one message to one group through the Baileys /send route and stores it
 * in the group inbox. A failure is stored too (status 'failed', message logs),
 * except the ones `skipLog` names (a send job retries a daily-cap stop later).
 */
export async function sendToGroup(db: DB, p: { group: GroupRow; input: SendInput; sentBy: string | null; sendId?: string | null; skipLog?: string[] }): Promise<SendOutcome> {
  const r = await sendToGroupRaw(db, p)
  if (!r.ok && !p.skipLog?.includes(r.error)) {
    await recordGroupFailures(db, [{ userId: p.group.user_id, groupId: p.group.id, instanceId: p.group.instance_id, input: p.input, sentBy: p.sentBy, sendId: p.sendId, error: r.error, detail: r.detail }])
  }
  return r
}

async function sendToGroupRaw(db: DB, p: { group: GroupRow; input: SendInput; sentBy: string | null; sendId?: string | null }): Promise<SendOutcome> {
  const { group, input } = p
  if (await isAccountSuspended(group.user_id)) return { ok: false, error: 'account_suspended' }
  if (group.left_at) return { ok: false, error: 'not_in_group' }
  if (group.announce && !group.is_admin) return { ok: false, error: 'admins_only' }
  if (remainingToday(dailyCap(), await usedToday(db, group.instance_id)) <= 0) return { ok: false, error: 'daily_cap' }
  let messageId: string | null = null
  try {
    const body: Record<string, unknown> = { to: group.jid }
    if (input.media_url) {
      body.mediaUrl = await assertSafeMediaUrl(input.media_url)
      body.mediaType = input.media_type || 'document'
      body.caption = input.text || ''
      if (input.media_filename) body.filename = input.media_filename
      if (input.media_mime_type) body.mimetype = input.media_mime_type
    } else body.text = input.text
    const r = await callWAServer(`/instance/${group.instance_id}/send`, body) as { messageId?: string }
    messageId = r?.messageId || null
  } catch (e) {
    const msg = (e as Error)?.message || ''
    return { ok: false, error: /not connected/i.test(msg) ? 'not_connected' : /not found/i.test(msg) ? 'session_missing' : 'send_failed', detail: msg.slice(0, 500) }
  }
  const now = new Date().toISOString()
  const { data, error } = await db.from('wa_group_messages').insert({
    user_id: group.user_id, group_id: group.id, instance_id: group.instance_id, wa_message_id: messageId, direction: 'outbound',
    type: input.media_url ? (input.media_type || 'document') : 'text', content: input.text, media_url: input.media_url,
    media_mime_type: input.media_mime_type, media_filename: input.media_filename, status: 'sent', sent_by: p.sentBy, send_id: p.sendId || null,
  }).select('id').single()
  if (error) console.error('[wa-groups] outbound save failed:', error.message)
  await db.from('wa_groups').update({ last_message_at: now, last_message_preview: preview(input.text, input.media_url ? input.media_type || 'document' : 'text'), updated_at: now }).eq('id', group.id)
  return { ok: true, id: (data?.id as string) || '', messageId }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

interface SendJob {
  id: string; user_id: string; instance_id: string; created_by: string | null; text: string; media_url: string | null; media_type: string | null
  media_mime_type: string | null; media_filename: string | null; group_ids: string[]; results: unknown[]; status: string
  total: number; sent_count: number; failed_count: number; next_index: number; next_at: string
}

/**
 * Works through one send job until `deadline`: one group at a time, 8–15 s
 * apart, never over the number's daily cap (the rest waits for the next UTC
 * day). Each step is claimed with a compare-and-set on next_index so two
 * runner invocations never send the same group twice.
 */
export async function advanceSendJob(db: DB, jobId: string, deadline: number): Promise<{ sent: number; failed: number; done: boolean }> {
  const out = { sent: 0, failed: 0, done: false }
  while (Date.now() < deadline) {
    const { data: job } = await db.from('wa_group_sends').select('*').eq('id', jobId).maybeSingle() as { data: SendJob | null }
    if (!job || !['queued', 'sending'].includes(job.status)) { out.done = true; return out }
    if (new Date(job.next_at).getTime() > Date.now()) return out
    const finish = async (status: 'done' | 'failed' | 'cancelled', error?: string) => {
      await db.from('wa_group_sends').update({ status, finished_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...(error ? { error } : {}) }).eq('id', job.id)
      out.done = true
    }
    if (job.next_index >= job.group_ids.length) { await finish(job.failed_count && !job.sent_count ? 'failed' : 'done'); return out }
    const unsent = async (from: number, error: string, detail?: string) => recordGroupFailures(db, job.group_ids.slice(from).map(groupId => ({
      userId: job.user_id, groupId, instanceId: job.instance_id, sentBy: job.created_by, sendId: job.id, error, detail: detail || null,
      input: { text: job.text, media_url: job.media_url, media_type: job.media_type, media_mime_type: job.media_mime_type, media_filename: job.media_filename },
    })))
    const stop = await isAccountSuspended(job.user_id) ? 'account_suspended' : await hasChFeature(job.user_id, 'allow_wa_groups') ? null : 'plan_feature'
    if (stop) { await finish('failed', stop); await unsent(job.next_index, stop); return out }
    // Claim this step (another runner holding it moves next_at forward).
    const claimUntil = new Date(Date.now() + 120_000).toISOString()
    const { data: claimed } = await db.from('wa_group_sends')
      .update({ status: 'sending', next_at: claimUntil, updated_at: new Date().toISOString() })
      .eq('id', job.id).eq('next_index', job.next_index).lte('next_at', new Date().toISOString()).select('id')
    if (!claimed?.length) return out
    const used = await usedToday(db, job.instance_id)
    if (remainingToday(dailyCap(), used) <= 0) {
      const tomorrow = new Date(new Date(utcDayStart()).getTime() + 86_400_000 + 5 * 60_000).toISOString()
      await db.from('wa_group_sends').update({ next_at: tomorrow, error: 'daily_cap', updated_at: new Date().toISOString() }).eq('id', job.id)
      return out
    }
    const groupId = job.group_ids[job.next_index]
    const { data: group } = await db.from('wa_groups').select('id, user_id, instance_id, jid, subject, announce, is_admin, left_at')
      .eq('id', groupId).eq('user_id', job.user_id).maybeSingle() as { data: GroupRow | null }
    const r: SendOutcome = group
      ? await sendToGroup(db, { group, sentBy: job.created_by, sendId: job.id, skipLog: ['daily_cap'], input: { text: job.text, media_url: job.media_url, media_type: job.media_type, media_mime_type: job.media_mime_type, media_filename: job.media_filename } })
      : { ok: false, error: 'group_not_found' }
    // A lost session stops the whole job (every next group would fail the same way).
    const fatal = !r.ok && (r.error === 'not_connected' || r.error === 'session_missing' || r.error === 'daily_cap')
    if (!r.ok && r.error === 'daily_cap') {
      await db.from('wa_group_sends').update({ next_at: new Date(Date.now() + 3600_000).toISOString(), updated_at: new Date().toISOString() }).eq('id', job.id)
      return out
    }
    if (fatal) {
      await finish('failed', r.ok ? undefined : r.error)
      // The groups after this one are never tried: log them with the same reason.
      if (!r.ok) await unsent(job.next_index + 1, r.error, 'Not sent: the send stopped because the WhatsApp number lost its session.')
      out.failed++
      return out
    }
    const results = [...(Array.isArray(job.results) ? job.results : []), { group_id: groupId, ok: r.ok, ...(r.ok ? {} : { error: r.error }), at: new Date().toISOString() }].slice(-200)
    const nextIndex = job.next_index + 1
    const delay = paceDelayMs()
    const last = nextIndex >= job.group_ids.length
    await db.from('wa_group_sends').update({
      results, next_index: nextIndex,
      sent_count: job.sent_count + (r.ok ? 1 : 0), failed_count: job.failed_count + (r.ok ? 0 : 1),
      next_at: new Date(Date.now() + (last ? 0 : delay)).toISOString(), updated_at: new Date().toISOString(),
      ...(last ? { status: job.failed_count + (r.ok ? 0 : 1) === job.group_ids.length ? 'failed' : 'done', finished_at: new Date().toISOString() } : {}),
    }).eq('id', job.id)
    if (r.ok) out.sent++; else out.failed++
    if (last) { out.done = true; return out }
    if (Date.now() + delay + 3000 > deadline) return out
    await sleep(delay)
  }
  return out
}

/** Cron: due send jobs, within a time budget. */
export async function runGroupSendJobs(budgetMs = 22_000): Promise<{ jobs: number; sent: number; failed: number }> {
  const db = supabaseAdmin()
  const deadline = Date.now() + budgetMs
  const { data, error } = await db.from('wa_group_sends').select('id').in('status', ['queued', 'sending'])
    .lte('next_at', new Date().toISOString()).order('next_at', { ascending: true }).limit(10)
  if (error) {
    if (isMissingDbObject(error)) return { jobs: 0, sent: 0, failed: 0 }
    throw error
  }
  const totals = { jobs: 0, sent: 0, failed: 0 }
  // Jobs of different numbers run side by side; each one paces itself.
  await Promise.all((data || []).map(async j => {
    const r = await advanceSendJob(db, j.id as string, deadline).catch(e => { console.error('[wa-groups] job error:', (e as Error)?.message); return { sent: 0, failed: 0, done: false } })
    totals.jobs++; totals.sent += r.sent; totals.failed += r.failed
  }))
  return totals
}

// ── Members & consented export ──────────────────────────────────────────────────

export async function fetchMembers(instanceId: string, jid: string): Promise<Member[]> {
  if (!isGroupJid(jid)) throw new Error('invalid_jid')
  const raw = await callWAServer(`/instance/${instanceId}/groups/${encodeURIComponent(jid)}`) as { participants?: unknown[] }
  return (Array.isArray(raw?.participants) ? raw.participants : []).filter((p): p is Record<string, unknown> => !!p && typeof p === 'object').map(p => ({
    id: typeof p.id === 'string' ? p.id : null,
    phoneJid: typeof p.phoneJid === 'string' ? p.phoneJid : null,
    lid: typeof p.lid === 'string' ? p.lid : null,
    admin: typeof p.admin === 'string' ? p.admin : null,
  }))
}

/** hidden: a customer the person may not see. */
export async function existingPhones(db: DB, access: RecordAccess, phones: string[]): Promise<Map<string, { id: string; tags: string[]; variables: Record<string, unknown>; hidden: boolean }>> {
  const out = new Map<string, { id: string; tags: string[]; variables: Record<string, unknown>; hidden: boolean }>()
  for (let i = 0; i < phones.length; i += 300) {
    const { data, error } = await db.from('contacts').select('id, phone, tags, variables, owner_id, branch_id').eq('user_id', access.ownerId).in('phone', phones.slice(i, i + 300))
    if (error) throw error
    for (const c of data || []) out.set(c.phone as string, { id: c.id as string, tags: (c.tags as string[]) || [], variables: (c.variables as Record<string, unknown>) || {}, hidden: !rowInAccess(access, 'contact', c) })
  }
  return out
}

export type ExportResult =
  | { ok: true; created: number; tagged: number; skipped: number; tag: string }
  | { ok: false; status: number; body: Record<string, unknown> }

/** Members → contacts. The caller has checked that the agent confirmed consent. */
export async function exportMembers(db: DB, p: {
  ownerId: string; actorId: string; access: RecordAccess; group: GroupRow; ownPhone: string | null; tagExisting: boolean; only: string[] | null; note: string | null
}): Promise<ExportResult> {
  const members = await fetchMembers(p.group.instance_id, p.group.jid)
  const phones = members.map(memberPhone).filter((x): x is string => !!x)
  const existing = await existingPhones(db, p.access, Array.from(new Set(phones)))
  const plan = planExport(members, new Set(existing.keys()), { tagExisting: p.tagExisting, ownPhone: p.ownPhone, only: p.only })
  // Customers of others are left as they are.
  const toTag = plan.tag.filter(phone => !existing.get(phone)!.hidden)
  const skipped = plan.skipped + plan.tag.length - toTag.length
  const lim = await checkPlanLimit(p.ownerId, 'contacts')
  if (plan.create.length && (!lim.allowed || (lim.limit > 0 && lim.current + plan.create.length > lim.limit))) {
    return { ok: false, status: 403, body: { ...contactLimitError(lim.limit), would_add: plan.create.length } }
  }
  const tag = groupTag(p.group.subject)
  const at = new Date().toISOString()
  const consent = consentRecord({ groupSubject: p.group.subject, groupJid: p.group.jid, by: p.actorId, at, note: p.note })
  const created: { id: string; phone: string }[] = []
  for (let i = 0; i < plan.create.length; i += 500) {
    const rows = plan.create.slice(i, i + 500).map(phone => ({ user_id: p.ownerId, phone, name: null, tags: [tag], variables: consent, ...newContactFields(p.access) }))
    const { data, error } = await db.from('contacts').upsert(rows, { onConflict: 'user_id,phone', ignoreDuplicates: true }).select('id, phone')
    if (error) throw error
    created.push(...((data || []) as { id: string; phone: string }[]))
  }
  let tagged = 0
  for (let i = 0; i < toTag.length; i += 20) {
    await Promise.all(toTag.slice(i, i + 20).map(async phone => {
      const c = existing.get(phone)!
      const tags = Array.from(new Set([...(c.tags || []), tag])).slice(0, 100)
      const { error } = await db.from('contacts').update({ tags, variables: { ...(c.variables || {}), ...consent }, updated_at: at }).eq('id', c.id).eq('user_id', p.ownerId)
      if (!error) tagged++
    }))
  }
  const createdIds = created.map(c => c.id)
  if (createdIds.length) {
    await recordContactSource(db, p.ownerId, createdIds, 'whatsapp', { wa_group: p.group.jid, consent: true })
    await newContacts(p.ownerId, created.map(c => ({ ...c, tags: [tag] })), 'wa_group', { group: p.group.subject || p.group.jid, instance_id: p.group.instance_id })
  }
  await db.from('wa_group_exports').insert({
    user_id: p.ownerId, group_id: p.group.id, group_subject: p.group.subject, exported_by: p.actorId, consent_note: p.note, consent_at: at,
    tag, created_count: createdIds.length, tagged_count: tagged, skipped_count: skipped + (plan.create.length - createdIds.length),
  })
  return { ok: true, created: createdIds.length, tagged, skipped: skipped + (plan.create.length - createdIds.length), tag }
}

// ── WhatsApp Channels (newsletters) ─────────────────────────────────────────────

/** verify: Baileys newsletterMetadata() through the server's /newsletter/metadata route. */
export async function lookupChannel(instanceId: string, ref: { jid: string } | { invite: string }): Promise<ChannelMeta | null> {
  const raw = await callWAServer(`/instance/${instanceId}/newsletter/metadata`, ref)
  return cleanChannelMeta(raw)
}

/**
 * Posts to a Channel with the /send route (Baileys relays '@newsletter' jids).
 * verify: media posts to Channels need WhatsApp's newsletter media upload,
 * which Baileys 6.7 handles in sendMessage — confirm on a test Channel.
 */
export async function postToChannel(instanceId: string, jid: string, input: SendInput): Promise<{ ok: true; messageId: string | null } | { ok: false; error: string; detail?: string }> {
  try {
    const body: Record<string, unknown> = { to: jid }
    if (input.media_url) {
      body.mediaUrl = await assertSafeMediaUrl(input.media_url)
      body.mediaType = input.media_type === 'video' ? 'video' : 'image'
      body.caption = input.text || ''
      if (input.media_mime_type) body.mimetype = input.media_mime_type
    } else body.text = input.text
    const r = await callWAServer(`/instance/${instanceId}/send`, body) as { messageId?: string }
    return { ok: true, messageId: r?.messageId || null }
  } catch (e) {
    const msg = (e as Error)?.message || ''
    return { ok: false, error: /not connected/i.test(msg) ? 'not_connected' : 'send_failed', detail: msg.slice(0, 500) }
  }
}
