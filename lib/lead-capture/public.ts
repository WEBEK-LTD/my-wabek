// Public (no sign-in) side of lead capture: the account behind a site key,
// its plan and the allowed-domains check. Used by /api/public/site/*.
import type { NextApiRequest, NextApiResponse } from 'next'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { onboardingPlanFrom, type OnboardingPlan } from '@/lib/onboarding/plan'
import { PUBLIC_KEY_RE, hostAllowed } from './core'
import { check, requestHost, type DB, type EmbedRow } from './server'

export interface PublicAccount { embed: EmbedRow; plan: OnboardingPlan; kb: boolean }

/** Embed row + plan for a site key; null when the key is unknown or malformed. */
export async function accountForKey(db: DB, key: unknown): Promise<PublicAccount | null> {
  if (typeof key !== 'string' || !PUBLIC_KEY_RE.test(key)) return null
  const embed = check(await db.from('site_embeds').select('*').eq('public_key', key).maybeSingle()) as EmbedRow | null
  if (!embed) return null
  return withPlan(embed)
}

/** Embed row + plan of an account (forms are looked up by their own public id). */
export async function accountForUser(db: DB, userId: string): Promise<PublicAccount | null> {
  const embed = check(await db.from('site_embeds').select('*').eq('user_id', userId).maybeSingle()) as EmbedRow | null
  return withPlan(embed || { user_id: userId, public_key: '', allowed_domains: [], instance_id: null, wa_phone: null, button_enabled: false, button_config: {}, chat_enabled: false, chat_config: {}, created_at: '', updated_at: '' })
}

async function withPlan(embed: EmbedRow): Promise<PublicAccount | null> {
  try {
    const raw = await getUserPlanOrThrow(embed.user_id)
    // No plan row at all (self-hosted without plans) → onboardingPlanFrom(null): nothing on.
    return { embed, plan: onboardingPlanFrom(raw), kb: !!raw && raw.allow_knowledge_base === true }
  } catch (e) {
    console.error('[lead-capture] public plan lookup failed:', (e as Error)?.message)
    return null
  }
}

/** 403 (and false) when the page's host is not in the account's allowed domains. */
export function domainOk(req: NextApiRequest, res: NextApiResponse, acc: PublicAccount, pageUrl: unknown): boolean {
  const allowed = acc.embed.allowed_domains || []
  if (hostAllowed(requestHost(req, pageUrl), allowed)) return true
  res.status(403).json({ error: 'This website is not allowed for this key', code: 'domain_not_allowed' })
  return false
}

/** A page URL from the script (http/https only, ≤ 2000 chars). */
export function pageUrlOf(v: unknown): string | null {
  if (typeof v !== 'string' || !v || v.length > 2000) return null
  try {
    const u = new URL(v)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null
  } catch { return null }
}
