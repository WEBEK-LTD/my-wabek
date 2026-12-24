import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { ACCOUNT_SUSPENDED_ERROR, requireMemberAccess } from '@/lib/auth'
import { isAccountSuspended, stopSuspendedAccount } from '@/lib/account-state'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { isCronRequest } from '@/lib/security'
import { kickCronRoute } from '@/lib/cron-kick'
import { logAction } from '@/lib/middleware'
import { smartSend, smartSendWAWeb, smartSendMedia, getTemplateName, isInWindow, resolveProvider, TEMPLATES } from '@/lib/wa-smart-send'
import { getMessageTemplates } from '@/lib/whatsapp'
import { notifyCampaignComplete } from '@/lib/notifications'
import { applyCampaignFilter, CampaignContactFilter, hasCampaignAudience } from '@/lib/segments'
import { AUDIENCE_NOT_OPEN, audienceInAccess, recordAccess } from '@/lib/governance/scope'
import {
  AUDIENCE_REQUIRED, parseScheduledAt, scheduledInPast, userTimeZone, personalize, cleanTemplateParam, buildTemplateBodyParams,
  campaignTemplateFields, campaignTemplateExtraFields, campaignMediaUrl, withTemplateFields, writeCampaignCompat,
  buildTemplateComponents, guessMediaType, mediaFileName, campaignBlanks, openPlaceholdersError,
} from '@/lib/campaign-templates'
import { customerWord, freeTextParams } from '@/lib/campaign-text'
import { linksForContact, ownLinkCodes } from '@/lib/link-safety'
import { holdCampaign, updateCampaignIfUnchanged } from '@/lib/campaign-hold'
import { incrementCampaignCounters } from '@/lib/campaign-counters'
import { storedMessageType } from '@/lib/message-insert'
import { EVERY_RECIPIENT_REASONS, failureReason } from '@/lib/message-logs/reasons'
import {
  BATCH_BUDGET_MS, CHAIN_MAX_WAIT_MS, FUNCTION_LIMIT_MS, LEASE_MS, MEDIA_SEND_RESERVE_MS, RECORD_RESERVE_MS, SEND_RESERVE_MS,
  SLEEP_SLICE_MS, canSendMore, isConnectedStatus, planSleep, runnerLeaseExpired,
} from '@/lib/campaign-throughput'
import { emitWebhookEvent } from '@/lib/outgoing-webhooks'
import { v4 as uuidv4 } from 'uuid'
import { createCampaignGate, type CampaignGate, type GateDecision, type SendOverride } from '@/lib/number-health/server/campaign-gate'
import { withFormerNumbers } from '@/lib/number-removal'

export const config = {
  api: {
    responseLimit: false,
    externalResolver: true,  // Prevent Netlify from auto-closing after response
  },
  maxDuration: 26,  // Netlify max is 26s on Pro
}

const updateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  instance_id: z.string().uuid().optional(),
  message: z.string().min(1).optional(),
  media_url: campaignMediaUrl.nullable().optional(),
  scheduled_at: z.string().max(40).nullable().optional(),
  delay_seconds: z.number().min(1).max(60).optional(),
  template_name: campaignTemplateFields.template_name.nullable(),
  template_language: campaignTemplateFields.template_language.nullable(),
  template_variables: campaignTemplateFields.template_variables.nullable(),
  template_param_names: campaignTemplateFields.template_param_names.nullable(),
  template_header_format: campaignTemplateExtraFields.template_header_format.nullable(),
  template_header_params: campaignTemplateExtraFields.template_header_params.nullable(),
  template_button_params: campaignTemplateExtraFields.template_button_params.nullable(),
})

const STARTABLE = ['draft', 'scheduled', 'paused']
const CONTACT_PAGE_SIZE = 200
type CampaignContact = { id: string; phone: string | null; name: string | null; variables: Record<string, string> | null }
type Meta = Record<string, any>

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Fire the next batch right away (a chained invocation, authenticated with
 * the cron secret). Only waits for the request to be accepted; the next
 * invocation keeps running on its own.
 */
async function kickContinuation(id: string): Promise<void> {
  if (process.env.CAMPAIGN_SELF_CHAIN !== '0') await kickCronRoute(`/api/campaigns/${encodeURIComponent(id)}`, { action: 'start', continuation: true }, 1500)
}

/**
 * The approved template that carries a campaign's own text to customers who did
 * not write in the last 24 hours (admin setting, "marketing_offer" by default).
 * null: this number's account has no such template, so only customers inside
 * the window can get the text.
 */
async function freeTextTemplate(instance: { waba_id?: string | null; access_token?: string | null }): Promise<{ name: string; language?: string; params: string[] } | null> {
  const name = await getTemplateName('MARKETING', 'campaign')
  try {
    if (!instance.waba_id) throw new Error('no waba_id')
    const { data } = await getMessageTemplates(instance.waba_id, String(instance.access_token || ''))
    for (const t of data as any[]) {
      const params = t.name === name && t.status === 'APPROVED' && freeTextParams((t.components || []).find((c: any) => c.type === 'BODY')?.text)
      if (params) return { name, language: t.language, params }
    }
    return null
  } catch (e) {
    // The list cannot be read (no account id, a token without that right): Meta decides at the first send.
    console.warn(`[campaign] template list not available: ${(e as Error)?.message}`)
    return name === TEMPLATES.MARKETING ? { name, params: ['customer_name', 'offer_details'] } : null
  }
}

