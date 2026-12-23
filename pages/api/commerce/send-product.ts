// POST /api/commerce/send-product { to, instance_id?, contact_id?, product_ids: [] }
// Cloud API number + Meta catalog + retailer ids → native product / product-list
// message (the customer can add to cart and order in WhatsApp). Otherwise a
// rich card per product (image + name, price, description, link, NOTIFY hint).
// Sent from the inbox: the messages are filed like a reply (lib/inbox-live-send).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { fileLiveSend, liveContact, sendStart } from '@/lib/inbox-live-send'
import { requireCommerce } from '@/lib/commerce/access'
import { getCommerceSettings } from '@/lib/commerce/settings'
import { pickInstance, sendInteractive, sendImage, sendText } from '@/lib/commerce/messaging'
import { type ProductRow } from '@/lib/commerce/catalog'
import { productCaption } from '@/lib/commerce/cards'
import { detectLang, normLang } from '@/lib/commerce/status'
import { allow, body, isUuid, sendError } from '@/lib/commerce/api'
import { recipientOutOfScope, recordAccess } from '@/lib/governance/scope'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const b = body(req)
  const to = String(b.to || '').replace(/[^0-9]/g, '')
  if (to.length < 7) return res.status(400).json({ error: 'Invalid phone number', code: 'invalid_phone' })
  const ids = (Array.isArray(b.product_ids) ? b.product_ids : []).filter(isUuid).slice(0, 30)
  if (!ids.length) return res.status(400).json({ error: 'Choose at least one product', code: 'no_products' })
  const db = supabaseAdmin()
  try {
    // The number that was asked for, never another one in its place.
    const inst = await pickInstance(c.ownerId, b.instance_id as string | null)
    if (!inst || (b.instance_id && inst.id !== b.instance_id)) return res.status(502).json({ error: 'The product could not be sent', code: 'no_instance' })
    const instanceId = inst.id
    if (!(await memberMayUseInstance(db, c.user, instanceId))) return res.status(403).json({ error: 'You cannot send from this number', code: 'member_forbidden' })
    const contactId = await liveContact(db, c.ownerId, to, b.contact_id)
    if (await recipientOutOfScope(await recordAccess(c.user), { phone: to, contactId, instance_id: instanceId })) return res.status(404).json({ error: 'Conversation not found', code: 'not_found' })
    const since = sendStart()
    const filed = (messageId?: string | null) => fileLiveSend(db, c.user, { instanceId, to, contactId, messageId, since })
    const s = await getCommerceSettings(c.ownerId, db)
    const { data } = await db.from('commerce_products').select('*').eq('user_id', c.ownerId).in('id', ids)
    const products = (data || []) as ProductRow[]
    if (!products.length) return res.status(404).json({ error: 'Product not found' })
    // Language of the conversation: the customer's last message.
    let lang = s.default_language
    if (contactId) {
      const { data: last } = await db.from('messages').select('content').eq('user_id', c.ownerId).eq('contact_id', contactId).eq('direction', 'inbound').order('created_at', { ascending: false }).limit(1)
      if (last?.[0]?.content) lang = detectLang(last[0].content, s.default_language)
    }
    lang = normLang(b.language || lang)
    const sentBy = c.user.actualUserId || undefined

    const withRetailer = products.filter(p => p.meta_retailer_id && p.is_active)
    if (s.meta_catalog_id && withRetailer.length === products.length) {
      const interactive = products.length === 1
        ? { type: 'product', body: { text: products[0].name.slice(0, 1024) }, action: { catalog_id: s.meta_catalog_id, product_retailer_id: products[0].meta_retailer_id } }
        : {
          type: 'product_list',
          header: { type: 'text', text: (s.store_name || products[0].name).slice(0, 60) },
          body: { text: products.map(p => p.name).join(', ').slice(0, 1024) },
          action: { catalog_id: s.meta_catalog_id, sections: [{ title: (s.store_name || 'Products').slice(0, 24), product_items: products.map(p => ({ product_retailer_id: p.meta_retailer_id })) }] },
        }
      const r = await sendInteractive({ userId: c.ownerId, phone: to, interactive, preview: products.map(p => p.name).join(', '), instanceId, contactId, sentBy })
      if (r.ok) return res.status(200).json({ ok: true, mode: 'catalog', sent: 1, ...(await filed(r.messageId)) })
      if (r.error === 'outside_window') return res.status(409).json({ error: 'The customer has not written in the last 24 hours: product messages can only be sent inside that window.', code: 'outside_window' })
      // Other failures (e.g. catalog not linked to the number) fall back to cards.
    }

    let sent = 0
    let lastError: string | undefined
    for (const p of products) {
      const caption = productCaption(p, lang)
      const r = p.image_url
        ? await sendImage({ userId: c.ownerId, phone: to, imageUrl: p.image_url, caption, instanceId, contactId, sentBy })
        : await sendText({ userId: c.ownerId, phone: to, text: caption, instanceId, contactId, sentBy })
      if (r.ok) sent++
      else lastError = r.error
      if (r.error === 'outside_window') break
    }
    if (!sent) {
      if (lastError === 'outside_window') return res.status(409).json({ error: 'The customer has not written in the last 24 hours: product messages can only be sent inside that window.', code: 'outside_window' })
      return res.status(502).json({ error: 'The product could not be sent', code: lastError || 'send_failed' })
    }
    return res.status(200).json({ ok: true, mode: 'card', sent, ...(await filed()) })
  } catch (e) { return sendError(res, e, 'send product') }
}
