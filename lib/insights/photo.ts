// Product recommendation from a customer photo (#92) — queue, vision read,
// catalog match, product cards. Server-only.
//
//   inbound picture ─▶ queuePhoto (crm_photo_requests 'queued')
//   runner (every 5 min) ─▶ processPhotoQueue ─▶ vision model describes it
//     ─▶ matchProducts against commerce_products ─▶ 'matched' | 'no_match'
//     ─▶ mode 'auto': product cards sent back; 'suggest': agents see the
//        matches on the Insights page and send them with one click.
//
// Vision provider: the one the receipt reader uses (lib/crm-qw/vision.ts
// visionProvider: admin AI settings when OpenAI, else OPENAI_API_KEY, else
// ANTHROPIC_API_KEY). PHOTO_VISION_MODEL overrides the model.
import axios from 'axios'
import { supabaseAdmin } from '@/lib/supabase'
import { assertSafeMediaUrl } from '@/lib/media-storage'
import { visionProvider } from '@/lib/crm-qw/vision'
import { sendInteractive, sendImage, sendText } from '@/lib/commerce/messaging'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { productCaption } from '@/lib/commerce/cards'
import { inStock, type ProductRow } from '@/lib/commerce/catalog'
import { detectLang, normLang } from '@/lib/commerce/status'
import { matchProducts, parsePhotoJson, type PhotoAttributes, type ProductMatch } from './photo-match'
import { getIbPlan, underLimit } from './plan'
import { loadInsightSettings } from './settings'

type DB = ReturnType<typeof supabaseAdmin>
const IMAGE_MIME = /^image\/(jpeg|jpg|png|webp|gif)$/i
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

export const PHOTO_PROMPT = (categories: string[]) => `You look at a picture a customer sent to a shop on WhatsApp and describe the item they are interested in, so it can be matched against the shop's product catalog.
Return ONLY one JSON object, no prose:
{"is_product": boolean, "description": string, "category": string|null, "colors": string[], "material": string|null,
 "brand": string|null, "text_seen": string[], "keywords": string[]}
Rules: description = one short sentence. category = the closest of the shop's categories when one fits${categories.length ? ` (${categories.slice(0, 40).join(' | ')})` : ''}, else a generic one.
keywords = up to 12 search words for the item (type, style, pattern, use), in English AND in the language of the shop's categories when different.
text_seen = brand names, model numbers or words printed on the item. is_product=false for screenshots of chats, receipts, documents, selfies or anything that is not an item to buy.`

/** Month start (UTC) for the quota. */
const monthStartIso = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()

export async function photosThisMonth(db: DB, ownerId: string, now = new Date()): Promise<number> {
  const { count } = await db.from('crm_photo_requests').select('id', { count: 'exact', head: true })
    .eq('user_id', ownerId).gt('attempts', 0).gte('created_at', monthStartIso(now))
  return count || 0
}

/* ── Queue (inbound hook) ─────────────────────────────────────────────────── */

export interface PhotoInbound {
  userId: string; instanceId: string; contactId: string | null; from: string
  messageRowId: string | null; type: string; mediaUrl: string | null; mimeType: string | null
}

/**
 * Queue a picture for reading. Returns true only in 'auto' mode (a product
 * reply will follow, so the bots stay quiet for this message). Skips
 * pictures the payment-receipt reader already took. Never throws.
 */