/** The blanks a campaign would go out with if it was started now, variant B of its A/B test included. */
async function openBlanks(db: ReturnType<typeof supabaseAdmin>, userId: string, campaign: any): Promise<string[]> {
  const [{ data: instance }, { data: options }] = await Promise.all([
    // The number is empty once it was deleted.
    campaign.instance_id ? db.from('whatsapp_instances').select('*').eq('id', campaign.instance_id).eq('user_id', userId).maybeSingle() : Promise.resolve({ data: null }),
    db.from('campaign_send_options').select('ab_enabled, ab_variant_b').eq('campaign_id', campaign.id).eq('user_id', userId).maybeSingle(),
  ])
  const b = options?.ab_enabled ? options.ab_variant_b : null
  return campaignBlanks(db, userId, campaign, !!instance && resolveProvider(instance) === 'wa_web',
    { message: b?.message, templateName: b?.template_name, templateVariables: b?.template_variables })
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const handlerStartedAt = Date.now()
  const db = supabaseAdmin()
  const id = typeof req.query.id === 'string' ? req.query.id : ''
  if (!id) return res.status(400).json({ error: 'Campaign id required' })

  // Internal scheduler calls authenticate with CRON_SECRET (x-cron-secret
  // header or `Authorization: Bearer <CRON_SECRET>`). They act as the
  // campaign's owner — never with elevated privileges — and may only start
  // (resume) a campaign.
  const isSystemCall = isCronRequest(req)

  let userId: string
  let campaign: any = null
  // Members limited to some numbers may change and start campaigns only on those.
  let mayUseNumber = async (_instanceId: string) => true

  if (isSystemCall) {
    if (req.method !== 'POST' || req.body?.action !== 'start') {
      return res.status(403).json({ error: 'Forbidden' })
    }
    const { data, error } = await db.from('campaigns').select('*').eq('id', id).maybeSingle()
    if (error) return res.status(500).json({ error: 'Failed to load campaign' })
    campaign = withTemplateFields(data)
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' })
    userId = campaign.user_id
  } else {
    const authed = await requireMemberAccess(req, res, 'campaigns')
    if (!authed) return
    userId = authed.userId
    mayUseNumber = instanceId => memberMayUseInstance(db, authed, instanceId)
    const { data, error } = await db.from('campaigns').select('*').eq('id', id).eq('user_id', userId).maybeSingle()
    if (error) return res.status(500).json({ error: 'Failed to load campaign' })
    campaign = withTemplateFields(data)
    if (!campaign) return res.status(404).json({ error: 'Campaign not found' })
    if ((req.method === 'PUT' || req.body?.action === 'start') && !audienceInAccess(await recordAccess(authed), (campaign.contact_filter as CampaignContactFilter)?.limit)) {
      return res.status(403).json(AUDIENCE_NOT_OPEN)
    }
  }

  if (req.method === 'GET') {
    const open = STARTABLE.includes(campaign.status) ? await openBlanks(db, userId, campaign).catch(e => {
      console.error(`[Campaign] blanks not checked id=${id}: ${(e as Error)?.message}`)
      return []
    }) : []
    return res.status(200).json({ campaign: (await withFormerNumbers(db, userId, [campaign]))[0], open_placeholders: open })
  }

  if (req.method === 'PUT') {
    const parsed = updateSchema.safeParse(req.body || {})
    if (!parsed.success) return res.status(400).json({ error: 'Invalid data', details: parsed.error.errors })
    const b = parsed.data
    const prevMeta = (campaign.meta as Meta) || {}
    // Also a campaign the system paused because its text has blanks: filling them in is the only way on.
    const editable = campaign.status === 'paused' && prevMeta.paused_reason === 'open_placeholders' ? ['paused'] : ['draft', 'scheduled']
    // Any other paused campaign cannot be edited, but one whose number was deleted may continue from another number.
    const newNumber = campaign.status === 'paused' && !campaign.instance_id && !!b.instance_id && Object.keys(b).length === 1
    if (!newNumber && !editable.includes(campaign.status)) return res.status(400).json({ error: 'Cannot edit running campaign' })

    const { data: inst } = await db.from('whatsapp_instances').select('*')
      .eq('id', b.instance_id || campaign.instance_id).eq('user_id', userId).maybeSingle()
    if (!inst && b.instance_id) return res.status(400).json({ error: 'Instance not found' })
    if (!(await mayUseNumber(b.instance_id || campaign.instance_id))) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })

    let scheduledAt: string | null | undefined = b.scheduled_at === null ? null : undefined
    if (b.scheduled_at) {
      scheduledAt = parseScheduledAt(b.scheduled_at, await userTimeZone(db, userId))
      if (!scheduledAt) return res.status(400).json({ error: 'Invalid scheduled_at (use an ISO date-time)' })
      if (scheduledInPast(scheduledAt)) return res.status(400).json({ error: 'scheduled_at is in the past', code: 'scheduled_in_past' })
    }
    // A new rev: a sender that already read the old text cannot claim the campaign.
    const nextMeta: Record<string, unknown> = { ...prevMeta, rev: (Number(prevMeta.rev) || 0) + 1 }
    if (b.instance_id && nextMeta.paused_reason === 'number_removed') nextMeta.paused_reason = undefined
    if (b.template_language !== undefined) nextMeta.template_language = b.template_language || undefined
    if (b.template_param_names !== undefined) nextMeta.template_param_names = b.template_param_names?.length ? b.template_param_names : undefined
    if (b.template_variables !== undefined) nextMeta.template_variables_explicit = Array.isArray(b.template_variables) || undefined
    if (b.template_header_format !== undefined) nextMeta.template_header_format = b.template_header_format || undefined
    if (b.template_header_params !== undefined) nextMeta.template_header_params = b.template_header_params?.length ? b.template_header_params : undefined
    if (b.template_button_params !== undefined) nextMeta.template_button_params = b.template_button_params?.length ? b.template_button_params : undefined

    // A draft may keep its blanks for later; these start by themselves or are waiting for exactly this.
    const textChanged = b.message !== undefined || b.template_name !== undefined || b.template_variables !== undefined
      || b.template_header_params !== undefined || b.template_button_params !== undefined
    if (textChanged && inst && campaign.status !== 'draft') {
      const edited = {
        message: b.message ?? campaign.message, template_name: b.template_name !== undefined ? b.template_name : campaign.template_name,
        template_variables: b.template_variables !== undefined ? b.template_variables : campaign.template_variables, meta: nextMeta,
      }
      const open = await campaignBlanks(db, userId, edited, resolveProvider(inst) === 'wa_web')
      if (open.length) return res.status(400).json(openPlaceholdersError(open))
      nextMeta.paused_reason = undefined
    }

    const { data, error } = await writeCampaignCompat({
      name: b.name, message: b.message, media_url: b.media_url, scheduled_at: scheduledAt,
      delay_seconds: b.delay_seconds,
      ...(b.instance_id ? { instance_id: b.instance_id, ...(campaign.former_instance_id ? { former_instance_id: null } : {}) } : {}),
      ...(b.template_name !== undefined ? { template_name: b.template_name || null } : {}),
      ...(b.template_language !== undefined ? { template_language: b.template_language || null } : {}),
      ...(b.template_variables !== undefined ? { template_variables: b.template_variables ?? null } : {}),
      meta: JSON.parse(JSON.stringify(nextMeta)),
      updated_at: new Date().toISOString(),
    }, row => db.from('campaigns').update(row).eq('id', id).eq('user_id', userId).in('status', newNumber ? ['paused'] : editable).select().maybeSingle())
    if (error) {
      console.error('[Campaign] update error:', error.message)
      return res.status(500).json({ error: 'Failed to update campaign' })
    }
    if (!data) return res.status(409).json({ error: 'Cannot edit running campaign' })
    return res.status(200).json({ campaign: withTemplateFields(data) })
  }

  if (req.method === 'POST') {
    const { action } = req.body || {}

    if (action === 'start') {
      if (!(await mayUseNumber(campaign.instance_id))) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })
      return startCampaign()
    }

    if (action === 'pause') {
      // Running (incl. between batches) or queued campaigns can be paused.
      // Only the status changes: the sender notices it before its next
      // message, saves its position and stops.
      const { data, error } = await db.from('campaigns')
        .update({ status: 'paused', updated_at: new Date().toISOString() })
        .eq('id', id).eq('user_id', userId).in('status', ['running', 'scheduled']).select('id')
      if (error) {
        console.error('[Campaign] pause error:', error.message)
        return res.status(500).json({ error: 'Failed to pause campaign' })
      }
      if (!data?.length) return res.status(409).json({ error: 'Cannot pause', code: 'invalid_transition', status: campaign.status })
      return res.status(200).json({ success: true, status: 'paused' })
    }

    if (action === 'cancel') {
      // Stop for good. Clearing run_id makes an in-flight sender's next write
      // miss, so it stops before its next message.
      const meta: Meta = { ...(campaign.meta || {}), cancelled: true, run_id: null, lock_until: null, continuation: false }
      const { data, error } = await db.from('campaigns')
        .update({ status: 'failed', completed_at: new Date().toISOString(), updated_at: new Date().toISOString(), meta })
        .eq('id', id).eq('user_id', userId).in('status', ['draft', 'scheduled', 'running', 'paused']).select('id')
      if (error) {
        console.error('[Campaign] cancel error:', error.message)
        return res.status(500).json({ error: 'Failed to cancel campaign' })
      }
      if (!data?.length) return res.status(409).json({ error: 'Cannot cancel', code: 'invalid_transition', status: campaign.status })
      return res.status(200).json({ success: true, status: 'failed', cancelled: true })
    }
    return res.status(400).json({ error: 'Unknown action' })
  }

  if (req.method === 'DELETE') {
    if (campaign.status === 'running') return res.status(400).json({ error: 'Pause campaign before deleting' })
    const { data, error } = await db.from('campaigns').delete().eq('id', id).eq('user_id', userId).neq('status', 'running').select('id')
    if (error) {
      console.error('[Campaign] delete error:', error.message)
      return res.status(500).json({ error: 'Failed to delete campaign' })
    }
    if (!data?.length) return res.status(409).json({ error: 'Pause campaign before deleting' })
    // The monthly campaign limit counts campaigns CREATED this month, deleted
    // ones included (lib/middleware.ts checkPlanLimit reads these entries).
    await logAction({
      userId, action: 'campaign_deleted', resource: 'campaigns', resourceId: id,
      details: { created_at: new Date(campaign.created_at || Date.now()).toISOString(), name: String(campaign.name || '').slice(0, 200) },
    })
    return res.status(200).json({ success: true })
  }

  return res.status(405).json({ error: 'Method not allowed' })

  // ─────────────────────────────────────────────────────────────────────────
  // Sending
  //
  // One invocation sends one batch (≤ BATCH_BUDGET_MS), then hands over:
  //  - the campaign stays 'running' between batches (meta.continuation), so
  //    the UI keeps showing progress and Pause;
  //  - meta.run_id + meta.lock_until form a lease: only the invocation that
  //    holds it may send or write progress, and a new one can only claim the
  //    campaign once the lease is released or has run out (a killed
  //    invocation's lease always runs out: LEASE_MS > the function limit);
  //  - the next batch is started by this invocation (short delays) or by the
  //    scheduler, which also resumes 'running' campaigns whose lease ran out
  //    (pages/api/campaigns/scheduler.ts).
  // Contacts are walked in `id` order with a keyset cursor
  // (meta.last_contact_id) saved after every message, so nothing is skipped
  // or sent twice between batches. meta.sending_contact_id is written before
  // each message: an invocation that is killed in between leaves it behind,
  // and that contact is then reported as "not confirmed" instead of getting
  // the message again. Counters are atomic increments
  // (lib/campaign-counters.ts) — never written from in-memory totals.
  // When the number, the template or Meta refuses every message, or the batch
  // breaks off on an error, the campaign stays 'running' with
  // meta.down_since / down_reason: the scheduler tries again every minute and
  // pauses it after NUMBER_DOWN_GRACE_MS (schedulerVerdict).
  // ─────────────────────────────────────────────────────────────────────────
  async function startCampaign() {
    const meta: Meta = (campaign.meta as Meta) || {}
    const now = Date.now()
    const isContinuation = campaign.status === 'running'

    if (isSystemCall) {
      // Scheduler / chained call: a due scheduled campaign, or a running one
      // whose sender has finished its batch or died.
      if (campaign.status === 'scheduled') {
        if (campaign.scheduled_at && Date.parse(campaign.scheduled_at) > now + 5000) return res.status(409).json({ error: 'Not due yet', code: 'not_due' })
      } else if (campaign.status === 'running') {
        const lockUntil = meta.lock_until ? Date.parse(meta.lock_until) : 0
        if (req.body?.continuation && lockUntil > now && lockUntil - now <= CHAIN_MAX_WAIT_MS) {
          // Chained batch: wait out the rest of the delay, then claim.
          await sleep(lockUntil - now + 50)
        } else if (!runnerLeaseExpired(campaign, now)) {
          return res.status(409).json({ error: 'Campaign is already being sent', code: 'campaign_busy' })
        }
      } else {
        return res.status(409).json({ error: 'Cannot start', code: 'invalid_transition' })
      }
    } else {
      if (campaign.status === 'running') {
        if (!runnerLeaseExpired(campaign, now)) return res.status(409).json({ error: 'Campaign is already running or cannot be started' })
      } else if (!STARTABLE.includes(campaign.status)) {
        return res.status(400).json({ error: 'Cannot start' })
      } else if (meta.lock_until && Date.parse(meta.lock_until) > now && !meta.continuation) {
        // Paused a moment ago: the previous sender has not stopped yet.
        // (Between two batches — meta.continuation — no sender is alive.)
        return res.status(409).json({ error: 'Campaign is still stopping — try again in a few seconds', code: 'campaign_busy' })
      }
    }

    // Suspended or deleted account: nothing more goes out, and every campaign of it is paused with the reason.
    if (await isAccountSuspended(userId, { fresh: true })) {
      await stopSuspendedAccount(userId)
      return res.status(403).json(ACCOUNT_SUSPENDED_ERROR)
    }
    if (!campaign.instance_id && !isSystemCall) {
      return res.status(400).json({ error: 'The WhatsApp number of this campaign was deleted. Connect it again or choose another number.', code: 'number_removed' })
    }

    // Not sendable as it is: told to the person who starts it; a campaign that
    // would start by itself is paused and its owner is notified.
    const refuse = async (body: { error: string; code: 'audience_required' | 'open_placeholders' }) => {
      if (isSystemCall) await holdCampaign(db, campaign, body.code)
      return res.status(isSystemCall ? 409 : 400).json(body)
    }

    // Audience: all contacts, tags, or a segment's rules (copied at creation)
    const filter = campaign.contact_filter as CampaignContactFilter
    if (!hasCampaignAudience(filter)) return refuse({ ...AUDIENCE_REQUIRED, code: 'audience_required' })

    // The instance must belong to the campaign owner
    const { data: instance, error: instanceErr } = campaign.instance_id
      ? await db.from('whatsapp_instances').select('*').eq('id', campaign.instance_id).eq('user_id', userId).maybeSingle()
      : { data: null, error: null }
    if (instanceErr) return res.status(500).json({ error: 'Failed to start campaign' })
    if (!instance) return res.status(400).json({ error: 'Instance not found' })
    if (!isConnectedStatus(instance.status)) {
      console.log(`[Campaign] ABORT: instance not connected status=${instance.status}`)
      return res.status(400).json({ error: `Instance not connected (status: ${instance.status})`, code: 'instance_disconnected' })
    }
    // ONLY trust instance_type — the 'type' column is legacy and may contain wrong values
    const provider = resolveProvider(instance)
    const isWAWeb = provider === 'wa_web'

    // One campaign at a time per WhatsApp number: another one sending (or
    // between batches) from this number → queue this one behind it. A start by
    // the owner counts from now; a due campaign keeps its own time. Two that
    // are both 'running' (claimed at the same moment): the smaller id goes on.
    const queuedRow = { status: 'scheduled', scheduled_at: isSystemCall && campaign.status === 'scheduled' ? campaign.scheduled_at : new Date().toISOString() }
    const queuedMeta = { queued_reason: 'instance_busy', ...(isSystemCall ? {} : { start_now: true, paused_reason: null }) }
    const queuedAnswer = { success: true, queued: true, done: false, code: 'instance_busy', message: 'Queued — another campaign is sending from this number' }
    let othersQ = db.from('campaigns').select('id').eq('instance_id', campaign.instance_id).eq('status', 'running').neq('id', id)
    if (isContinuation) othersQ = othersQ.lt('id', id)
    const { data: others, error: othersErr } = await othersQ.limit(1)
    if (othersErr) return res.status(500).json({ error: 'Failed to start campaign' })
    if (others?.length) {
      if (!isContinuation && !(await updateCampaignIfUnchanged(db, campaign, queuedRow, queuedMeta))) {
        return res.status(409).json({ error: 'Campaign is already running or cannot be started', code: 'campaign_busy' })
      }
      return res.status(200).json(queuedAnswer)
    }

    // Total audience — exact count, no 1000-row truncation. A failed count
    // must not look like an empty audience (that would complete the campaign).
    const { count: totalCount, error: countErr } = await applyCampaignFilter(db.from('contacts').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('is_blocked', false).eq('opted_out', false), filter)
    if (countErr || totalCount === null || totalCount === undefined) {
      console.error(`[Campaign] audience count failed id=${id}: ${countErr?.message || 'no count'}`)
      return res.status(500).json({ error: 'Failed to count recipients', code: 'count_failed' })
    }
    const totalContacts = totalCount

    const isFreshStart = campaign.status === 'draft'
    let cursor: string | null = isFreshStart ? null : (meta.last_contact_id || null)
    let processedTotal = isFreshStart ? 0 : (Number(meta.offset) || 0)
    let reengagementBlocked = isFreshStart ? 0 : (Number(meta.reengagement_blocked) || 0)

    // Backward compatibility: campaigns paused/rescheduled by an old version
    // stored only a numeric `meta.offset` into an unordered list. Skip every
    // contact that already got an outbound message on this instance since the
    // campaign started; after this batch the keyset cursor takes over.
    let legacySkip: Set<string> | null = null
    if (!isFreshStart && !meta.last_contact_id && Number(meta.offset) > 0 && !meta.deferred_phase) {
      legacySkip = new Set<string>()
      const since = campaign.started_at || campaign.created_at
      for (let from = 0; ; from += 1000) {
        const { data: rows } = await db.from('messages').select('id, contact_id')
          .eq('user_id', userId).eq('instance_id', campaign.instance_id)
          .eq('direction', 'outbound').gte('created_at', since)
          .not('contact_id', 'is', null)
          .order('id').range(from, from + 999)
        for (const r of rows || []) legacySkip.add(r.contact_id as string)
        if (!rows || rows.length < 1000) break
      }
      console.log(`[Campaign] legacy resume offset=${meta.offset} skip=${legacySkip.size}`)
    }

    // Warm-up cap, budget, quiet hours / Ramadan, best send time, A/B test
    // (lib/number-health). Without them nobody may get a message (parked
    // recipients would be walked from the start again): try again later.
    let gate: CampaignGate
    let open: string[]
    let linkCodes: Set<string>
    try {
      gate = await createCampaignGate({ db, userId, campaign, instance, isWAWeb, totalContacts })
      const b = gate.overrides('B')
      open = await campaignBlanks(db, userId, campaign, isWAWeb, b)
      linkCodes = await ownLinkCodes(db, userId, [campaign.message, ...(campaign.template_variables || []), b.message, ...(b.templateVariables || [])].join('\n'))
    } catch (e) {
      console.error(`[Campaign] send rules not loaded id=${id}: ${(e as Error)?.message}`)
      return res.status(500).json({ error: 'Failed to load the send rules', code: 'gate_failed' })
    }
    if (open.length) return refuse(openPlaceholdersError(open))

    // ── Claim the lease (atomic: only one invocation wins) ─────────────
    const runId = uuidv4()
    let rev = (Number(meta.rev) || 0) + 1
    const claimedAt = new Date()
    let runMeta: Meta = {
      ...meta,
      run_id: runId,
      rev,
      lock_until: new Date(claimedAt.getTime() + LEASE_MS).toISOString(),
      last_progress_at: claimedAt.toISOString(),
      continuation: false,
      queued_reason: null,
      paused_reason: null,
      start_now: null,
      error: null,
      // Tried again by the system: the time since the first refusal counts on.
      ...(isSystemCall && meta.down_reason ? {} : { down_since: null, down_reason: null, unavailable_tries: null }),
      ...(isFreshStart ? { last_contact_id: null, offset: 0, reengagement_blocked: 0 } : {}),
    }
    let claimQ = db.from('campaigns').update({
      status: 'running',
      started_at: campaign.started_at || claimedAt.toISOString(),
      total_contacts: totalContacts,
      updated_at: claimedAt.toISOString(),
      meta: runMeta,
      ...(isFreshStart ? { sent_count: 0, failed_count: 0, delivered_count: 0, read_count: 0 } : {}),
    }).eq('id', id).eq('user_id', userId).in('status', isContinuation ? ['running'] : STARTABLE)
    // Optimistic check on the row version we read: a sender that wrote its
    // final position after our read makes this claim miss (retry later).
    claimQ = meta.rev !== undefined && meta.rev !== null ? claimQ.eq('meta->>rev', String(meta.rev)) : claimQ.is('meta->>rev', null)
    const { data: claimed, error: claimErr } = await claimQ.select('id')
    if (claimErr) {
      console.error(`[Campaign] claim failed id=${id}: ${claimErr.message}`)
      return res.status(500).json({ error: 'Failed to start campaign' })
    }
    if (!claimed?.length) {
      return res.status(409).json({ error: 'Campaign is already running or cannot be started', code: 'campaign_busy' })
    }

    // Two campaigns of the same number claimed at the same moment: the one
    // with the larger id steps back and waits.
    {
      const { data: rivals } = await db.from('campaigns').select('id')
        .eq('instance_id', campaign.instance_id).eq('status', 'running').neq('id', id).lt('id', id).limit(1)
      if (rivals?.length) {
        await db.from('campaigns').update({
          ...queuedRow, started_at: campaign.started_at,
          meta: { ...runMeta, run_id: null, lock_until: null, rev: rev + 1, ...queuedMeta },
        }).eq('id', id).eq('meta->>run_id', runId)
        return res.status(200).json(queuedAnswer)
      }
    }

    // Write meta only while we still hold the lease.
    const writeMeta = async (patch: Meta, extra: Record<string, unknown> = {}, statusIn?: string[]): Promise<boolean> => {
      rev++
      const nextMeta = { ...runMeta, sending_contact_id: null, ...patch, rev, reengagement_blocked: reengagementBlocked, last_contact_id: cursor, offset: processedTotal }
      let q = db.from('campaigns').update({ meta: nextMeta, updated_at: new Date().toISOString(), ...extra })
        .eq('id', id).eq('meta->>run_id', runId)
      if (statusIn) q = q.in('status', statusIn)
      const { data, error } = await q.select('id')
      if (error) {
        console.error(`[Campaign] progress write failed id=${id}: ${error.message}`)
        throw new Error(`progress write failed: ${error.message}`)
      }
      if (data?.length) runMeta = nextMeta
      return !!data?.length
    }
    /** Our progress writes replace the reason stored when the account was suspended, so the last one repeats it. */
    const suspendedReason = async (): Promise<Meta> => (await isAccountSuspended(userId, { fresh: true })) ? { paused_reason: ACCOUNT_SUSPENDED_ERROR.code } : {}
    const currentState = async (): Promise<{ status: string | null; ours: boolean }> => {
      const { data, error } = await db.from('campaigns').select('status, meta').eq('id', id).maybeSingle()
      if (error) throw new Error(`status read failed: ${error.message}`)
      return { status: data?.status || null, ours: (data?.meta as Meta | null)?.run_id === runId }
    }

    if (totalContacts === 0) {
      await writeMeta({ lock_until: null, run_id: null, continuation: false }, { status: 'completed', completed_at: new Date().toISOString() })
      await emitWebhookEvent(userId, 'campaign_completed', {
        campaign_id: id, name: campaign.name, status: 'completed', total: 0, sent: 0, failed: 0,
        completed_at: new Date().toISOString(),
      })
      return res.status(200).json({ success: true, done: true, sent: 0, failed: 0, message: 'No contacts found' })
    }

    console.log(`[Campaign] start id=${id} run=${runId} provider=${provider} fresh=${isFreshStart} continuation=${isContinuation} cursor=${cursor || 'none'} total=${totalContacts}`)

    // Cloud API: the campaign's template for everybody. A campaign with its own
    // text sends it as it is inside the 24-hour window; the other customers get
    // it inside this template, if the number's account has it (looked up at
    // send time: the admin can change the setting).
    const textTemplate = !isWAWeb && !campaign.template_name ? await freeTextTemplate(instance) : null
    const templateUsed = campaign.template_name || textTemplate?.name
    if (!isWAWeb && templateUsed && runMeta.template_used !== templateUsed) runMeta = { ...runMeta, template_used: templateUsed }

    const delayMs = Math.max(0, Number(campaign.delay_seconds) || 3) * 1000
    // Deadline counted from the start of this request (the function limit is too).
    const elapsed = () => Date.now() - handlerStartedAt
    let processedInBatch = 0
    let stopReason: 'exhausted' | 'status' | 'lost_lease' | 'budget' | 'plan_limit' | 'gate' | 'refused' = 'budget'
    let externalStatus: string | null = null
    let refusedReason: string | null = null
    let gateStop: Extract<GateDecision, { kind: 'stop' }> | null = null

    const fetchPage = async (after: string | null): Promise<CampaignContact[]> => {
      if (gate.deferredPhase) return gate.fetchDeferredPage(after, CONTACT_PAGE_SIZE)
      let q = applyCampaignFilter(db.from('contacts').select('id, phone, name, variables')
        .eq('user_id', userId).eq('is_blocked', false).eq('opted_out', false), filter)
      if (after) q = q.gt('id', after)
      const { data, error } = await q.order('id', { ascending: true }).limit(CONTACT_PAGE_SIZE)
      if (error) throw new Error(`contacts query failed: ${error.message}`)
      await gate.prepare((data || []) as CampaignContact[])
      return (data || []) as CampaignContact[]
    }

    const templateLangBase: string | null = campaign.template_language || meta.template_language || null
    const templateVarsBase: string[] = Array.isArray(campaign.template_variables) ? campaign.template_variables.map(String) : []
    const paramNames: string[] | null = Array.isArray(meta.template_param_names) ? meta.template_param_names : null
    const explicitVars = meta.template_variables_explicit === true
    const headerFormat: string | null = typeof meta.template_header_format === 'string' ? meta.template_header_format : null
    const headerParams: string[] | null = Array.isArray(meta.template_header_params) ? meta.template_header_params.map(String) : null
    const buttonParams: Array<{ index: number; text: string }> | null = Array.isArray(meta.template_button_params) ? meta.template_button_params : null
    const mediaUrl: string | null = typeof campaign.media_url === 'string' && campaign.media_url ? campaign.media_url : null
    const mediaKind = isWAWeb && mediaUrl ? guessMediaType(mediaUrl) : null
    const sendReserveMs = mediaKind ? MEDIA_SEND_RESERVE_MS : SEND_RESERVE_MS

    /** Failed recipient: always a messages row (so report counts match) + the failed counter. */
    const recordFailure = async (contact: CampaignContact, errMsg: string, type: string, extraMeta: Record<string, unknown> = {}) => {
      const { error: failInsertErr } = await db.from('messages').insert({
        id: uuidv4(), user_id: userId, instance_id: campaign.instance_id,
        contact_id: contact.id, campaign_id: id,
        wa_message_id: uuidv4(), direction: 'outbound', to_phone: contact.phone || null,
        type: storedMessageType(type).type, content: campaign.template_name || campaign.message, status: 'failed',
        meta: { error: errMsg, source: 'campaign', ...extraMeta },
      })
      if (failInsertErr) console.log(`[Campaign] failed message insert warn: ${failInsertErr.message}`)
      await incrementCampaignCounters(db, id, { failed: 1 })
    }

    /**
     * Send to one contact. Nothing is recorded, and the contact stays next in
     * line, for 'plan_limit' / 'budget_cap' (the account's limit) and 'refused'
     * (refusedReason: the number or the template refuses every message).
     */
    const sendOne = async (contact: CampaignContact, ov: SendOverride = {}): Promise<'sent' | 'failed' | 'plan_limit' | 'budget_cap' | 'account_suspended' | 'refused'> => {
      // A/B variant B overrides the message / template (same header and buttons).
      const chosenTemplate = ov.templateName || campaign.template_name || null
      const templateLang = ov.templateLanguage || templateLangBase
      const templateVars = ov.templateVariables || templateVarsBase
      const rawPhone = contact.phone || ''
      if (rawPhone.includes('@lid') || rawPhone.includes('@newsletter') || rawPhone.includes('@broadcast')) {
        await recordFailure(contact, 'Invalid phone number', 'text', { code: 'invalid_phone' })
        return 'failed'
      }
      // Validate and normalize phone (E.164 — digits only, starts with country code)
      const cleanPhone = rawPhone.replace(/[^0-9]/g, '')
      if (cleanPhone.length < 7 || cleanPhone.length > 15) {
        await recordFailure(contact, 'Invalid phone number', 'text', { code: 'invalid_phone' })
        return 'failed'
      }

      let payloadType = isWAWeb ? mediaKind || 'text' : 'template'
      try {
        // Build personalized message ({{name}}, {{phone}}, {{<variable>}})
        const vars = { name: contact.name, phone: cleanPhone, variables: contact.variables }
        const msg = personalize(ov.message ?? campaign.message ?? '', vars).trim()
        // The recipient's own short links, unless the text would then be longer than WhatsApp takes
        const ownLinks = (text: string, max = 4096) => {
          const own = linksForContact(text, contact.id, linkCodes)
          return own.length > max ? text : own
        }
        let r: { messageId: string | null; error?: string; blocked?: string; errorCode?: string }

        if (isWAWeb) {
          // The server must answer while there is time left to record the result.
          const timeoutMs = Math.max(1000, FUNCTION_LIMIT_MS - RECORD_RESERVE_MS - elapsed())
          r = mediaUrl
            ? await smartSendMedia({
              userId, instance, to: cleanPhone, mediaUrl, mediaType: payloadType, caption: msg || undefined,
              filename: payloadType === 'document' ? mediaFileName(mediaUrl) : undefined,
              contactId: contact.id, source: 'campaign', campaignId: id, logFailure: false, timeoutMs, recipientText: ownLinks(msg),
            })
            : await smartSendWAWeb({
              userId, instanceId: instance.id,
              to: cleanPhone, text: msg, recipientText: ownLinks(msg), contactId: contact.id,
              source: 'campaign', campaignId: id, logFailure: false, timeoutMs,
            })
        } else {
          const plainText = !chosenTemplate && await isInWindow(userId, cleanPhone, instance.id)
          if (!plainText && !chosenTemplate && !textTemplate) {
            reengagementBlocked++
            await recordFailure(contact, 'outside_window', 'text', { code: 'outside_window' })
            return 'failed'
          }
          const sentLang = chosenTemplate ? templateLang : textTemplate?.language
          let bodyParams: Array<{ type: string; text: string; parameter_name?: string }>
          if (!chosenTemplate) {
            bodyParams = (textTemplate?.params || []).map(name => ({
              type: 'text', parameter_name: name, text: cleanTemplateParam(name === 'customer_name' ? contact.name || customerWord(sentLang) : ownLinks(msg, 1024)),
            }))
          } else if (templateVars.length > 0 || explicitVars) {
            // Positional {{1}}, {{2}} … or named params, personalised per contact
            bodyParams = buildTemplateBodyParams(templateVars.map(v => ownLinks(v, 1024)), vars, paramNames, sentLang)
          } else {
            // Legacy campaigns (no variables saved): one {{customer_name}}
            bodyParams = [{ type: 'text', parameter_name: 'customer_name', text: cleanTemplateParam(contact.name || customerWord(sentLang)) }]
          }
          const components = buildTemplateComponents({ bodyParams, headerFormat, headerParams, mediaUrl, buttonParams, contact: vars, language: sentLang })

          const sr = await smartSend({
            userId,
            instanceId: instance.id,
            phoneNumberId: instance.phone_number_id,
            accessToken: instance.access_token,
            to: cleanPhone,
            text: msg,
            recipientText: ownLinks(msg),
            contactId: contact.id,
            templateNameOverride: chosenTemplate || textTemplate?.name,
            templateLanguage: sentLang || undefined,
            templateComponents: components,
            forceTemplate: !plainText,
            source: 'campaign',
            campaignId: id,
            // Failures become failed messages rows below (recordFailure).
            logFailure: false,
          })
          payloadType = sr.method === 'template' ? 'template' : 'text'
          if (sr.error?.includes('131047') || sr.error?.includes('Re-engagement')) reengagementBlocked++
          r = sr
        }
        // The plan's monthly message limit: pause the campaign instead of
        // failing every remaining contact (MESSAGE_LIMIT_MODE=enforce only).
        if (r.blocked === 'plan_limit') return 'plan_limit'
        if (r.blocked === 'budget_cap' || r.blocked === 'account_suspended') return r.blocked
        // smartSend reports failures via `error` instead of throwing
        if (r.error && !r.messageId) {
          const reason = failureReason(r.errorCode)
          // The template around a campaign's own text is ours to choose: without it only this customer is out of reach.
          if (EVERY_RECIPIENT_REASONS.has(reason) && (chosenTemplate || !reason.startsWith('template_'))) { refusedReason = reason; return 'refused' }
          if (reason === 'meta_unavailable') {
            // Meta is down for a moment: the same contact again at the next try. The third time in a row the
            // campaign goes on without this one, in case it is the reason; is the next one refused too, it waits.
            refusedReason = reason
            runMeta = { ...runMeta, unavailable_tries: (Number(runMeta.unavailable_tries) || 0) + 1 }
            if (runMeta.unavailable_tries !== 3) return 'refused'
          }
          await recordFailure(contact, r.error, payloadType, r.blocked || r.errorCode ? { code: r.blocked || r.errorCode } : {})
          return 'failed'
        }
        // smartSend / smartSendWAWeb / smartSendMedia already persist the outbound message
        await incrementCampaignCounters(db, id, { sent: 1 })
        return 'sent'
      } catch (e: any) {
        const metaBody = e?.response?.data
        const errMsg = metaBody?.error?.message || e?.message || 'Unknown error'
        const errCode = metaBody?.error?.code
        const errSubcode = metaBody?.error?.error_subcode
        console.error(`[Campaign] FAILED contact=${contact.id} code=${errCode} reason="${String(errMsg).slice(0, 200)}"`)
        if (errCode === 131047) reengagementBlocked++
        await recordFailure(contact, errMsg, payloadType, { code: errCode, subcode: errSubcode })
        return 'failed'
      }
    }

    /** Sleep `ms` in slices, stopping early when the campaign is paused / cancelled / taken over. */
    const sleepWatching = async (ms: number): Promise<boolean> => {
      let left = ms
      while (left > 0) {
        const step = Math.min(left, SLEEP_SLICE_MS)
        await sleep(step)
        left -= step
        if (left > 0) {
          const st = await currentState()
          if (st.status !== 'running' || !st.ours) return false
        }
      }
      return true
    }

    // A write that needs the campaign to be running did not find it so: paused
    // or cancelled by a person, or taken over by another sender.
    const whyStopped = async (): Promise<'status' | 'lost_lease'> => {
      const st = await currentState()
      externalStatus = st.status
      return st.ours ? 'status' : 'lost_lease'
    }

    /** Stay 'running' without a sender: the scheduler tries again at its next tick (schedulerVerdict). */
    const waitForNextTry = (reason: string) => writeMeta({
      lock_until: new Date().toISOString(), continuation: true, sending_contact_id: reason === 'error' ? runMeta.sending_contact_id : null,
      down_since: runMeta.down_since || new Date().toISOString(), down_reason: reason,
    }, {}, ['running'])

    let nextLockUntil: number | null = null
    try {
      // The last sender was cut off while it sent to this contact: the message
      // is on record, or it is not known whether it went out. Never send it again.
      if (!isFreshStart && meta.sending_contact_id) {
        const contactId = String(meta.sending_contact_id)
        const { data: recorded, error: recordedErr } = await db.from('messages').select('id')
          .eq('user_id', userId).eq('contact_id', contactId).eq('campaign_id', id).limit(1)
        const { data: cutOff, error: cutOffErr } = await db.from('contacts').select('id, phone, name, variables')
          .eq('id', contactId).eq('user_id', userId).maybeSingle()
        if (recordedErr || cutOffErr) throw new Error(`last recipient not checked: ${(recordedErr || cutOffErr)?.message}`)
        if (cutOff) {
          if (!recorded?.length) await recordFailure(cutOff as CampaignContact, 'Sending was cut off', mediaKind || 'text', { code: 'not_confirmed' })
          if (gate.active) await gate.afterSend(cutOff as CampaignContact, 'failed')
        }
        cursor = contactId
        processedTotal++
        await writeMeta({ last_progress_at: new Date().toISOString() })
      }

      let page = await fetchPage(cursor)
      outer: while (true) {
        if (!page.length) { stopReason = 'exhausted'; break }
        for (let i = 0; i < page.length; i++) {
          const contact = page[i]
          if (!canSendMore(elapsed(), BATCH_BUDGET_MS, sendReserveMs)) { stopReason = 'budget'; break outer }

          if (legacySkip?.has(contact.id)) { cursor = contact.id; continue }

          const decision = gate.active ? await gate.beforeSend(contact) : { kind: 'send' as const }
          if (decision.kind === 'stop') { stopReason = 'gate'; gateStop = decision; break outer }
          if (decision.kind === 'defer') {
            // Not now for this recipient (quiet hours / Ramadan / best time): parked, sent in a later pass.
            await gate.defer(contact, decision)
            cursor = contact.id
            processedInBatch++
            if (!(await writeMeta({ last_progress_at: new Date().toISOString() }, {}, ['running']))) { stopReason = await whyStopped(); break outer }
            continue
          }
          // Paused / cancelled / another sender took over → stop before sending.
          if (!(await writeMeta({ sending_contact_id: contact.id }, {}, ['running']))) { stopReason = await whyStopped(); break outer }
          const outcome = await sendOne(contact, gate.overrides(decision.variant))
          if (outcome === 'plan_limit') { stopReason = 'plan_limit'; break outer }
          if (outcome === 'budget_cap' || outcome === 'account_suspended') { stopReason = 'gate'; gateStop = { kind: 'stop', reason: outcome }; break outer }
          if (outcome === 'refused') { stopReason = 'refused'; break outer }
          if (gate.active) await gate.afterSend(contact, outcome, decision.variant)
          cursor = contact.id
          processedTotal++
          processedInBatch++

          // Persist the cursor after every message so a crash or timeout
          // never re-sends to contacts already processed.
          const stillDown = outcome === 'failed' && refusedReason === 'meta_unavailable'
          refusedReason = null
          if (!(await writeMeta({ last_progress_at: new Date().toISOString(), ...(stillDown ? {} : { down_since: null, down_reason: null, unavailable_tries: null }) }))) { stopReason = 'lost_lease'; break outer }

          const isLastOnPage = i === page.length - 1
          const maybeMore = !isLastOnPage || page.length === CONTACT_PAGE_SIZE
          if (delayMs > 0 && maybeMore) {
            // Sleep only if the sleep and the next send fit in this
            // invocation; otherwise hand over and let the next batch wait.
            const plan = planSleep(elapsed(), delayMs, BATCH_BUDGET_MS, sendReserveMs)
            if (plan.endBatch) { nextLockUntil = Date.now() + delayMs; stopReason = 'budget'; break outer }
            if (!(await sleepWatching(plan.sleepMs))) { stopReason = await whyStopped(); break outer }
          }
        }
        if (page.length < CONTACT_PAGE_SIZE) { stopReason = 'exhausted'; break }
        page = await fetchPage(cursor)
      }

      const counters = async () => {
        const { data } = await db.from('campaigns').select('sent_count, failed_count').eq('id', id).maybeSingle()
        return { sent: Number(data?.sent_count) || 0, failed: Number(data?.failed_count) || 0 }
      }

      // Recipients parked for later (quiet hours / best time): reschedule instead of completing.
      if (stopReason === 'exhausted' && gate.active) {
        const next = await gate.onExhausted()
        if (next) { cursor = null; stopReason = 'gate'; gateStop = { kind: 'stop', reason: 'deferred', resumeAt: next.resumeAt } }
      }

      if (stopReason === 'gate' && gateStop) {
        const resumeAt = gateStop.resumeAt ? gateStop.resumeAt.toISOString() : null
        await writeMeta(
          { lock_until: null, run_id: null, continuation: false, paused_reason: gateStop.reason, resume_at: resumeAt, deferred_phase: gate.deferredPhase || undefined },
          resumeAt ? { status: 'scheduled', scheduled_at: resumeAt } : { status: 'paused' }, ['running'])
        const { sent, failed } = await counters()
        console.log(`[Campaign] ${resumeAt ? 'RESCHEDULED' : 'PAUSED'} (${gateStop.reason}) id=${id} at ${processedTotal}/${totalContacts}${resumeAt ? ` until ${resumeAt}` : ''}`)
        return res.status(200).json({
          success: true, sent, failed, done: false, status: resumeAt ? 'scheduled' : 'paused', code: gateStop.reason,
          resume_at: resumeAt, offset: processedTotal, total: totalContacts,
        })
      }

      if (stopReason === 'exhausted') {
        const completedAt = new Date().toISOString()
        const ok = await writeMeta({ lock_until: null, run_id: null, continuation: false },
          { status: 'completed', completed_at: completedAt }, ['running', 'paused'])
        const { sent, failed } = await counters()
        if (ok) {
          console.log(`[Campaign] COMPLETE id=${id} sent=${sent} failed=${failed} reengagement_blocked=${reengagementBlocked}`)
          await notifyCampaignComplete(userId, campaign.name, sent, failed)
          await emitWebhookEvent(userId, 'campaign_completed', {
            campaign_id: id, name: campaign.name, status: 'completed', total: totalContacts, sent, failed,
            completed_at: completedAt,
          })
        }
        return res.status(200).json({ success: true, sent, failed, done: true, message: `Campaign completed — sent to ${sent} contacts` })
      }

      if (stopReason === 'plan_limit') {
        await writeMeta({ lock_until: null, run_id: null, continuation: false, paused_reason: 'plan_limit' }, { status: 'paused' }, ['running'])
        const { sent, failed } = await counters()
        console.log(`[Campaign] PAUSED (plan limit) id=${id} at ${processedTotal}/${totalContacts}`)
        return res.status(200).json({
          success: false, sent, failed, done: false, status: 'paused', code: 'plan_limit',
          offset: processedTotal, total: totalContacts,
          error: 'Monthly message limit reached for your plan — campaign paused',
        })
      }

      if (stopReason === 'lost_lease') {
        const { sent, failed } = await counters()
        return res.status(200).json({ success: true, sent, failed, done: false, offset: processedTotal, total: totalContacts, message: 'Stopped — the campaign was changed elsewhere' })
      }

      if (stopReason === 'status') {
        // Paused or cancelled mid-batch: save the position and release the
        // lease, but keep the status the user chose.
        await writeMeta({ lock_until: null, continuation: false, ...(await suspendedReason()) })
        const { sent, failed } = await counters()
        return res.status(200).json({
          success: true, sent, failed, done: false, status: externalStatus,
          offset: processedTotal, total: totalContacts,
          message: `Campaign ${externalStatus} — progress saved at ${processedTotal}/${totalContacts}. Resume with "start" to continue from here.`,
        })
      }

      if (stopReason === 'refused') {
        await waitForNextTry(refusedReason || 'unknown')
        const { sent, failed } = await counters()
        console.log(`[Campaign] WAITING (${refusedReason}) id=${id} at ${processedTotal}/${totalContacts}`)
        return res.status(200).json({
          success: true, sent, failed, done: false, continuing: true, code: 'waiting', reason: refusedReason,
          offset: processedTotal, total: totalContacts, message: `WhatsApp refuses the messages (${refusedReason}) — trying again every minute`,
        })
      }

      // Batch time used up with contacts remaining: stay 'running', release
      // the lease (it ends when the delay before the next message is over)
      // and hand over to the next batch.
      const lockUntil = nextLockUntil && nextLockUntil > Date.now() ? new Date(nextLockUntil).toISOString() : new Date().toISOString()
      const released = await writeMeta({ lock_until: lockUntil, continuation: true, last_progress_at: new Date().toISOString() }, {}, ['running'])
      console.log(`[Campaign] BATCH DONE id=${id} processed=${processedInBatch} total=${processedTotal}/${totalContacts} — continuing`)
      if (released && (Date.parse(lockUntil) - Date.now()) <= CHAIN_MAX_WAIT_MS) await kickContinuation(id)
      // Paused in the last moment of the batch.
      if (!released) await writeMeta({ lock_until: null, continuation: false, ...(await suspendedReason()) }, {}, ['paused'])
      const { sent, failed } = await counters()
      return res.status(200).json({
        success: true, sent, failed, done: false, continuing: true,
        offset: processedTotal, total: totalContacts,
        message: `Batch sent ${processedInBatch} (${processedTotal}/${totalContacts}) — continuing`,
      })
    } catch (loopErr: any) {
      console.error(`[Campaign] LOOP ERROR id=${id}: ${loopErr?.message}`)
      try {
        await waitForNextTry('error')
      } catch { /* the lease runs out by itself */ }
      return res.status(200).json({
        success: true, done: false, continuing: true, code: 'waiting', reason: 'error',
        offset: processedTotal, total: totalContacts, message: 'Interrupted by an internal error — trying again every minute',
      })
    }
  }
}
