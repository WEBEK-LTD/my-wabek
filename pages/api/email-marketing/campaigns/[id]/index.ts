import type { NextApiRequest, NextApiResponse } from 'next'
import { chDbError, requireChannels } from '@/lib/channels/plan'
import { isEmail } from '@/lib/channels/email-transport'
import { blockProblems, draftBlocks, hasContent } from '@/lib/email-marketing/blocks'
import { audienceComplete, cleanAudience, RESUMABLE } from '@/lib/email-marketing/core'
import { RFM_BUCKETS } from '@/lib/email-marketing/rfm'
import {
  buildMessage, campaignStats, EMPTY_STATS, LANGS, LIFECYCLE_STAGES, loadSettings, providerOf, readyToSend, sendOne,
  type CampaignRow, type Lang,
} from '@/lib/email-marketing/server'
import { AUDIENCE_NOT_OPEN, audienceInAccess, ownAudience, recordAccess } from '@/lib/governance/scope'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EDITABLE = new Set(['draft', 'scheduled'])

/**
 * GET    → { campaign, stats }
 * PUT    { name?, subject?, preheader?, from_name?, language?, blocks?, audience? } (draft / scheduled)
 * DELETE (not while sending; a campaign that was sent is hidden, the links in its emails keep working)
 * POST   { action: 'schedule', scheduled_at } | { action: 'send_now' } | { action: 'cancel' }
 *        | { action: 'resume' } (stopped by the provider, the settings or the plan)
 *        | { action: 'duplicate' } | { action: 'test', email }
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!['GET', 'PUT', 'DELETE', 'POST'].includes(String(req.method))) return res.status(405).json({ error: 'Method not allowed' })
  const id = String(req.query.id || '')
  if (!UUID.test(id)) return res.status(400).json({ error: 'Invalid id', code: 'invalid_id' })
  const ctx = await requireChannels(req, res, { area: 'email_marketing', feature: 'allow_email_marketing' })
  if (!ctx) return
  const { db, ownerId } = ctx
  try {
    const { data: c, error } = await db.from('email_mkt_campaigns').select('*').eq('id', id).eq('user_id', ownerId).is('deleted_at', null).maybeSingle()
    if (error) throw error
    if (!c) return res.status(404).json({ error: 'Campaign not found', code: 'not_found' })
    const campaign = c as CampaignRow
    const now = new Date().toISOString()

    if (req.method === 'GET') {
      const stats = (await campaignStats(db, ownerId, [id])).get(id) || EMPTY_STATS
      return res.status(200).json({ campaign, stats })
    }

    if (req.method === 'DELETE') {
      if (campaign.status === 'sending') return res.status(409).json({ error: 'Cancel the campaign first', code: 'campaign_sending' })
      const started = !EDITABLE.has(campaign.status)
      const paused = campaign.status === 'paused_limit'
      const table = db.from('email_mkt_campaigns')
      const { data: gone, error: dErr } = await (started
        ? table.update({ deleted_at: now, updated_at: now, ...(paused ? { status: 'cancelled', completed_at: now } : {}) })
        : table.delete()).eq('id', id).eq('user_id', ownerId).eq('status', campaign.status).select('id')
      if (dErr) throw dErr
      // It started (or went on) sending in between.
      if (!gone?.length) return res.status(409).json({ error: 'Cancel the campaign first', code: 'campaign_sending' })
      if (paused) await db.from('email_mkt_recipients').update({ status: 'skipped', error: 'cancelled', updated_at: now }).eq('campaign_id', id).eq('status', 'queued')
      return res.status(200).json({ ok: true })
    }

    const b = (req.body || {}) as Record<string, unknown>
    const action = req.method === 'POST' ? String(b.action || '') : ''
    const access = await recordAccess(ctx.user)
    if ((req.method === 'PUT' || action === 'schedule' || action === 'send_now' || action === 'resume') && !audienceInAccess(access, campaign.audience?.limit)) return res.status(403).json(AUDIENCE_NOT_OPEN)

    if (req.method === 'PUT') {
      if (!EDITABLE.has(campaign.status)) return res.status(409).json({ error: 'This campaign can no longer be edited', code: 'not_editable' })
      const patch: Record<string, unknown> = { updated_at: now }
      if (typeof b.name === 'string') patch.name = b.name.trim().slice(0, 120) || campaign.name
      if (typeof b.subject === 'string') patch.subject = b.subject.replace(/[\r\n]+/g, ' ').slice(0, 200)
      if (typeof b.preheader === 'string' || b.preheader === null) patch.preheader = b.preheader ? String(b.preheader).slice(0, 200) : null
      if (typeof b.from_name === 'string' || b.from_name === null) patch.from_name = b.from_name ? String(b.from_name).replace(/[\r\n"<>]/g, '').slice(0, 120) : null
      if (typeof b.language === 'string' && LANGS.includes(b.language as Lang)) patch.language = b.language
      if (b.blocks !== undefined) patch.blocks = draftBlocks(b.blocks)
      if (b.audience !== undefined) patch.audience = ownAudience(access, cleanAudience(b.audience, LIFECYCLE_STAGES, RFM_BUCKETS))
      const { data, error: uErr } = await db.from('email_mkt_campaigns').update(patch).eq('id', id).eq('user_id', ownerId).in('status', Array.from(EDITABLE)).select('*').maybeSingle()
      if (uErr) throw uErr
      if (!data) return res.status(409).json({ error: 'This campaign can no longer be edited', code: 'not_editable' }) // it has just started
      return res.status(200).json({ campaign: data })
    }

    // POST actions
    if (action === 'duplicate') {
      const { data, error: iErr } = await db.from('email_mkt_campaigns').insert({
        user_id: ownerId, name: `${campaign.name} (copy)`.slice(0, 120), subject: campaign.subject, preheader: campaign.preheader,
        from_name: campaign.from_name, language: campaign.language, blocks: campaign.blocks, audience: ownAudience(access, campaign.audience), created_by: ctx.actorId,
      }).select('*').single()
      if (iErr) throw iErr
      return res.status(201).json({ campaign: data })
    }

    if (action === 'cancel') {
      // A scheduled campaign goes back to draft; one that started stops (rows already sent stay sent).
      const table = () => db.from('email_mkt_campaigns')
      const back = await table().update({ status: 'draft', scheduled_at: null, updated_at: now }).eq('id', id).eq('user_id', ownerId).eq('status', 'scheduled').select('*').maybeSingle()
      if (back.error) throw back.error
      if (back.data) return res.status(200).json({ campaign: back.data })
      const { data, error: uErr } = await table().update({ status: 'cancelled', completed_at: now, updated_at: now }).eq('id', id).eq('user_id', ownerId).in('status', ['sending', 'paused_limit']).select('*').maybeSingle()
      if (uErr) throw uErr
      // Finished in the meantime (or never started): nothing was stopped.
      if (!data) return res.status(409).json({ error: 'Nothing to cancel', code: 'not_cancellable' })
      const { error: rErr } = await db.from('email_mkt_recipients').update({ status: 'skipped', error: 'cancelled', updated_at: now }).eq('campaign_id', id).eq('status', 'queued')
      if (rErr) console.error('[email-marketing] cancelled rows:', rErr.message) // the next run does it
      return res.status(200).json({ campaign: data })
    }

    if (action === 'resume') {
      // The emails that were not sent yet are still waiting.
      if (campaign.status !== 'failed' || !RESUMABLE.has(String(campaign.last_error))) return res.status(409).json({ error: 'Nothing to resume', code: 'not_resumable' })
      if (!readyToSend(await loadSettings(db, ownerId))) return res.status(409).json({ error: 'Finish the sending settings first', code: 'not_configured' })
      const { data, error: uErr } = await db.from('email_mkt_campaigns').update({ status: 'sending', last_error: null, completed_at: null, locked_until: null, started_at: now, updated_at: now })
        .eq('id', id).eq('user_id', ownerId).eq('status', 'failed').select('*').maybeSingle()
      if (uErr) throw uErr
      return data ? res.status(200).json({ campaign: data }) : res.status(409).json({ error: 'Nothing to resume', code: 'not_resumable' })
    }

    const settings = await loadSettings(db, ownerId)

    if (action === 'test') {
      const email = typeof b.email === 'string' ? b.email.trim() : ''
      if (!isEmail(email)) return res.status(400).json({ error: 'A valid email address is required', code: 'invalid_email' })
      const provider = providerOf(settings)
      if (!settings || !provider) return res.status(409).json({ error: 'Set up your email provider first', code: 'not_configured' })
      const mail = buildMessage(campaign, settings, { id: null, email, name: null })
      const r = await sendOne(provider, { ...mail, subject: `[Test] ${mail.subject || campaign.name}` })
      if (!r.ok) return res.status(502).json({ error: r.error, code: 'send_failed' })
      return res.status(200).json({ ok: true })
    }

    if (action === 'schedule' || action === 'send_now') {
      if (campaign.status !== 'draft' && campaign.status !== 'scheduled') return res.status(409).json({ error: 'This campaign was already sent', code: 'not_editable' })
      if (!readyToSend(settings)) return res.status(409).json({ error: 'Finish the sending settings first', code: 'not_configured' })
      if (!campaign.subject.trim()) return res.status(400).json({ error: 'Add a subject', code: 'no_subject' })
      if (!hasContent(draftBlocks(campaign.blocks))) return res.status(400).json({ error: 'Add some content', code: 'no_content' })
      if (blockProblems(draftBlocks(campaign.blocks)).length) return res.status(400).json({ error: 'Put the marked links right', code: 'invalid_links' })
      if (!audienceComplete(campaign.audience)) return res.status(400).json({ error: 'Choose who receives it', code: 'no_audience' })
      let when = now
      if (action === 'schedule') {
        const t = Date.parse(String(b.scheduled_at || ''))
        if (!Number.isFinite(t) || t < Date.now() - 60000 || t > Date.now() + 365 * 86400000) return res.status(400).json({ error: 'Pick a time in the future', code: 'invalid_time' })
        when = new Date(t).toISOString()
      }
      const { data, error: uErr } = await db.from('email_mkt_campaigns')
        .update({ status: 'scheduled', scheduled_at: when, last_error: null, updated_at: now }).eq('id', id).eq('user_id', ownerId).in('status', Array.from(EDITABLE)).select('*').maybeSingle()
      if (uErr) throw uErr
      if (!data) return res.status(409).json({ error: 'This campaign was already sent', code: 'not_editable' })
      return res.status(200).json({ campaign: data })
    }

    return res.status(400).json({ error: 'Unknown action', code: 'invalid_action' })
  } catch (e) { return chDbError(res, e, 'campaign') }
}
