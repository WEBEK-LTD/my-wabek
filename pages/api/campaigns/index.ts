import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { checkPlanLimit } from '@/lib/middleware'
import { applyCampaignFilter, hasCampaignAudience, type CampaignContactFilter } from '@/lib/segments'
import { ownAudience, recordAccess } from '@/lib/governance/scope'
import {
  AUDIENCE_REQUIRED, parseScheduledAt, scheduledInPast, campaignTemplateFields, campaignTemplateExtraFields, campaignMediaUrl,
  campaignBlanks, openPlaceholdersError, resolveContactFilter, userTimeZone, writeCampaignCompat, withTemplateFields,
} from '@/lib/campaign-templates'
import { resolveProvider } from '@/lib/wa-smart-send'
import { v4 as uuidv4 } from 'uuid'
import { isMissingDbObject } from '@/lib/db-compat'
import { selectAll } from '@/lib/reports/server'

const createSchema = z.object({
  name: z.string().min(1).max(200),
  instance_id: z.string().uuid(),
  message: z.string().min(1),
  media_url: campaignMediaUrl.optional(),
  // { all: true } | { tags: [...] } | { segment_id }; everybody only when asked for
  contact_filter: z.object({
    tags: z.array(z.string().max(100)).max(50).optional(),
    tag_operator: z.enum(['any', 'all']).optional(),
    all: z.boolean().optional(),
    segment_id: z.string().uuid().optional(),
  }).default({}),
  segment_id: z.string().uuid().optional(),
  // ISO with offset (preferred) or a datetime-local value (user's time zone)
  scheduled_at: z.string().max(40).optional(),
  delay_seconds: z.number().min(1).max(60).default(3),
  ...campaignTemplateFields,
  ...campaignTemplateExtraFields,
})

// Meta keys copied when a campaign is duplicated (its settings, not its progress).
const COPY_META_KEYS = [
  'template_name', 'template_language', 'template_variables', 'template_param_names', 'template_variables_explicit',
  'template_header_format', 'template_header_params', 'template_button_params',
]

