import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { buildPrefill, extractUtm, sanitizeButtonConfig, sanitizeChatConfig, shouldShowOnPage, waMeLink } from '@/lib/lead-capture/core'
import { limit, publicCors, sendError, visitorHash } from '@/lib/lead-capture/server'
import { RL } from '@/lib/lead-capture/core'
import { accountForKey, domainOk, pageUrlOf } from '@/lib/lead-capture/public'

/**
 * GET /api/public/site/config?key=<site key>&url=<page URL>&ref=<referrer>
 * What the embed script shows on this page: the floating WhatsApp button
 * (page rules applied, wa.me link with the prefilled text + UTM details) and
 * the chat widget. Open CORS, cached briefly. Only settings the visitor needs.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (publicCors(req, res, 'GET')) return
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  if (!(await limit(res, RL.configIp(visitorHash(req))))) return
  try {
    const db = supabaseAdmin()
    const acc = await accountForKey(db, req.query.key)
    if (!acc) return res.status(404).json({ error: 'Unknown key', code: 'not_found' })
    const pageUrl = pageUrlOf(req.query.url)
    if (!domainOk(req, res, acc, pageUrl)) return
    const { embed, plan } = acc
    const phone = embed.wa_phone

    let button = null
    if (embed.button_enabled && plan.features.allow_wa_button && phone) {
      const c = sanitizeButtonConfig(embed.button_config)
      if (!pageUrl || shouldShowOnPage(pageUrl, c.show_on, c.hide_on)) {
        const utm = extractUtm(pageUrl, req.query.ref)
        button = {
          position: c.position, color: c.color, text_color: c.text_color, label: c.label, greeting: c.greeting,
          delay_s: c.delay_s, mobile: c.mobile, desktop: c.desktop,
          href: waMeLink(phone, buildPrefill(c.prefill, utm, { captureUtm: c.capture_utm })),
        }
      }
    }
    let chat = null
    if (embed.chat_enabled && plan.features.allow_chat_widget && phone) {
      const c = sanitizeChatConfig(embed.chat_config)
      chat = {
        title: c.title, greeting: c.greeting, color: c.color, position: c.position, ask_email: c.ask_email,
        language: c.language, offline_text: c.offline_text, kb: c.kb_answers && acc.kb,
      }
    }
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60')
    res.setHeader('Vary', 'Origin')
    res.setHeader('Netlify-Vary', 'query') // the CDN ignores the query otherwise
    return res.status(200).json({ button, chat })
  } catch (e) {
    return sendError(res, e)
  }
}
