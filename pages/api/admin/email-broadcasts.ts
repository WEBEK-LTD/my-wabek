import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { getClientIp, logAction } from '@/lib/middleware'
import { sendEmail } from '@/lib/email'
import {
  AudienceError, BROADCAST_COLUMNS, appBaseUrl, BROADCAST_LANGS, EMAIL_RE, MIGRATION_MESSAGE,
  contentToStored, filledLangs, getBrand, isMissingRelation, loadAudienceContext, parseAudience, parseContent,
  pickLang, processChunk, publicBroadcast, renderEmail, scanRecipients, unsubscribeUrl, varsFor,
  type BroadcastLang, type BroadcastRow, type Recipient,
} from '@/lib/email-broadcasts'

/**
 * Admin email broadcasts (announcements, offers, notices to the platform's users).
 *
 * GET  ?page=1&limit=20            → { broadcasts, total, page, limit, migration_missing? }
 * GET  ?id=<uuid>                  → { broadcast }
 * POST { action: 'preview', audience }                → { count, sample[10], by_language, opt_out_supported }
 * POST { action: 'render', content, lang }            → { subject, html, lang }  (preview iframe)
 * POST { action: 'test', content, lang?, to? }        → { ok: true, to }  (default: the admin's own email)
 * POST { action: 'send', content, audience }          → { broadcast, done }  (creates the row, sends the first chunk)
 * POST { action: 'continue', id }                     → { broadcast, done, busy? }  (next chunk; call until done)
 * POST { action: 'cancel', id }                       → { broadcast }
 *
 * Sending is resumable: see processChunk in lib/email-broadcasts.ts.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PREVIEW_SCAN_CAP = 200000

type DB = ReturnType<typeof supabaseAdmin>

/** true when migration 039 (email_broadcasts) is not applied yet. */
async function migrationMissing(db: DB): Promise<boolean> {
  const { error } = await db.from('email_broadcasts').select('id, cursor_id, locked_until').limit(1)
  if (!error) return false
  if (isMissingRelation(error, 'email_broadcasts') || isMissingRelation(error, 'cursor_id') || isMissingRelation(error, 'locked_until')) return true
  throw new Error(`email_broadcasts: ${error.message}`)
}

