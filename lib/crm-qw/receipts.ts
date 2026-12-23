// Payment receipts read with AI (#23): queue inbound images, extract,
// match against open orders (cash on delivery and the shop's own), auto-mark
// paid only above the confidence threshold, otherwise send to the team's
// review queue.
import { createHash } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { assertSafeMediaUrl } from '@/lib/media-storage'
import { decideReceipt, formatMoney, matchReceipt, renderTemplate, type ReceiptCandidate } from './logic'
import { applyOrderAction } from './cod'
import {
  type CodSettings, type DB, type Lang, type ReceiptSettings, LANGS, audit, loadSettings, monthStartIso, pickInstance, qwPlan, sendBotMessage, withinLimit,
} from './server'
import { RECEIPT_TEXTS } from './texts'
import { readReceiptImage, visionProvider } from './vision'
import { applyCommerceReceipt, commerceOrdersById, openCommerceOrders, undoCommerceReceipt } from '@/lib/commerce/receipts-hook'
import { endWatchOf } from '@/lib/crm-automation/noreply'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

const IMAGE_MIME = /^image\/(jpeg|jpg|png|webp|gif)$/i
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

async function openOrders(db: DB, userId: string, s: ReceiptSettings, contactId?: string | null): Promise<Row[]> {
  const since = new Date(Date.now() - s.match_window_days * 86400000).toISOString()
  let q = db.from('crm_orders').select('id, order_number, external_id, total, currency, contact_id, customer_name, created_at, phone, status, status_reason, sent_at, user_id, source, payment_status, store_sync_status, instance_id, language')
    .eq('user_id', userId).eq('payment_status', 'unpaid').not('status', 'in', '(cancelled,no_answer)').gte('created_at', since)
  if (contactId) q = q.eq('contact_id', contactId)
  const [{ data }, shop] = await Promise.all([
    q.order('created_at', { ascending: false }).limit(200),
    openCommerceOrders(userId, { since, contactId }).catch(e => { console.error('[receipts] shop orders:', (e as Error)?.message); return [] }),
  ])
  // An order of a connected store can stand in both lists; it is one order.
  const known = new Set((data || []).filter(o => o.external_id).map(o => `${o.source}:${o.external_id}`))
  return [...(data || []), ...shop.filter(o => !o.store || !known.has(o.store))]
}

const matched = (order: Row | null | undefined) => ({
  matched_order_id: order && order.kind !== 'commerce' ? order.id : null,
  matched_commerce_order_id: order?.kind === 'commerce' ? order.id : null,
})
const matchedId = (r: Row): string | null => r.matched_order_id || r.matched_commerce_order_id || null

/** An order of either kind, as the matcher and the replies need it. */
export async function payableOrder(db: DB, userId: string, id: string): Promise<Row | null> {
  const { data, error } = await db.from('crm_orders').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data || (await commerceOrdersById(userId, [id]))[0] || null
}

type By = { actorType: 'system' | 'user'; actorId?: string | null }

/** The order is paid with this receipt. False when it was paid or closed another way. */
async function payWith(db: DB, r: Row, order: Row, by: By, settings: { cod: CodSettings; receipts: ReceiptSettings }): Promise<boolean> {
  if (order.kind === 'commerce') {
    // One message: with the receipt's own answer on, the order does not send its "paid" message too.
    return !!(await applyCommerceReceipt(r.user_id, order.id, { receiptId: r.id, amount: r.amount === null || r.amount === undefined ? null : Number(r.amount), currency: r.currency, provider: r.provider, actorId: by.actorId, notify: settings.receipts.reply_on_match ? false : undefined }))
  }
  if (order.payment_status === 'paid') return false
  return !!(await applyOrderAction(db, { ...order }, 'mark_paid', { settings: settings.cod, ...by, reason: `receipt:${r.id}` }))
}

