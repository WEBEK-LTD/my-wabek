// Payment receipts read with AI (#23): queue inbound images, extract,
// match against open orders, auto-mark paid only above the confidence
// threshold, otherwise send to the team's review queue.
import { supabaseAdmin } from '@/lib/supabase'
import { assertSafeMediaUrl } from '@/lib/media-storage'
import { decideReceipt, formatMoney, matchReceipt, renderTemplate, type ReceiptCandidate } from './logic'
import { applyOrderAction } from './cod'
import {
  type DB, type Lang, type ReceiptSettings, LANGS, audit, loadSettings, monthStartIso, pickInstance, qwPlan, sendBotMessage, withinLimit,
} from './server'
import { RECEIPT_TEXTS } from './texts'
import { readReceiptImage } from './vision'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

const IMAGE_MIME = /^image\/(jpeg|jpg|png|webp|gif)$/i
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

async function openOrders(db: DB, userId: string, s: ReceiptSettings, contactId?: string | null): Promise<Row[]> {
  const since = new Date(Date.now() - s.match_window_days * 86400000).toISOString()
  let q = db.from('crm_orders').select('id, order_number, external_id, total, currency, contact_id, customer_name, created_at, phone, status, user_id, source, payment_status, instance_id, language')
    .eq('user_id', userId).eq('payment_status', 'unpaid').not('status', 'in', '(cancelled,no_answer)').gte('created_at', since)
  if (contactId) q = q.eq('contact_id', contactId)
  const { data } = await q.order('created_at', { ascending: false }).limit(200)
  return data || []
}

/**
 * Inbound hook: an image from a customer. Queued when the reader is on, the
 * plan includes it and (scope "open_orders") the customer has an unpaid order.
 */
export async function maybeQueueReceipt(p: {
  userId: string; instanceId: string; contactId: string | null; phone: string
  messageRowId: string | null; mediaUrl: string | null; mimeType: string | null; type: string
}): Promise<boolean> {
  if (!p.mediaUrl || !(p.type === 'image' || IMAGE_MIME.test(p.mimeType || ''))) return false
  const db = supabaseAdmin()
  let settings
  try { settings = (await loadSettings(db, p.userId)).receipts } catch { return false }
  if (!settings.enabled) return false
  const plan = await qwPlan(p.userId).catch(() => null)
  if (!plan?.features.allow_receipt_ai) return false
  if (settings.scope === 'open_orders' && !(await openOrders(db, p.userId, settings, p.contactId)).length) return false
  const { data, error } = await db.from('crm_payment_receipts').insert({
    user_id: p.userId, contact_id: p.contactId, instance_id: p.instanceId, message_id: p.messageRowId,
    phone: p.phone, media_url: p.mediaUrl, media_mime_type: p.mimeType, status: 'queued',
  }).select('id').maybeSingle()
  if (error) return false
  await audit(db, { userId: p.userId, entity: 'receipt', entityId: data?.id, action: 'received', actorType: 'customer' })
  return true
}

async function scansThisMonth(db: DB, userId: string): Promise<number> {
  const { count } = await db.from('crm_payment_receipts').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).gt('attempts', 0).gte('created_at', monthStartIso())
  return count || 0
}

async function fetchImage(url: string, mime: string | null): Promise<{ base64: string; mime: string }> {
  const safe = await assertSafeMediaUrl(url)
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 15000)
  try {
    const r = await fetch(safe, { signal: ctrl.signal, redirect: 'error' })
    if (!r.ok) throw new Error(`media_http_${r.status}`)
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length > MAX_IMAGE_BYTES) throw new Error('media_too_large')
    const type = (r.headers.get('content-type') || mime || 'image/jpeg').split(';')[0].trim().replace('image/jpg', 'image/jpeg')
    if (!IMAGE_MIME.test(type)) throw new Error('media_not_image')
    return { base64: buf.toString('base64'), mime: type }
  } finally {
    clearTimeout(t)
  }
}

