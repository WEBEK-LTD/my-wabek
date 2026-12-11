import type { NextApiRequest, NextApiResponse } from 'next'
import { randomBytes } from 'crypto'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { recordContactSource } from '@/lib/crm/source'
import {
  PUBLIC_KEY_RE, RL, VISITOR_TOKEN_RE, appendTranscript, embedLang, extractUtm, handoffCodeFrom, handoffText, normalizeEmail,
  normalizePhone, sanitizeChatConfig, transcriptNote, waMeLink, type TranscriptItem,
} from '@/lib/lead-capture/core'
import { addContactNote, bodyOf, check, limit, publicCors, sendError, upsertLeadContact, visitorHash } from '@/lib/lead-capture/server'
import { accountForKey, domainOk, pageUrlOf, type PublicAccount } from '@/lib/lead-capture/public'
import { widgetAnswer } from '@/lib/lead-capture/chat'

export const config = { api: { bodyParser: { sizeLimit: '16kb' } } }

const base = {
  key: z.string().regex(PUBLIC_KEY_RE),
  token: z.string().regex(VISITOR_TOKEN_RE),
  url: z.string().max(2000).optional(),
  ref: z.string().max(2000).optional(),
  lang: z.string().max(10).optional(),
}
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ask'), question: z.string().trim().min(2).max(1000), ...base }),
  z.object({
    action: z.literal('handoff'), name: z.string().trim().min(1).max(120), phone: z.string().max(32),
    email: z.string().max(200).optional(), question: z.string().trim().max(1000).optional(), ...base,
  }),
])

interface SessionRow { id: string; user_id: string; question: string | null; transcript: unknown; kb_article_ids: string[]; status: string; handoff_code: string | null }

const NOTE: Record<string, { title: string; visitor: string; bot: string; page: string; campaign: string; ref: string }> = {
  en: { title: 'Website chat → WhatsApp', visitor: 'Visitor', bot: 'Answer', page: 'Page', campaign: 'Campaign', ref: 'Ref' },
  ar: { title: 'دردشة الموقع ← واتساب', visitor: 'الزائر', bot: 'الإجابة', page: 'الصفحة', campaign: 'الحملة', ref: 'المرجع' },
  fr: { title: 'Chat du site → WhatsApp', visitor: 'Visiteur', bot: 'Réponse', page: 'Page', campaign: 'Campagne', ref: 'Réf' },
  tr: { title: 'Web sohbeti → WhatsApp', visitor: 'Ziyaretçi', bot: 'Yanıt', page: 'Sayfa', campaign: 'Kampanya', ref: 'Ref' },
}
const REF_LABEL: Record<string, string> = { en: 'Ref', ar: 'المرجع', fr: 'Réf', tr: 'Ref' }