/** Smart sending settings a copy keeps; the state and the result of its A/B test stay behind. */
const COPY_OPTIONS = ['respect_send_rules', 'use_best_time', 'ab_enabled', 'ab_test_percent', 'ab_wait_hours', 'ab_metric', 'ab_variant_b']

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'campaigns')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    let rows: Record<string, any>[]
    try {
      rows = await selectAll(db.from('campaigns').select('*').eq('user_id', user.userId).order('created_at', { ascending: false }).order('id'), 3000)
    } catch (e) {
      console.error('[campaigns] list error:', (e as Error)?.message)
      return res.status(500).json({ error: 'Failed to load campaigns' })
    }
    return res.status(200).json({ campaigns: rows.map(c => withTemplateFields(c)) })
  }

  if (req.method === 'POST') {
    const { allowed, limit } = await checkPlanLimit(user.userId, 'campaigns')
    if (!allowed) {
      return res.status(403).json({
        error: 'Plan limit reached',
        detail: limit === 0
          ? 'Campaigns are not available on your current plan. Please upgrade to create campaigns.'
          : `You've reached your monthly campaign limit (${limit}). Please upgrade your plan to create more.`,
        upgrade_required: true,
      })
    }

    // POST { duplicate_of: <campaign id> } → a new draft with the same settings.
    if (req.body && typeof req.body.duplicate_of === 'string') {
      const srcId = req.body.duplicate_of
      if (!/^[0-9a-f-]{36}$/i.test(srcId)) return res.status(400).json({ error: 'Invalid data' })
      const { data: src, error: srcErr } = await db.from('campaigns').select('*').eq('id', srcId).eq('user_id', user.userId).maybeSingle()
      if (srcErr) return res.status(500).json({ error: 'Failed to create campaign' })
      if (!src) return res.status(404).json({ error: 'Campaign not found' })
      if (src.instance_id && !(await memberMayUseInstance(db, user, src.instance_id))) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })
      const { data: options, error: optErr } = await db.from('campaign_send_options').select(COPY_OPTIONS.join(', ')).eq('campaign_id', src.id).eq('user_id', user.userId).maybeSingle()
      if (optErr && !isMissingDbObject(optErr)) return res.status(500).json({ error: 'Failed to create campaign' })
      const srcMeta = (src.meta || {}) as Record<string, unknown>
      const meta: Record<string, unknown> = {}
      for (const k of COPY_META_KEYS) if (srcMeta[k] !== undefined && srcMeta[k] !== null) meta[k] = srcMeta[k]
      if (!hasCampaignAudience(src.contact_filter as CampaignContactFilter)) return res.status(400).json(AUDIENCE_REQUIRED)
      const filter = ownAudience(await recordAccess(user), src.contact_filter as CampaignContactFilter)
      const { count, error: cntErr } = await applyCampaignFilter(
        db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', user.userId).eq('is_blocked', false).eq('opted_out', false),
        filter)
      if (cntErr) console.error('[campaigns] duplicate count error:', cntErr.message)
      const suffix = typeof req.body.name_suffix === 'string' ? req.body.name_suffix.slice(0, 40) : ' (copy)'
      const { data, error } = await writeCampaignCompat({
        id: uuidv4(),
        user_id: user.userId,
        instance_id: src.instance_id,
        ...(!src.instance_id && src.former_instance_id ? { former_instance_id: src.former_instance_id } : {}),
        name: `${String(src.name || '').slice(0, 200 - suffix.length)}${suffix}`,
        message: src.message,
        media_url: src.media_url || null,
        contact_filter: filter,
        delay_seconds: src.delay_seconds || 3,
        ...(src.template_name !== undefined ? { template_name: src.template_name ?? null } : {}),
        ...(src.template_language !== undefined ? { template_language: src.template_language ?? null } : {}),
        ...(src.template_variables !== undefined ? { template_variables: src.template_variables ?? null } : {}),
        scheduled_at: null,
        status: 'draft',
        total_contacts: count || 0,
        sent_count: 0, delivered_count: 0, read_count: 0, failed_count: 0,
        meta: { ...meta, duplicated_from: src.id },
      }, row => db.from('campaigns').insert(row).select().single())
      if (error) {
        console.error('[campaigns] duplicate error:', error.message)
        return res.status(500).json({ error: 'Failed to create campaign' })
      }
      if (options) {
        // The gate reads them at the start: a copy without them would send in quiet hours, or without its A/B test.
        const copied = await db.from('campaign_send_options').insert({ ...(options as unknown as Record<string, unknown>), campaign_id: data.id, user_id: user.userId })
        if (copied.error) {
          console.error('[campaigns] duplicate options error:', copied.error.message)
          await db.from('campaigns').delete().eq('id', data.id).eq('user_id', user.userId)
          return res.status(500).json({ error: 'Failed to create campaign' })
        }
      }
      return res.status(201).json({ campaign: withTemplateFields(data) })
    }

    try {
      const body = createSchema.parse(req.body)

      // The instance must belong to this account
      const { data: inst } = await db.from('whatsapp_instances').select('*')
        .eq('id', body.instance_id).eq('user_id', user.userId).maybeSingle()
      if (!inst) return res.status(400).json({ error: 'Instance not found' })
      if (!(await memberMayUseInstance(db, user, inst.id))) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })

      let scheduledAt: string | undefined
      if (body.scheduled_at) {
        const parsed = parseScheduledAt(body.scheduled_at, await userTimeZone(db, user.userId))
        if (!parsed) return res.status(400).json({ error: 'Invalid scheduled_at (use an ISO date-time)' })
        if (scheduledInPast(parsed)) return res.status(400).json({ error: 'scheduled_at is in the past', code: 'scheduled_in_past' })
        scheduledAt = parsed
      }

      const resolved = await resolveContactFilter(db, user.userId, body.contact_filter, body.segment_id, await recordAccess(user))
      if ('error' in resolved) return res.status(400).json(resolved)
      const contactFilter = resolved.filter

      // Count targeted contacts
      const contactQuery = applyCampaignFilter(
        db.from('contacts').select('*', { count: 'exact', head: true }).eq('user_id', user.userId).eq('is_blocked', false).eq('opted_out', false),
        contactFilter)
      const { count } = await contactQuery

      const { segment_id: _sid, template_param_names, template_header_format, template_header_params, template_button_params, ...fields } = body
      const row = {
        id: uuidv4(),
        user_id: user.userId,
        ...fields,
        template_language: body.template_language || null,
        template_variables: body.template_variables ?? null,
        contact_filter: contactFilter,
        scheduled_at: scheduledAt || null,
        status: scheduledAt ? 'scheduled' : 'draft',
        total_contacts: count || 0,
        sent_count: 0,
        delivered_count: 0,
        read_count: 0,
        failed_count: 0,
        meta: {
          ...(body.template_language ? { template_language: body.template_language } : {}),
          ...(template_param_names?.length ? { template_param_names } : {}),
          // An explicit (possibly empty) variables list: send exactly these
          ...(body.template_variables ? { template_variables_explicit: true } : {}),
          ...(body.template_name && template_header_format ? { template_header_format } : {}),
          ...(body.template_name && template_header_params?.length ? { template_header_params } : {}),
          ...(body.template_name && template_button_params?.length ? { template_button_params } : {}),
        },
      }
      // A draft may wait for its blanks; a scheduled campaign starts by itself.
      if (scheduledAt) {
        const open = await campaignBlanks(db, user.userId, row, resolveProvider(inst) === 'wa_web')
        if (open.length) return res.status(400).json(openPlaceholdersError(open))
      }
      const { data, error } = await writeCampaignCompat(row, r => db.from('campaigns').insert(r).select().single())

      if (error) {
        console.error('[campaigns] create error:', error.message)
        return res.status(500).json({ error: 'Failed to create campaign' })
      }
      return res.status(201).json({ campaign: withTemplateFields(data) })
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ error: 'Invalid data', details: err.errors })
      return res.status(500).json({ error: 'Failed to create campaign' })
    }
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