async function customerLang(db: DB, userId: string, order: Row | null): Promise<Lang> {
  if (order?.language && (LANGS as string[]).includes(order.language)) return order.language
  const { data } = await db.from('users').select('language').eq('id', userId).maybeSingle()
  const l = String(data?.language || 'ar')
  return (LANGS as string[]).includes(l) ? (l as Lang) : 'ar'
}

async function replyReceipt(db: DB, r: Row, s: ReceiptSettings, kind: 'matched' | 'review', order: Row | null) {
  const instance = await pickInstance(db, r.user_id, r.instance_id)
  if (!instance || !r.phone) return false
  const lang = await customerLang(db, r.user_id, order)
  const custom = kind === 'matched' ? s.message_matched[lang] : s.message_review[lang]
  const text = renderTemplate(custom || RECEIPT_TEXTS[kind][lang], {
    name: order?.customer_name || '', order_number: order?.order_number || '', total: formatMoney(r.amount ?? order?.total, r.currency || order?.currency),
  })
  const res = await sendBotMessage({ db, userId: r.user_id, instance, to: r.phone, text, contactId: r.contact_id, source: 'receipt_reader' })
  return !!res.messageId
}

/** Reads and matches one queued receipt. */
export async function processReceipt(db: DB, r: Row): Promise<Row | null> {
  const now = new Date().toISOString()
  const settings = await loadSettings(db, r.user_id)
  const s = settings.receipts
  const plan = await qwPlan(r.user_id)
  if (!plan.features.allow_receipt_ai || !withinLimit(plan.limits.max_receipt_scans_month, await scansThisMonth(db, r.user_id))) {
    const { data } = await db.from('crm_payment_receipts').update({ status: 'needs_review', error: plan.features.allow_receipt_ai ? 'quota' : 'plan', updated_at: now }).eq('id', r.id).select('*').maybeSingle()
    return data
  }
  // Claim (compare-and-set) so two runners never read the same receipt.
  const { data: claimed } = await db.from('crm_payment_receipts').update({ status: 'processing', attempts: (r.attempts || 0) + 1, updated_at: now })
    .eq('id', r.id).in('status', ['queued', 'failed']).select('*').maybeSingle()
  if (!claimed) return null

  let vision
  try {
    vision = await readReceiptImage(await fetchImage(r.media_url, r.media_mime_type))
  } catch (e: unknown) {
    vision = { extraction: null, model: '', error: (e as Error)?.message || 'media_error' }
  }
  if (!vision.extraction) {
    const retry = vision.error === 'ai_error' || String(vision.error).startsWith('ai_http_5') || vision.error === 'ai_http_429'
    const status = retry && claimed.attempts < 3 ? 'failed' : (vision.error === 'unparseable' ? 'unreadable' : 'needs_review')
    const { data } = await db.from('crm_payment_receipts').update({ status, error: vision.error, ai_model: vision.model || null, updated_at: new Date().toISOString() }).eq('id', r.id).select('*').maybeSingle()
    await audit(db, { userId: r.user_id, entity: 'receipt', entityId: r.id, action: 'read_failed', detail: { error: vision.error } })
    return data
  }

  const x = vision.extraction
  const candidates = await openOrders(db, r.user_id, s)
  const match = matchReceipt(x, candidates as ReceiptCandidate[], { contactId: r.contact_id, receivedAt: r.created_at })
  const decision = decideReceipt({ isReceipt: x.is_receipt, amount: x.amount, match, extractionConfidence: x.confidence, autoMarkPaid: s.auto_mark_paid, autoThreshold: s.auto_threshold })
  const order = match.best ? candidates.find(c => c.id === match.best!.orderId) || null : null
  const patch: Row = {
    status: decision.status, extracted: x, amount: x.amount, currency: x.currency, paid_at: x.paid_at,
    sender_name: x.sender_name, reference: x.reference, provider: x.provider,
    extraction_confidence: x.confidence, match_confidence: decision.confidence,
    matched_order_id: order?.id || null, candidates: match.ranked, ai_model: vision.model, error: null,
    updated_at: new Date().toISOString(),
  }
  const { data: saved } = await db.from('crm_payment_receipts').update(patch).eq('id', r.id).select('*').maybeSingle()
  await audit(db, { userId: r.user_id, entity: 'receipt', entityId: r.id, action: decision.status === 'auto_matched' ? 'auto_matched' : 'read', detail: { amount: x.amount, currency: x.currency, order_id: order?.id || null, confidence: decision.confidence, ambiguous: match.ambiguous } })

  if (decision.status === 'auto_matched' && order) {
    await applyOrderAction(db, { ...order }, 'mark_paid', { settings: settings.cod, actorType: 'system', reason: `receipt:${r.id}` })
    if (s.reply_on_match && await replyReceipt(db, saved || r, s, 'matched', order)) {
      await db.from('crm_payment_receipts').update({ auto_replied: true }).eq('id', r.id)
    }
  } else if (decision.status === 'needs_review' && s.reply_on_review && !r.auto_replied) {
    if (await replyReceipt(db, saved || r, s, 'review', order)) await db.from('crm_payment_receipts').update({ auto_replied: true }).eq('id', r.id)
  }
  return saved
}