/**
 * POST /api/public/site/chat — the website chat widget (Pro: allow_chat_widget).
 *   { action: 'ask', key, token, question, url?, lang? }
 *       → { answer: { title, text, url } | null, related: [{ title, url }] }
 *   { action: 'handoff', key, token, name, phone, email?, question?, url?, ref?, lang? }
 *       → { href: 'https://wa.me/…', code }
 * The hand-off creates / updates the contact (source form, channel chat_widget),
 * adds a CRM note with the conversation, page and campaign, and stores the
 * session with its reference code. Open CORS, rate-limited per IP and visitor.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (publicCors(req, res, 'POST')) return
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const p = schema.safeParse(bodyOf(req))
  if (!p.success) return res.status(400).json({ error: 'Invalid request', code: 'invalid' })
  const b = p.data
  const ip = visitorHash(req)
  if (!(await limit(res, RL.chatIp(ip)))) return
  if (!(await limit(res, RL.chatToken(b.token)))) return
  try {
    const db = supabaseAdmin()
    const acc = await accountForKey(db, b.key)
    if (!acc || !acc.embed.chat_enabled || !acc.plan.features.allow_chat_widget || !acc.embed.wa_phone) {
      return res.status(404).json({ error: 'Chat is not available', code: 'not_found' })
    }
    const pageUrl = pageUrlOf(b.url)
    if (!domainOk(req, res, acc, pageUrl)) return
    const userId = acc.embed.user_id
    const cfg = sanitizeChatConfig(acc.embed.chat_config)
    const lang = embedLang(cfg.language, b.lang)

    // The visitor's session (a token never moves between accounts).
    const existing = check(await db.from('chat_widget_sessions').select('id, user_id, question, transcript, kb_article_ids, status, handoff_code').eq('visitor_token', b.token).maybeSingle()) as SessionRow | null
    if (existing && existing.user_id !== userId) return res.status(409).json({ error: 'Start a new conversation', code: 'token_conflict' })
    const now = new Date().toISOString()

    if (b.action === 'ask') {
      const kb = cfg.kb_answers && acc.kb ? await widgetAnswer(userId, b.question, lang) : { answer: null, related: [] }
      const items: TranscriptItem[] = [{ role: 'visitor', text: b.question, at: now }]
      if (kb.answer) items.push({ role: 'bot', text: kb.answer.title, article_id: kb.answer.article_id, at: now })
      const transcript = appendTranscript(existing?.transcript, items)
      const articleIds = Array.from(new Set([...(existing?.kb_article_ids || []), ...(kb.answer ? [kb.answer.article_id] : [])])).slice(0, 50)
      if (existing) {
        check(await db.from('chat_widget_sessions').update({ transcript, kb_article_ids: articleIds, updated_at: now, ...(existing.question ? {} : { question: b.question }) }).eq('id', existing.id))
      } else {
        check(await db.from('chat_widget_sessions').insert({
          user_id: userId, visitor_token: b.token, question: b.question, transcript, kb_article_ids: articleIds,
          page_url: pageUrl, utm: extractUtm(pageUrl, b.ref), ip_hash: ip,
        }))
      }
      return res.status(200).json({
        answer: kb.answer ? { title: kb.answer.title, text: kb.answer.text, url: kb.answer.url } : null,
        related: kb.related,
      })
    }

    // Hand-off to WhatsApp.
    if (!(await limit(res, RL.handoffIp(ip)))) return
    const phone = normalizePhone(b.phone)
    const email = b.email && b.email.trim() ? normalizeEmail(b.email) : null
    if (!phone || (b.email && b.email.trim() && !email)) {
      return res.status(400).json({ error: 'Please check the highlighted fields', code: 'invalid_fields', fields: { ...(phone ? {} : { phone: 'invalid_phone' }), ...(b.email && b.email.trim() && !email ? { email: 'invalid_email' } : {}) } })
    }
    const question = (b.question || existing?.question || '').trim().slice(0, 1000)
    const code = await uniqueCode(db, existing?.handoff_code)
    const utm = extractUtm(pageUrl, b.ref)
    const contactId = await upsertLeadContact(db, userId, { phone, name: b.name, email }).catch(e => { console.error('[lead-capture] chat contact failed:', e?.message); return null })
    const transcript = appendTranscript(existing?.transcript, question && !existing?.question ? [{ role: 'visitor', text: question, at: now }] : [])
    if (contactId) {
      await recordContactSource(db, userId, [contactId], 'form', { channel: 'chat_widget', ...(utm.utm_source ? { utm_source: utm.utm_source } : {}) })
      await addContactNote(db, userId, contactId, transcriptNote({
        title: (await ownerNote(db, acc)).title, question: question || '—', transcript, pageUrl, utm, code, labels: await ownerNote(db, acc),
      }))
    }
    const patch = {
      name: b.name, phone, email, question: question || null, contact_id: contactId, transcript, status: 'handed_off',
      handoff_code: code, handed_off_at: now, updated_at: now,
    }
    if (existing) check(await db.from('chat_widget_sessions').update(patch).eq('id', existing.id))
    else check(await db.from('chat_widget_sessions').insert({ ...patch, user_id: userId, visitor_token: b.token, page_url: pageUrl, utm, ip_hash: ip }))
    await db.from('site_embed_events').insert({ user_id: userId, kind: 'chat_handoff', page_url: pageUrl, utm, ref_id: existing?.id || null })
    return res.status(200).json({ href: waMeLink(acc.embed.wa_phone, handoffText(question, code, REF_LABEL[lang] || 'Ref')), code })
  } catch (e) {
    return sendError(res, e)
  }
}

async function uniqueCode(db: ReturnType<typeof supabaseAdmin>, current?: string | null): Promise<string> {
  if (current) return current
  for (let i = 0; i < 5; i++) {
    const code = handoffCodeFrom(randomBytes(6))
    const { data } = await db.from('chat_widget_sessions').select('id').eq('handoff_code', code).maybeSingle()
    if (!data) return code
  }
  return handoffCodeFrom(randomBytes(8)) + handoffCodeFrom(randomBytes(4)).slice(0, 2)
}

const noteCache = new Map<string, string>()
/** Note labels in the account owner's language. */
async function ownerNote(db: ReturnType<typeof supabaseAdmin>, acc: PublicAccount) {
  let lang = noteCache.get(acc.embed.user_id)
  if (!lang) {
    const { data } = await db.from('users').select('language').eq('id', acc.embed.user_id).maybeSingle()
    lang = String((data as { language?: string } | null)?.language || 'en')
    if (noteCache.size > 1000) noteCache.clear()
    noteCache.set(acc.embed.user_id, lang)
  }
  return NOTE[lang] || NOTE.en
}
