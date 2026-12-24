import { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { chunks } from '@/lib/contacts-query'
import { pushSetup } from '@/lib/web-push-keys'

export const config = { maxDuration: 26 }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PAGE = 200
const AT_ONCE = 25
/** No new group after this long; the answer then says where to go on. */
const BUDGET_MS = 14_000

/**
 * POST { title, body, url?, user_ids?, after? } → { sent, failed, removed, next }
 *
 * Sends to every subscribed browser, ordered by id. `next` is the last id
 * tried when there may be more: send the same request again with `after: next`
 * (the admin page does), so nobody gets it twice. `removed`: browsers that no
 * longer exist.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const started = Date.now()

  const { title, body, url, user_ids, after } = req.body || {}
  if (typeof title !== 'string' || typeof body !== 'string' || !title.trim() || !body.trim()) return res.status(400).json({ error: 'title and body required', code: 'invalid_input' })
  if (after !== undefined && after !== null && !UUID.test(String(after))) return res.status(400).json({ error: 'Invalid cursor', code: 'invalid_input' })

  try {
    const setup = await pushSetup()
    if (!setup.keys) return res.status(400).json({ error: 'VAPID keys not configured', code: 'push_not_set_up' })
    if (!setup.enabled) return res.status(400).json({ error: 'Push is turned off', code: 'push_off' })

    const db = supabaseAdmin()
    const webpush = (await import('web-push')).default
    webpush.setVapidDetails(setup.keys.subject, setup.keys.publicKey, setup.keys.privateKey)
    const payload = JSON.stringify({ title: title.trim(), body: body.trim(), url: typeof url === 'string' && url ? url : '/dashboard', icon: '/icon-192.png' })

    let sent = 0, failed = 0
    let last: string | null = after ? String(after) : null
    let more = true
    const gone: string[] = []
    while (more && Date.now() - started < BUDGET_MS) {
      let q = db.from('push_subscriptions').select('id, subscription').order('id').limit(PAGE)
      if (last) q = q.gt('id', last)
      if (Array.isArray(user_ids) && user_ids.length) q = q.in('user_id', user_ids)
      const { data, error } = await q
      if (error) throw new Error(error.message)
      more = (data || []).length === PAGE
      for (const group of chunks(data || [], AT_ONCE)) {
        if (Date.now() - started >= BUDGET_MS) { more = true; break }
        await Promise.all(group.map(async row => {
          try {
            await webpush.sendNotification(JSON.parse(row.subscription), payload, { timeout: 5000 })
            sent++
          } catch (e) {
            const status = (e as { statusCode?: number }).statusCode
            if (status === 404 || status === 410) gone.push(row.id as string)
            else failed++
          }
        }))
        last = group[group.length - 1].id as string
      }
    }
    if (gone.length) await db.from('push_subscriptions').delete().in('id', gone)
    return res.status(200).json({ sent, failed, removed: gone.length, next: more ? last : null })
  } catch (e) {
    console.error('[push] send failed:', (e as Error).message)
    return res.status(500).json({ error: 'Could not send the notification', code: 'send_failed' })
  }
}
