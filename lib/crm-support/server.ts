// Server helpers shared by the CRM support & documents features: access
// (team permission section "support" + plan flag), plan limits and the
// per-account helpdesk settings row.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth, type JWTPayload } from '../auth'
import { getUserPlanOrThrow } from '../middleware'
import { supabaseAdmin } from '../supabase'
import { isMissingDbObject } from '../db-compat'
import { effectivePermissions, levelAllows } from '../team-permissions'
import { DEFAULT_BUSINESS_HOURS, parseBusinessHours, type BusinessHours } from './sla'
import { validTimeZone } from '../tz-dates'

export type CrmFeature =
  | 'allow_helpdesk' | 'allow_csat' | 'allow_knowledge_base'
  | 'allow_esign' | 'allow_contact_files' | 'allow_warranties'

export type CrmLimit = 'max_kb_articles' | 'max_file_storage_mb'

export interface CrmCaller {
  user: JWTPayload
  /** Account owner — every row is scoped to it. */
  ownerId: string
  /** The person acting (team member or owner). */
  actorId: string
  plan: Record<string, unknown> | null
}

export const PLAN_FEATURE_ERROR = (feature: CrmFeature) => ({
  error: 'Your plan does not include this feature. Upgrade your plan to use it.',
  code: 'plan_feature',
  upgrade_required: true,
  feature,
})

/** Whether the plan turns `feature` on (a missing column = off: fail closed). */
export const planAllows = (plan: Record<string, unknown> | null, feature: CrmFeature) => !!plan && plan[feature] === true

/** A max_* value: -1 = unlimited, 0 = none. Missing column = 0. */
export function planLimit(plan: Record<string, unknown> | null, col: CrmLimit): number {
  const n = parseInt(String(plan?.[col] ?? '0'), 10)
  return Number.isFinite(n) ? (n < 0 ? -1 : n) : 0
}

/** Whether a team member may `need` in the support section (owners / team admins always). */
export function supportLevelOk(user: JWTPayload, need: 'view' | 'edit'): boolean {
  if (!user.actualUserId || user.memberRole === 'admin') return true
  const perms = user.memberPermissions || effectivePermissions(user.memberRole || 'viewer', null)
  return levelAllows(perms.support, need)
}

/**
 * Auth + team permission ("support" section) + plan flag. Reads need view,
 * writes (any non-GET method, or `opts.write`) need edit. Responds itself on
 * failure (401 / 403 member_forbidden / 403 plan_feature / 500).
 */
export async function requireCrm(
  req: NextApiRequest, res: NextApiResponse, feature: CrmFeature | null, opts: { write?: boolean } = {},
): Promise<CrmCaller | null> {
  const user = await requireAuth(req, res)
  if (!user) return null
  const write = opts.write ?? !['GET', 'HEAD', 'OPTIONS'].includes(String(req.method || 'GET').toUpperCase())
  if (!supportLevelOk(user, write ? 'edit' : 'view')) {
    res.status(403).json({ error: 'Your team role does not allow this action', code: 'member_forbidden', role: user.memberRole || 'viewer' })
    return null
  }
  let plan: Record<string, unknown> | null = null
  try {
    plan = await getUserPlanOrThrow(user.userId)
  } catch (e) {
    console.error('[crm] plan lookup failed:', e)
    res.status(500).json({ error: 'Could not check your plan. Try again.' })
    return null
  }
  if (feature && !planAllows(plan, feature)) {
    res.status(403).json(PLAN_FEATURE_ERROR(feature))
    return null
  }
  return { user, ownerId: user.userId, actorId: user.actualUserId || user.userId, plan }
}

/** Standard 500 + log; a missing table (migration not applied yet) gets 503. */
export function dbFail(res: NextApiResponse, tag: string, error: { message?: string; code?: string } | null | undefined) {
  if (error && isMissingDbObject(error as { message?: string; code?: string })) {
    return res.status(503).json({ error: 'This feature is being set up. Try again shortly.', code: 'not_migrated' })
  }
  console.error(`[crm:${tag}]`, error?.message || error)
  return res.status(500).json({ error: 'Something went wrong. Try again.' })
}

export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)

export const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const s = v.trim()
  return s ? s.slice(0, max) : null
}

// ── Helpdesk settings (one row per account) ─────────────────────────────────
export interface HelpdeskSettings {
  business_hours: BusinessHours
  notify_customer: boolean
  status_messages: Record<string, string>
  escalate_to: string | null
  survey_enabled: boolean
  survey_kind: 'csat' | 'nps'
  survey_trigger: 'ticket' | 'conversation' | 'both'
  survey_question: string | null
  survey_thanks: string | null
  kb_ai_enabled: boolean
  kb_public_enabled: boolean
  kb_public_slug: string | null
  kb_public_title: string | null
  files_save_chat_media: boolean
  warranty_reminder_text: string | null
  maintenance_reminder_text: string | null
}