export async function queuePhoto(m: PhotoInbound): Promise<boolean> {
  try {
    if (!m.mediaUrl || !(m.type === 'image' || IMAGE_MIME.test(m.mimeType || ''))) return false
    const db = supabaseAdmin()
    const settings = await loadInsightSettings(m.userId).catch(() => null)
    if (!settings || settings.photo_mode === 'off') return false
    const plan = await getIbPlan(m.userId).catch(() => null)
    if (!plan?.features.allow_photo_reco) return false
    // One flow per message: a payment receipt is not a product photo.
    if (m.messageRowId) {
      const { data: receipt } = await db.from('crm_payment_receipts').select('id').eq('user_id', m.userId).eq('message_id', m.messageRowId).limit(1)
      if (receipt?.length) return false
    }
    // An account without products has nothing to match.
    const { count } = await db.from('commerce_products').select('id', { count: 'exact', head: true }).eq('user_id', m.userId).eq('is_active', true)
    if (!count) return false
    const { error } = await db.from('crm_photo_requests').insert({
      user_id: m.userId, contact_id: m.contactId, instance_id: m.instanceId, message_id: m.messageRowId,
      phone: m.from.replace(/\D/g, ''), media_url: m.mediaUrl, media_mime_type: m.mimeType, source: 'whatsapp',
      mode: settings.photo_mode === 'auto' ? 'auto' : 'suggest', status: 'queued',
    })
    if (error) return false
    return settings.photo_mode === 'auto'
  } catch (e) {
    console.error('[insights/photo] queue error:', (e as Error)?.message)
    return false
  }
}

/* ── Vision ───────────────────────────────────────────────────────────────── */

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