/** Takes the receipt's payment back from the order it was matched to. A payment that came another way stays. */
async function takeBack(db: DB, r: Row, by: By, settings: { cod: CodSettings }): Promise<void> {
  if (r.matched_commerce_order_id) { await undoCommerceReceipt(r.user_id, r.id, by.actorId); return }
  if (!r.matched_order_id) return
  const [{ data: order, error }, { data: last }] = await Promise.all([
    db.from('crm_orders').select('*').eq('id', r.matched_order_id).eq('user_id', r.user_id).maybeSingle(),
    db.from('crm_qw_audit').select('action, detail').eq('user_id', r.user_id).eq('entity_id', r.matched_order_id).in('action', ['mark_paid', 'mark_unpaid']).order('created_at', { ascending: false }).limit(1),
  ])
  if (error) throw error
  const own = last?.[0]?.action === 'mark_paid' && (last[0].detail as Row | null)?.reason === `receipt:${r.id}`
  if (order?.payment_status === 'paid' && own) await applyOrderAction(db, order, 'mark_unpaid', { settings: settings.cod, ...by, reason: `receipt:${r.id}` })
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

async function fetchImage(url: string, mime: string | null): Promise<{ base64: string; mime: string; hash: string }> {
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
    return { base64: buf.toString('base64'), mime: type, hash: createHash('sha256').update(buf).digest('hex') }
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

/** Another receipt of the account that shows the same payment. */
export interface SamePayment { id: string; status: string; amount: number | null; currency: string | null; created_at: string; media_url: string; order_number: string | null }

/** Receipts with the same picture, the same number of the bank or wallet, or the same amount, time and sender. */
export async function samePayment(db: DB, receiptId: string): Promise<SamePayment[]> {
  const { data, error } = await db.rpc('crm_same_payment', { p_receipt: receiptId })
  if (error) throw error
  return (data || []) as SamePayment[]
}

/** Reads and matches one queued receipt. Without an AI key it stays in the queue and costs no scan. */
export async function processReceipt(db: DB, r: Row): Promise<Row | null> {
  if (!(await visionProvider())) return null
  const now = new Date().toISOString()
  const settings = await loadSettings(db, r.user_id)
  const s = settings.receipts
  const plan = await qwPlan(r.user_id)
  if (!plan.features.allow_receipt_ai || !withinLimit(plan.limits.max_receipt_scans_month, await scansThisMonth(db, r.user_id))) {
    const { data } = await db.from('crm_payment_receipts').update({ status: 'needs_review', error: plan.features.allow_receipt_ai ? 'quota' : 'plan', updated_at: now }).eq('id', r.id).in('status', ['queued', 'failed']).select('*').maybeSingle()
    return data
  }
  // Claim (compare-and-set) so two runners never read the same receipt.
  const { data: claimed } = await db.from('crm_payment_receipts').update({ status: 'processing', attempts: (r.attempts || 0) + 1, updated_at: now })
    .eq('id', r.id).in('status', ['queued', 'failed']).select('*').maybeSingle()
  if (!claimed) return null
  // Null when a person decided while the picture was being read: that decision stays.
  const save = async (patch: Row, status = 'processing'): Promise<Row | null> => {
    const { data, error } = await db.from('crm_payment_receipts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', r.id).eq('status', status).select('*').maybeSingle()
    if (error) throw error
    return data
  }

  let vision, image
  try {
    image = await fetchImage(r.media_url, r.media_mime_type)
    vision = await readReceiptImage(image)
  } catch (e: unknown) {
    vision = { extraction: null, model: '', error: (e as Error)?.message || 'media_error' }
  }
  if (!vision.extraction) {
    const retry = vision.error === 'ai_error' || String(vision.error).startsWith('ai_http_5') || vision.error === 'ai_http_429'
    const status = retry && claimed.attempts < 3 ? 'failed' : (vision.error === 'unparseable' ? 'unreadable' : 'needs_review')
    const data = await save({ status, error: vision.error, ai_model: vision.model || null })
    if (data) await audit(db, { userId: r.user_id, entity: 'receipt', entityId: r.id, action: 'read_failed', detail: { error: vision.error } })
    return data
  }

  const x = vision.extraction
  // Stored before the comparison: of two receipts read at the same time, the later one always sees the other.
  if (!(await save({
    extracted: x, amount: x.amount, currency: x.currency, paid_at: x.paid_at,
    sender_name: x.sender_name, reference: x.reference, provider: x.provider,
    extraction_confidence: x.confidence, image_hash: image?.hash, ai_model: vision.model,
  }))) return null
  const [same, candidates] = await Promise.all([
    samePayment(db, r.id).catch(e => { console.error('[receipts] same payment:', (e as Error)?.message); return null }),
    openOrders(db, r.user_id, s),
  ])
  // Read before for an order that is no longer open: this payment may be the reason.
  const before = matchedId(r)
  const used = !!same?.length || (!!before && !candidates.some(c => c.id === before))
  const match = matchReceipt(x, candidates as ReceiptCandidate[], { contactId: r.contact_id, receivedAt: r.created_at })
  const decision = decideReceipt({ isReceipt: x.is_receipt, amount: x.amount, match, extractionConfidence: x.confidence, autoMarkPaid: s.auto_mark_paid, autoThreshold: s.auto_threshold, duplicate: used || !same })
  const order = match.best ? candidates.find(c => c.id === match.best!.orderId) || null : null
  let saved = await save({
    status: decision.status, match_confidence: decision.confidence, ...matched(order), candidates: match.ranked,
    error: used && decision.status !== 'unreadable' ? 'duplicate' : null,
  })
  if (!saved) return null
  if (decision.status === 'auto_matched' && order) {
    const paid = await payWith(db, saved, order, { actorType: 'system' }, settings)
      .catch(e => { console.error('[receipts] mark paid:', (e as Error)?.message); return null })
    // Paid another way in this moment, or not stored: a person has to look at the money.
    if (!paid) saved = (await save({ status: 'needs_review' }, 'auto_matched')) || saved
  }
  await audit(db, { userId: r.user_id, entity: 'receipt', entityId: r.id, action: saved.status === 'auto_matched' ? 'auto_matched' : 'read', detail: { amount: x.amount, currency: x.currency, order_id: order?.id || null, confidence: decision.confidence, ambiguous: match.ambiguous, same_payment: same?.map(o => o.id) } })

  if (saved.status === 'auto_matched') {
    if (s.reply_on_match && await replyReceipt(db, saved, s, 'matched', order)) {
      await db.from('crm_payment_receipts').update({ auto_replied: true }).eq('id', r.id)
      await endWatchOf(r.message_id) // paid and confirmed: nobody has to answer
    }
  } else if (saved.status === 'needs_review' && s.reply_on_review && !r.auto_replied) {
    if (await replyReceipt(db, saved, s, 'review', order)) await db.from('crm_payment_receipts').update({ auto_replied: true }).eq('id', r.id)
  }
  return saved
}

/**
 * Team decision on a receipt. One that was matched automatically can be
 * corrected (`correct`): its order goes back to unpaid when the receipt is
 * rejected or belongs to another order.
 */
export async function reviewReceipt(db: DB, receipt: Row, decision: { action: 'approve' | 'reject'; orderId?: string | null; note?: string | null; actorId: string; notify?: boolean; correct?: boolean }): Promise<{ receipt: Row } | { error: 'order_required' | 'order_not_found' | 'already_decided' }> {
  const automatic = receipt.status === 'auto_matched'
  if (['approved', 'rejected'].includes(receipt.status) || automatic !== !!decision.correct) return { error: 'already_decided' }
  const settings = await loadSettings(db, receipt.user_id)
  const now = new Date().toISOString()
  const by: By = { actorType: 'user', actorId: decision.actorId }
  let order: Row | null = null
  if (decision.action === 'approve') {
    const orderId = decision.orderId || matchedId(receipt)
    if (!orderId) return { error: 'order_required' }
    order = await payableOrder(db, receipt.user_id, orderId)
    if (!order) return { error: 'order_not_found' }
  }
  const keeps = automatic && !!order && order.id === matchedId(receipt)
  // First come, first served: one receipt never pays two orders, whoever else decides on it at the same time.
  let claim = db.from('crm_payment_receipts').update({
    status: decision.action === 'approve' ? 'approved' : 'rejected', ...(order ? matched(order) : {}),
    reviewed_by: decision.actorId, reviewed_at: now, review_note: decision.note ? decision.note.slice(0, 500) : null, updated_at: now,
  }).eq('id', receipt.id).eq('user_id', receipt.user_id)
  claim = automatic ? claim.eq('status', 'auto_matched') : claim.not('status', 'in', '(approved,rejected,auto_matched)')
  const { data: saved, error } = await claim.select('*').maybeSingle()
  if (error) throw error
  if (!saved) return { error: 'already_decided' }
  const undo = (p: Row) => db.from('crm_payment_receipts').update({ reviewed_by: null, reviewed_at: null, ...p }).eq('id', receipt.id)
  if (automatic && !keeps) {
    try { await takeBack(db, receipt, by, settings) } catch (e) {
      await undo({ status: receipt.status, matched_order_id: receipt.matched_order_id, matched_commerce_order_id: receipt.matched_commerce_order_id ?? null })
      throw e
    }
  }
  if (order && !keeps) {
    try { await payWith(db, saved, order, by, settings) } catch (e) {
      // After a correction the first order is unpaid again: the receipt waits for a new decision.
      await undo(automatic ? { status: 'needs_review', ...matched(null) } : { status: receipt.status, matched_order_id: receipt.matched_order_id, matched_commerce_order_id: receipt.matched_commerce_order_id ?? null })
      throw e
    }
  }
  await audit(db, { userId: receipt.user_id, entity: 'receipt', entityId: receipt.id, action: automatic && !keeps ? 'corrected' : decision.action === 'approve' ? 'approved' : 'rejected', actorType: 'user', actorId: decision.actorId, detail: { order_id: order?.id || null, note: decision.note || null, ...(automatic && !keeps ? { from_order_id: matchedId(receipt) } : {}) } })
  if (order && !keeps && decision.notify !== false && settings.receipts.reply_on_match) await replyReceipt(db, saved, settings.receipts, 'matched', order)
  return { receipt: saved }
}

/** Reads waiting receipts. None is started after `startWithinMs`: reading one can take another fifteen seconds. */
export async function runReceiptJobs(startWithinMs = 10000): Promise<{ processed: number }> {
  const db = supabaseAdmin()
  if (!(await visionProvider())) return { processed: 0 }
  const started = Date.now()
  let processed = 0
  // Stuck in "processing" (the run ended in the middle) for ten minutes: back to the queue, after three times to the team.
  const stuck = new Date(started - 600000).toISOString()
  await db.from('crm_payment_receipts').update({ status: 'needs_review', error: 'ai_error' }).in('status', ['queued', 'processing']).gte('attempts', 3).lt('updated_at', stuck)
  await db.from('crm_payment_receipts').update({ status: 'queued' }).eq('status', 'processing').lt('updated_at', stuck)
  const { data, error } = await db.from('crm_payment_receipts').select('*').in('status', ['queued', 'failed']).lt('attempts', 3)
    .order('created_at', { ascending: true }).order('id').limit(1000)
  if (error) return { processed }
  // The oldest receipt of every account comes before anybody's second.
  const turns = new Map<string, number>()
  const queue = (data || []).filter(r => r.status !== 'failed' || started - Date.parse(r.updated_at) >= 120000).map(receipt => {
    const turn = turns.get(receipt.user_id) || 0
    turns.set(receipt.user_id, turn + 1)
    return { receipt, turn }
  }).sort((a, b) => a.turn - b.turn)
  const work = async () => {
    for (let next = queue.shift(); next && Date.now() - started < startWithinMs; next = queue.shift()) {
      try { if (await processReceipt(db, next.receipt)) processed++ } catch (e) { console.error(`[receipts] ${next.receipt.id}:`, (e as Error)?.message) }
    }
  }
  await Promise.all([work(), work(), work(), work()])
  return { processed }
}