/** Team decision on a receipt in the review queue. */
export async function reviewReceipt(db: DB, receipt: Row, decision: { action: 'approve' | 'reject'; orderId?: string | null; note?: string | null; actorId: string; notify?: boolean }): Promise<Row | { error: string }> {
  const settings = await loadSettings(db, receipt.user_id)
  const now = new Date().toISOString()
  let order: Row | null = null
  if (decision.action === 'approve') {
    const orderId = decision.orderId || receipt.matched_order_id
    if (!orderId) return { error: 'order_required' }
    const { data } = await db.from('crm_orders').select('*').eq('id', orderId).eq('user_id', receipt.user_id).maybeSingle()
    if (!data) return { error: 'order_not_found' }
    order = data as Row
    if (data.payment_status !== 'paid') await applyOrderAction(db, data as Row, 'mark_paid', { settings: settings.cod, actorType: 'user', actorId: decision.actorId, reason: `receipt:${receipt.id}` })
  }
  const { data: saved } = await db.from('crm_payment_receipts').update({
    status: decision.action === 'approve' ? 'approved' : 'rejected',
    matched_order_id: decision.action === 'approve' ? order!.id : receipt.matched_order_id,
    reviewed_by: decision.actorId, reviewed_at: now, review_note: decision.note ? decision.note.slice(0, 500) : null, updated_at: now,
  }).eq('id', receipt.id).eq('user_id', receipt.user_id).select('*').maybeSingle()
  await audit(db, { userId: receipt.user_id, entity: 'receipt', entityId: receipt.id, action: decision.action === 'approve' ? 'approved' : 'rejected', actorType: 'user', actorId: decision.actorId, detail: { order_id: order?.id || null, note: decision.note || null } })
  if (decision.action === 'approve' && decision.notify !== false && settings.receipts.reply_on_match) await replyReceipt(db, saved || receipt, settings.receipts, 'matched', order)
  return saved || receipt
}

export async function runReceiptJobs(budgetMs = 25000): Promise<{ processed: number }> {
  const db = supabaseAdmin()
  const started = Date.now()
  let processed = 0
  const { data, error } = await db.from('crm_payment_receipts').select('*').in('status', ['queued', 'failed']).lt('attempts', 3)
    .order('created_at', { ascending: true }).limit(10)
  if (error) return { processed }
  // A receipt stuck in "processing" (runner killed mid-way) goes back to the queue after 10 minutes.
  await db.from('crm_payment_receipts').update({ status: 'queued' }).eq('status', 'processing').lt('updated_at', new Date(Date.now() - 600000).toISOString())
  for (const r of data || []) {
    if (Date.now() - started > budgetMs) break
    if (r.status === 'failed' && Date.now() - Date.parse(r.updated_at) < 120000) continue
    if (await processReceipt(db, r)) processed++
  }
  return { processed }
}