export async function describePhoto(image: { base64: string; mime: string }, categories: string[]): Promise<{ attrs: PhotoAttributes | null; model: string; error?: string }> {
  const p = await visionProvider()
  if (!p) return { attrs: null, model: '', error: 'ai_not_configured' }
  const model = (process.env.PHOTO_VISION_MODEL || '').trim() || p.model
  const prompt = PHOTO_PROMPT(categories)
  try {
    let out = ''
    if (p.kind === 'openai') {
      const { data } = await axios.post(`${p.baseURL}/chat/completions`, {
        model, temperature: 0, max_tokens: 500, response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: prompt },
          { role: 'user', content: [
            { type: 'text', text: 'Describe the item in this picture.' },
            { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}`, detail: 'low' } },
          ] },
        ],
      }, { headers: { Authorization: `Bearer ${p.apiKey}` }, timeout: 45000 })
      out = String(data?.choices?.[0]?.message?.content || '')
    } else {
      const { data } = await axios.post('https://api.anthropic.com/v1/messages', {
        model, max_tokens: 500, system: prompt,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: image.mime, data: image.base64 } },
          { type: 'text', text: 'Describe the item in this picture. Answer with the JSON object only.' },
        ] }],
      }, { headers: { 'x-api-key': p.apiKey, 'anthropic-version': '2023-06-01' }, timeout: 45000 })
      out = (data?.content || []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('')
    }
    const attrs = parsePhotoJson(out)
    return { attrs, model, error: attrs ? undefined : 'unparseable' }
  } catch (e: unknown) {
    const err = e as { response?: { status?: number } }
    return { attrs: null, model, error: err.response?.status ? `ai_http_${err.response.status}` : 'ai_error' }
  }
}

/* ── Catalog ──────────────────────────────────────────────────────────────── */

const PRODUCT_COLS = 'id, name, description, category, sku, attributes, is_active, track_inventory, stock_qty, image_url, price, currency, compare_at_price, product_url, meta_retailer_id'

async function catalog(db: DB, ownerId: string): Promise<ProductRow[]> {
  const out: ProductRow[] = []
  for (let page = 0; page < 5; page++) {
    const { data, error } = await db.from('commerce_products').select(PRODUCT_COLS).eq('user_id', ownerId).eq('is_active', true)
      .order('updated_at', { ascending: false }).range(page * 1000, page * 1000 + 999)
    if (error) throw error
    out.push(...((data || []) as unknown as ProductRow[]))
    if (!data || data.length < 1000) break
  }
  return out
}

export function rankCatalog(attrs: PhotoAttributes, products: ProductRow[], limit: number, minScore: number): ProductMatch[] {
  return matchProducts(attrs, products.map(p => ({
    id: p.id, name: p.name, description: p.description, category: p.category, sku: p.sku,
    attributes: (p as unknown as { attributes?: Record<string, unknown> }).attributes || null, is_active: p.is_active, in_stock: inStock(p),
  })), { limit, minScore })
}

/* ── Sending product cards ───────────────────────────────────────────────── */

/**
 * Send products to a customer the way /api/commerce/send-product does:
 * a native catalog message on Cloud API numbers with a linked Meta catalog,
 * else one rich card (image + caption) per product.
 */
export async function sendProductCards(p: {
  ownerId: string; phone: string; productIds: string[]; instanceId?: string | null; contactId?: string | null; sentBy?: string; lang?: string | null
}): Promise<{ ok: boolean; sent: number; mode?: 'catalog' | 'card'; error?: string }> {
  const db = supabaseAdmin()
  const s = await getCommerceSettings(p.ownerId, db)
  const { data } = await db.from('commerce_products').select('*').eq('user_id', p.ownerId).in('id', p.productIds.slice(0, 10))
  const byId = new Map(((data || []) as ProductRow[]).map(x => [x.id, x]))
  const products = p.productIds.map(id => byId.get(id)).filter((x): x is ProductRow => !!x)
  if (!products.length) return { ok: false, sent: 0, error: 'not_found' }
  let lang = normLang(p.lang || s.default_language)
  if (!p.lang && p.contactId) {
    const { data: last } = await db.from('messages').select('content').eq('user_id', p.ownerId).eq('contact_id', p.contactId).eq('direction', 'inbound').not('content', 'is', null).order('created_at', { ascending: false }).limit(1)
    if (last?.[0]?.content) lang = detectLang(last[0].content, s.default_language)
  }
  const withRetailer = products.filter(x => x.meta_retailer_id && x.is_active)
  if (s.meta_catalog_id && withRetailer.length === products.length) {
    const interactive = products.length === 1
      ? { type: 'product', body: { text: products[0].name.slice(0, 1024) }, action: { catalog_id: s.meta_catalog_id, product_retailer_id: products[0].meta_retailer_id } }
      : {
        type: 'product_list',
        header: { type: 'text', text: (s.store_name || products[0].name).slice(0, 60) },
        body: { text: products.map(x => x.name).join(', ').slice(0, 1024) },
        action: { catalog_id: s.meta_catalog_id, sections: [{ title: (s.store_name || 'Products').slice(0, 24), product_items: products.map(x => ({ product_retailer_id: x.meta_retailer_id })) }] },
      }
    const r = await sendInteractive({ userId: p.ownerId, phone: p.phone, interactive, preview: products.map(x => x.name).join(', '), instanceId: p.instanceId, contactId: p.contactId, sentBy: p.sentBy })
    if (r.ok) return { ok: true, sent: 1, mode: 'catalog' }
    if (r.error === 'outside_window') return { ok: false, sent: 0, error: 'outside_window' }
  }
  let sent = 0
  let lastError: string | undefined
  for (const x of products) {
    const caption = productCaption(x, lang)
    const r = x.image_url
      ? await sendImage({ userId: p.ownerId, phone: p.phone, imageUrl: x.image_url, caption, instanceId: p.instanceId, contactId: p.contactId, sentBy: p.sentBy })
      : await sendText({ userId: p.ownerId, phone: p.phone, text: caption, instanceId: p.instanceId, contactId: p.contactId, sentBy: p.sentBy })
    if (r.ok) sent++
    else lastError = r.error
    if (r.error === 'outside_window') break
  }
  return sent ? { ok: true, sent, mode: 'card' } : { ok: false, sent: 0, error: lastError || 'send_failed' }
}

/* ── Processing ───────────────────────────────────────────────────────────── */

interface PhotoRow { id: string; user_id: string; contact_id: string | null; instance_id: string | null; phone: string; media_url: string; media_mime_type: string | null; mode: 'suggest' | 'auto'; attempts: number; status: string }

/** Read one claimed request; returns the updated row. */
export async function processPhoto(db: DB, r: PhotoRow, now = new Date()): Promise<Record<string, unknown> | null> {
  const [plan, settings] = await Promise.all([getIbPlan(r.user_id), loadInsightSettings(r.user_id)])
  const upd = async (patch: Record<string, unknown>) => {
    const { data } = await db.from('crm_photo_requests').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', r.id).select('*').maybeSingle()
    return data as Record<string, unknown> | null
  }
  if (!plan.features.allow_photo_reco) return upd({ status: 'failed', error: 'plan_feature' })
  if (!underLimit(plan.limits.max_photo_reco_month, await photosThisMonth(db, r.user_id, now))) return upd({ status: 'quota', error: 'plan_limit' })

  const products = await catalog(db, r.user_id)
  if (!products.length) return upd({ status: 'no_match', error: 'no_products' })
  const categories = Array.from(new Set(products.map(p => p.category).filter((c): c is string => !!c))).slice(0, 40)
  let vision
  try {
    await db.from('crm_photo_requests').update({ attempts: r.attempts + 1 }).eq('id', r.id)
    vision = await describePhoto(await fetchImage(r.media_url, r.media_mime_type), categories)
  } catch (e) {
    vision = { attrs: null, model: '', error: (e as Error)?.message || 'media_error' }
  }
  if (!vision.attrs) {
    const retry = vision.error === 'ai_error' || String(vision.error).startsWith('ai_http_5') || vision.error === 'ai_http_429'
    return upd({ status: retry && r.attempts + 1 < 3 ? 'queued' : 'failed', error: vision.error, ai_model: vision.model || null })
  }
  if (!vision.attrs.is_product) return upd({ status: 'not_product', description: vision.attrs.description, attributes: vision.attrs, ai_model: vision.model, error: null })
  const matches = rankCatalog(vision.attrs, products, settings.photo_max_products, 1)
  const good = matches.filter(m => m.score >= settings.photo_min_score)
  const row = await upd({
    status: good.length ? 'matched' : 'no_match', description: vision.attrs.description, attributes: vision.attrs,
    matches, ai_model: vision.model, error: null,
  })
  if (r.mode === 'auto' && good.length) {
    const sent = await sendProductCards({ ownerId: r.user_id, phone: r.phone, productIds: good.map(m => m.product_id), instanceId: r.instance_id, contactId: r.contact_id })
    return upd({ replied_at: sent.ok ? new Date().toISOString() : null, reply_error: sent.ok ? null : sent.error || 'send_failed' })
  }
  return row
}

/** Runner: claim and read queued pictures until the deadline. */
export async function processPhotoQueue(deadline: number): Promise<{ processed: number }> {
  const db = supabaseAdmin()
  let processed = 0
  // Requests stuck in 'processing' for 10 minutes (crashed run) go back to the queue.
  await db.from('crm_photo_requests').update({ status: 'queued' }).eq('status', 'processing').lt('updated_at', new Date(Date.now() - 10 * 60_000).toISOString())
  while (Date.now() < deadline) {
    const { data } = await db.from('crm_photo_requests').select('id, user_id, contact_id, instance_id, phone, media_url, media_mime_type, mode, attempts, status')
      .eq('status', 'queued').order('created_at', { ascending: true }).limit(5)
    if (!data?.length) break
    for (const row of data as PhotoRow[]) {
      if (Date.now() > deadline) break
      // Claim (compare-and-set on status) so two runners never read one picture twice.
      const { data: claimed } = await db.from('crm_photo_requests').update({ status: 'processing', updated_at: new Date().toISOString() })
        .eq('id', row.id).eq('status', 'queued').select('id').maybeSingle()
      if (!claimed) continue
      try { await processPhoto(db, row) } catch (e) {
        console.error('[insights/photo] process failed:', (e as Error)?.message)
        await db.from('crm_photo_requests').update({ status: 'failed', error: 'internal_error', updated_at: new Date().toISOString() }).eq('id', row.id)
      }
      processed++
    }
  }
  return { processed }
}