const sample = (r: Recipient) => ({ id: r.id, email: r.email, name: r.name, language: r.language, plan: r.plan_name })

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()
  const ip = getClientIp(req)

  try {
    if (req.method === 'GET') {
      const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)
      if (await migrationMissing(db)) {
        return res.status(200).json({ broadcasts: [], total: 0, page: 1, limit: 20, migration_missing: true, error: MIGRATION_MESSAGE })
      }
      const id = one(req.query.id)
      if (id) {
        if (!UUID.test(id)) return res.status(400).json({ error: 'Invalid id' })
        const { data, error } = await db.from('email_broadcasts').select(BROADCAST_COLUMNS).eq('id', id).maybeSingle()
        if (error) throw new Error(`load: ${error.message}`)
        if (!data) return res.status(404).json({ error: 'Broadcast not found' })
        return res.status(200).json({ broadcast: publicBroadcast(data as unknown as BroadcastRow) })
      }
      const page = Math.max(1, parseInt(one(req.query.page) || '1') || 1)
      const limit = Math.min(100, Math.max(1, parseInt(one(req.query.limit) || '20') || 20))
      const from = (page - 1) * limit
      const { data, error, count } = await db.from('email_broadcasts')
        .select(BROADCAST_COLUMNS, { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, from + limit - 1)
      if (error) throw new Error(`list: ${error.message}`)
      return res.status(200).json({
        broadcasts: ((data || []) as unknown as BroadcastRow[]).map(publicBroadcast),
        total: count || 0, page, limit,
      })
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
    const action = String(body.action || '')

    // ── preview: count + sample of the audience ──
    if (action === 'preview') {
      const a = parseAudience(body.audience)
      if ('error' in a) return res.status(400).json({ error: a.error })
      const ctx = await loadAudienceContext(db, a.audience)
      const { recipients } = await scanRecipients(db, a.audience, ctx, { max: PREVIEW_SCAN_CAP })
      const byLanguage: Record<string, number> = {}
      for (const r of recipients) byLanguage[r.language] = (byLanguage[r.language] || 0) + 1
      return res.status(200).json({
        count: recipients.length,
        sample: recipients.slice(0, 10).map(sample),
        by_language: byLanguage,
        opt_out_supported: ctx.optOutSupported,
      })
    }

    // ── render: the email as a recipient of `lang` sees it (sample variables) ──
    if (action === 'render') {
      const c = parseContent(body.content)
      if ('error' in c) return res.status(400).json({ error: c.error })
      const want = BROADCAST_LANGS.includes(body.lang as BroadcastLang) ? body.lang as BroadcastLang : 'en'
      const lang = pickLang(c.content, want)
      const brand = await getBrand()
      const vars = { name: admin.email.split('@')[0] || 'Alex', email: admin.email, plan: 'Pro' }
      const { data: me } = await db.from('users').select('name').eq('id', admin.userId).maybeSingle()
      if (me?.name) vars.name = String(me.name)
      const mail = renderEmail(c.content, lang, vars, brand, `${appBaseUrl()}/api/email/unsubscribe`)
      return res.status(200).json({ subject: mail.subject, html: mail.html, lang })
    }

    // ── test: one email to one address ──
    if (action === 'test') {
      const c = parseContent(body.content)
      if ('error' in c) return res.status(400).json({ error: c.error })
      const to = String(body.to || admin.email || '').trim().toLowerCase()
      if (!EMAIL_RE.test(to) || to.length > 254) return res.status(400).json({ error: 'Invalid email' })
      const want = BROADCAST_LANGS.includes(body.lang as BroadcastLang) ? body.lang as BroadcastLang : 'en'
      const lang = pickLang(c.content, want)
      const { data: me } = await db.from('users').select('id, name, plan_id, plans(name)').eq('id', admin.userId).maybeSingle()
      const planName = (me as { plans?: { name?: string } | null } | null)?.plans?.name || null
      const recipient: Recipient = {
        id: admin.userId, email: to, name: String(me?.name || ''), language: lang,
        plan_id: (me?.plan_id as string | null) ?? null, plan_name: planName,
      }
      const brand = await getBrand()
      const mail = renderEmail(c.content, lang, varsFor(recipient, lang), brand, unsubscribeUrl(admin.userId, lang))
      const ok = await sendEmail({ to, subject: `[Test] ${mail.subject}`, html: mail.html, text: mail.text })
      await logAction({ userId: admin.userId, action: 'admin_email_broadcast_test', resource: 'email_broadcasts', details: { to, lang, ok }, ipAddress: ip })
      if (!ok) return res.status(502).json({ error: 'The test email could not be sent. Check the SMTP settings.' })
      return res.status(200).json({ ok: true, to })
    }

    // Everything below stores rows: the migration must be applied.
    if (['send', 'continue', 'cancel'].includes(action) && await migrationMissing(db)) {
      return res.status(409).json({ error: MIGRATION_MESSAGE, code: 'migration_missing' })
    }

    // ── send: create the broadcast and send the first chunk ──
    if (action === 'send') {
      const c = parseContent(body.content)
      if ('error' in c) return res.status(400).json({ error: c.error })
      const a = parseAudience(body.audience)
      if ('error' in a) return res.status(400).json({ error: a.error })
      const ctx = await loadAudienceContext(db, a.audience)
      if (!ctx.optOutSupported) return res.status(409).json({ error: MIGRATION_MESSAGE, code: 'migration_missing' })
      if (!unsubscribeUrl(admin.userId, 'en')) return res.status(500).json({ error: 'JWT_SECRET is not configured' })
      const { recipients } = await scanRecipients(db, a.audience, ctx, { max: PREVIEW_SCAN_CAP })
      if (!recipients.length) return res.status(400).json({ error: 'No recipients match this audience' })
      const stored = contentToStored(c.content)
      const now = new Date().toISOString()
      const { data: created, error } = await db.from('email_broadcasts').insert({
        subject: stored.subject, body: stored.body, audience: a.audience,
        status: 'sending', total: recipients.length, sent: 0, failed: 0,
        created_by: admin.userId, started_at: now,
      }).select('id').single()
      if (error || !created) throw new Error(`insert: ${error?.message || 'no row'}`)
      await logAction({
        userId: admin.userId, action: 'admin_email_broadcast_send', resource: 'email_broadcasts', resourceId: created.id,
        details: { total: recipients.length, languages: filledLangs(c.content), audience: a.audience }, ipAddress: ip,
      })
      const r = await processChunk(db, created.id)
      return res.status(200).json({ broadcast: publicBroadcast(r.row), done: r.row.status !== 'sending' })
    }

    // ── continue: next chunk ──
    if (action === 'continue') {
      const id = String(body.id || '')
      if (!UUID.test(id)) return res.status(400).json({ error: 'Invalid id' })
      try {
        const r = await processChunk(db, id)
        return res.status(200).json({ broadcast: publicBroadcast(r.row), done: r.row.status !== 'sending', busy: r.kind === 'busy' })
      } catch (e) {
        if (e instanceof Error && e.message === 'not_found') return res.status(404).json({ error: 'Broadcast not found' })
        throw e
      }
    }

    // ── cancel ──
    if (action === 'cancel') {
      const id = String(body.id || '')
      if (!UUID.test(id)) return res.status(400).json({ error: 'Invalid id' })
      const { data, error } = await db.from('email_broadcasts')
        .update({ status: 'cancelled', finished_at: new Date().toISOString(), locked_until: null })
        .eq('id', id).in('status', ['draft', 'sending'])
        .select(BROADCAST_COLUMNS)
      if (error) throw new Error(`cancel: ${error.message}`)
      let row = data?.[0] as unknown as BroadcastRow | undefined
      if (!row) {
        const { data: cur, error: e2 } = await db.from('email_broadcasts').select(BROADCAST_COLUMNS).eq('id', id).maybeSingle()
        if (e2) throw new Error(`load: ${e2.message}`)
        if (!cur) return res.status(404).json({ error: 'Broadcast not found' })
        row = cur as unknown as BroadcastRow
      } else {
        await logAction({
          userId: admin.userId, action: 'admin_email_broadcast_cancel', resource: 'email_broadcasts', resourceId: id,
          details: { sent: row.sent, failed: row.failed, total: row.total }, ipAddress: ip,
        })
      }
      return res.status(200).json({ broadcast: publicBroadcast(row) })
    }

    return res.status(400).json({ error: 'Invalid action' })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[admin email-broadcasts]', req.method, (req.body as { action?: string } | undefined)?.action || '', 'failed:', msg)
    if (e instanceof AudienceError) return res.status(500).json({ error: 'Failed to load the audience' })
    return res.status(500).json({ error: 'Something went wrong. Try again.' })
  }
}
