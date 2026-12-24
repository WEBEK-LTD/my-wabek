// POST /api/commerce/products/sync { source: 'woocommerce' | 'wix', page? } — import the store's catalog.
// Answers after a few seconds; while result.next is a number, call again with page: result.next.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireCommerce } from '@/lib/commerce/access'
import { syncWooCommerce, syncWix } from '@/lib/commerce/sync'
import { allow, body, sendError } from '@/lib/commerce/api'
import { hitRateLimit } from '@/lib/middleware'

export const config = { maxDuration: 26 }

const MESSAGES: Record<string, string> = {
  woo_not_configured: 'Add your WooCommerce store address and REST API keys first.',
  woo_unauthorized: 'WooCommerce refused the keys. Check they have read access.',
  wix_not_linked: 'Link your Wix site to WABEK first (Integrations → Wix).',
  wix_not_configured: 'The Wix app is not configured on this server.',
  wix_unauthorized: 'Wix refused access to the store. Reinstall the WABEK app with the Stores permission.',
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allow(req, res, ['POST'])) return
  const c = await requireCommerce(req, res)
  if (!c) return
  const source = String(body(req).source || '')
  if (source !== 'woocommerce' && source !== 'wix') return res.status(400).json({ error: 'Unknown source', code: 'invalid_source' })
  const page = body(req).page === undefined ? 1 : Number(body(req).page)
  if (!Number.isInteger(page) || page < 1 || page > 500) return res.status(400).json({ error: 'Invalid page', code: 'invalid_page' })
  if (!(await (page > 1 ? hitRateLimit(`commerce-sync-next:${c.ownerId}`, 600, 3600) : hitRateLimit(`commerce-sync:${c.ownerId}`, 6, 3600)))) return res.status(429).json({ error: 'Too many syncs. Try again later.', code: 'rate_limited' })
  try {
    const result = source === 'woocommerce' ? await syncWooCommerce(c.ownerId, c.access.maxProducts, page) : await syncWix(c.ownerId, c.access.maxProducts, page)
    return res.status(200).json({ result: { ...result, skipped: result.skipped.slice(0, 20), skipped_count: result.skipped.length } })
  } catch (e) {
    const code = (e as Error)?.message || ''
    if (MESSAGES[code]) return res.status(400).json({ error: MESSAGES[code], code })
    if (/^(woo|wix)_http_/.test(code)) return res.status(502).json({ error: 'The store did not answer correctly. Try again later.', code })
    if (/Host not allowed|URL scheme|Invalid URL|fetch failed|aborted/i.test(code)) return res.status(502).json({ error: 'Could not reach the store.', code: 'store_unreachable' })
    return sendError(res, e, 'sync')
  }
}