export const DEFAULT_SETTINGS: HelpdeskSettings = {
  business_hours: DEFAULT_BUSINESS_HOURS,
  notify_customer: false,
  status_messages: {},
  escalate_to: null,
  survey_enabled: false,
  survey_kind: 'csat',
  survey_trigger: 'ticket',
  survey_question: null,
  survey_thanks: null,
  kb_ai_enabled: true,
  kb_public_enabled: false,
  kb_public_slug: null,
  kb_public_title: null,
  files_save_chat_media: true,
  warranty_reminder_text: null,
  maintenance_reminder_text: null,
}

/** `accountTz`: the time zone of business hours that were never saved, or were saved without one. */
export function normalizeSettings(row: Record<string, unknown> | null | undefined, accountTz = 'UTC'): HelpdeskSettings {
  if (!row) return { ...DEFAULT_SETTINGS, business_hours: { ...DEFAULT_BUSINESS_HOURS, timezone: accountTz } }
  const out = { ...DEFAULT_SETTINGS } as Record<string, unknown>
  for (const k of Object.keys(DEFAULT_SETTINGS)) if (row[k] !== undefined && row[k] !== null) out[k] = row[k]
  out.business_hours = parseBusinessHours(row.business_hours, accountTz) || { ...DEFAULT_BUSINESS_HOURS, timezone: accountTz }
  out.status_messages = row.status_messages && typeof row.status_messages === 'object' ? row.status_messages : {}
  return out as unknown as HelpdeskSettings
}

/** Settings of an account (defaults when there is no row / no table yet). */
export async function getHelpdeskSettings(ownerId: string): Promise<HelpdeskSettings> {
  const { data, error } = await supabaseAdmin().from('helpdesk_settings').select('*').eq('user_id', ownerId).maybeSingle()
  if (error && !isMissingDbObject(error)) console.error('[crm] settings load failed:', error.message)
  const row = data as Record<string, unknown> | null
  if (validTimeZone((row?.business_hours as { timezone?: unknown } | null | undefined)?.timezone)) return normalizeSettings(row)
  const { data: u } = await supabaseAdmin().from('users').select('timezone').eq('id', ownerId).maybeSingle()
  const tz = (u as { timezone?: unknown } | null)?.timezone
  return normalizeSettings(row, validTimeZone(tz) ? tz : 'UTC')
}

/** Upsert some settings columns for an account. */
export async function saveHelpdeskSettings(ownerId: string, patch: Partial<Record<keyof HelpdeskSettings, unknown>>) {
  return supabaseAdmin().from('helpdesk_settings')
    .upsert({ user_id: ownerId, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select('*').maybeSingle()
}

// ── People of an account (owner + active team members) ──────────────────────
export interface AccountPerson { id: string; name: string; email: string | null; role: 'owner' | 'admin' | 'agent' | 'viewer' }

export async function accountPeople(ownerId: string): Promise<AccountPerson[]> {
  const db = supabaseAdmin()
  const [{ data: owner }, { data: members }] = await Promise.all([
    db.from('users').select('id, name, email').eq('id', ownerId).maybeSingle(),
    db.from('team_members').select('user_id, name, email, role, status').eq('owner_id', ownerId).eq('status', 'active'),
  ])
  const out: AccountPerson[] = []
  if (owner) out.push({ id: owner.id, name: owner.name || owner.email || '', email: owner.email || null, role: 'owner' })
  for (const m of members || []) {
    if (!m.user_id || out.some(p => p.id === m.user_id)) continue
    out.push({ id: m.user_id, name: m.name || m.email || '', email: m.email || null, role: (m.role || 'agent') as AccountPerson['role'] })
  }
  return out
}

/** Whether `personId` is the owner or an active member of the account. */
export async function isAccountPerson(ownerId: string, personId: string): Promise<boolean> {
  if (personId === ownerId) return true
  const { data } = await supabaseAdmin().from('team_members').select('id').eq('owner_id', ownerId).eq('user_id', personId).eq('status', 'active').limit(1)
  return !!data?.length
}

/** Public base URL of the app (links sent to customers). */
export function appBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.URL || 'https://waabek.com').replace(/\/$/, '')
}

/** Name shown to signers: the AI assistant's company name, else the account name. */
export async function businessName(ownerId: string): Promise<string> {
  try {
    const { data } = await supabaseAdmin().from('ai_settings').select('company_name').eq('user_id', ownerId).not('company_name', 'is', null).limit(1)
    const n = (data?.[0] as { company_name?: string } | undefined)?.company_name?.trim()
    if (n) return n.slice(0, 120)
  } catch { /* optional */ }
  const { data: u } = await supabaseAdmin().from('users').select('name, email').eq('id', ownerId).maybeSingle()
  return String(u?.name || u?.email || 'WABEK').slice(0, 120)
}
