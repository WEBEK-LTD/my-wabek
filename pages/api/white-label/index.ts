import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { v4 as uuidv4 } from 'uuid'
import { checkPlanFeature, hitRateLimit } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { domainVerification, dnsInstructions, dnsTarget, hasVerificationRecord } from '@/lib/white-label-domain'

async function addDomainToNetlify(domain: string): Promise<{ success: boolean; error?: string; alreadyExists?: boolean }> {
  const siteId = process.env.NETLIFY_SITE_ID
  const token = process.env.NETLIFY_API_TOKEN

  if (!siteId || !token) {
    return { success: false, error: 'NETLIFY_SITE_ID or NETLIFY_API_TOKEN not configured' }
  }

  try {
    // Get current aliases
    const siteRes = await fetch(`https://api.netlify.com/api/v1/sites/${siteId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const site = await siteRes.json()
    const aliases: string[] = site.domain_aliases || []

    if (aliases.includes(domain)) {
      return { success: true, alreadyExists: true }
    }

    // Add new alias
    const updateRes = await fetch(`https://api.netlify.com/api/v1/sites/${siteId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain_aliases: [...aliases, domain] }),
    })

    if (!updateRes.ok) {
      console.error('[white-label] Netlify add failed:', updateRes.status)
      return { success: false, error: 'Netlify API error' }
    }

    return { success: true }
  } catch (e) {
    console.error('[white-label] Netlify add failed:', e)
    return { success: false, error: 'Netlify API error' }
  }
}

async function removeDomainFromNetlify(domain: string): Promise<void> {
  const siteId = process.env.NETLIFY_SITE_ID
  const token = process.env.NETLIFY_API_TOKEN
  if (!siteId || !token) return

  try {
    const siteRes = await fetch(`https://api.netlify.com/api/v1/sites/${siteId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    const site = await siteRes.json()
    const aliases: string[] = (site.domain_aliases || []).filter((a: string) => a !== domain)

    await fetch(`https://api.netlify.com/api/v1/sites/${siteId}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain_aliases: aliases }),
    })
  } catch {}
}

const HOSTNAME_RE = /^(?=.{4,253}$)(?!-)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/

function cleanDomainInput(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null
  return v.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/\.$/, '')
}

function isReservedDomain(domain: string): boolean {
  const hosts = [process.env.NEXT_PUBLIC_APP_URL, process.env.NEXT_PUBLIC_NETLIFY_URL, 'waabek.com']
    .filter(Boolean)
    .map(h => String(h).replace(/^https?:\/\//, '').split('/')[0].toLowerCase())
  return hosts.some(h => domain === h || domain.endsWith('.' + h)) || domain.endsWith('.netlify.app')
}

function str(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null
}

function color(v: unknown, fallback: string): string {
  return typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : fallback
}

// Image URLs: http(s) or inline data:image/* only (no javascript: etc.).
function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null
  const s = v.trim()
  if (/^https?:\/\//i.test(s) && s.length <= 2000) return s
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/i.test(s) && s.length <= 500_000) return s
  return null
}

type DB = ReturnType<typeof supabaseAdmin>
type WLRow = Record<string, any>

/** Verification / DNS info for the page (never anything secret). */
function domainInfo(userId: string, row: WLRow | null) {
  const domain = cleanDomainInput(row?.custom_domain)
  if (!domain) return { domain: null }
  const verified = row?.domain_verified !== false // missing column (before 043) = legacy = verified
  return {
    domain,
    verified,
    verification: verified ? null : domainVerification(userId, domain),
    dns: dnsInstructions(domain),
  }
}

/** Only remove a Netlify alias this user owned and nobody else claims. */
async function canRemoveAlias(db: DB, userId: string, domain: string): Promise<boolean> {
  if (isReservedDomain(domain)) return false
  const { data: others } = await db.from('white_label_settings')
    .select('user_id').ilike('custom_domain', domain).neq('user_id', userId).limit(1)
  return !others?.length
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'settings')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await db.from('white_label_settings').select('*').eq('user_id', user.userId).maybeSingle()
    if (error) {
      console.error('[white-label] load failed:', error.message)
      return res.status(500).json({ error: 'Could not load settings', code: 'load_failed' })
    }
    return res.status(200).json({ settings: data || {}, domain: domainInfo(user.userId, data), dns_target: dnsTarget() })
  }

  if (req.method !== 'PUT' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (user.actualUserId) return res.status(403).json({ error: 'Only the account owner can do this', code: 'member_forbidden' })
  // Server-side plan check (the page's PlanGate is only cosmetic).
  if (!(await checkPlanFeature(user.userId, 'allow_white_label'))) {
    return res.status(403).json({ error: 'White-label is not included in your plan', code: 'feature_not_in_plan', upgrade_required: true })
  }

  const { data: existing, error: exErr } = await db.from('white_label_settings').select('*').eq('user_id', user.userId).maybeSingle()
  if (exErr) {
    console.error('[white-label] load failed:', exErr.message)
    return res.status(500).json({ error: 'Could not save settings', code: 'server_error' })
  }
  const hasVerifiedColumn = !!existing && 'domain_verified' in existing

  // ── POST { action: 'verify_domain' } — check the TXT record, then go live ──
  if (req.method === 'POST') {
    if (req.body?.action !== 'verify_domain') return res.status(400).json({ error: 'Unknown action', code: 'invalid_input' })
    const domain = cleanDomainInput(existing?.custom_domain)
    if (!existing || !domain) return res.status(400).json({ error: 'No custom domain saved', code: 'no_domain' })
    if (!(await hitRateLimit(`wl-verify:${user.userId}`, 10, 10 * 60))) {
      return res.status(429).json({ error: 'Too many attempts. Please try again later.', code: 'rate_limited' })
    }
    if (!hasVerifiedColumn) {
      return res.status(503).json({ error: 'Domain verification needs database migration 043.', code: 'migration_required' })
    }

    if (existing.domain_verified !== true) {
      if (!(await hasVerificationRecord(user.userId, domain))) {
        return res.status(400).json({ error: 'The verification TXT record was not found yet.', code: 'domain_txt_missing', domain: domainInfo(user.userId, existing) })
      }
      // Someone else already verified it in the meantime? (the unique index also guards this)
      const { data: other } = await db.from('white_label_settings').select('user_id, domain_verified')
        .ilike('custom_domain', domain).neq('user_id', user.userId).limit(1)
      if (other?.length) return res.status(409).json({ error: 'This domain is already in use by another account', code: 'domain_taken' })
      const { error: vErr } = await db.from('white_label_settings')
        .update({ domain_verified: true, domain_verified_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('user_id', user.userId).ilike('custom_domain', domain)
      if (vErr) {
        console.error('[white-label] verify update failed:', vErr.message)
        return res.status(500).json({ error: 'Could not verify the domain', code: 'server_error' })
      }
    }

    const result = await addDomainToNetlify(domain)
    const verifiedRow = { ...existing, domain_verified: true }
    return res.status(200).json({
      verified: true,
      domain_status: result.success ? 'configured' : 'netlify_error',
      domain: domainInfo(user.userId, verifiedRow),
    })
  }

  // ── PUT — save the settings ────────────────────────────────────────────────
  const body = req.body || {}
  const cleanDomain = cleanDomainInput(body.custom_domain)
  const oldDomain = cleanDomainInput(existing?.custom_domain)
  const domainChanged = cleanDomain !== oldDomain

  if (cleanDomain && domainChanged) {
    if (!HOSTNAME_RE.test(cleanDomain)) return res.status(400).json({ error: 'Invalid domain', code: 'invalid_domain' })
    if (isReservedDomain(cleanDomain)) return res.status(400).json({ error: 'This domain cannot be used', code: 'domain_reserved' })
    if (existing && !hasVerifiedColumn) {
      // Without the verification column a new domain could not be proven.
      return res.status(503).json({ error: 'Custom domains need database migration 043.', code: 'migration_required' })
    }
    // One domain ↔ one account (case-insensitive). HOSTNAME_RE excludes % and _,
    // so ilike here is an exact case-insensitive match. A claim that was never
    // verified does not block the real owner: it is released.
    const { data: claimed, error: clErr } = await db.from('white_label_settings')
      .select('*').ilike('custom_domain', cleanDomain).neq('user_id', user.userId).limit(1)
    if (clErr) {
      console.error('[white-label] domain lookup failed:', clErr.message)
      return res.status(500).json({ error: 'Could not save settings', code: 'server_error' })
    }
    const other = claimed?.[0]
    if (other) {
      if (!('domain_verified' in other) || other.domain_verified !== false) {
        return res.status(409).json({ error: 'This domain is already in use by another account', code: 'domain_taken' })
      }
      const { error: relErr } = await db.from('white_label_settings')
        .update({ custom_domain: null, updated_at: new Date().toISOString() })
        .eq('id', other.id).eq('domain_verified', false)
      if (relErr) {
        console.error('[white-label] releasing unverified claim failed:', relErr.message)
        return res.status(409).json({ error: 'This domain is already in use by another account', code: 'domain_taken' })
      }
    }
  }

  // Sanitize custom_css — strip </style> injection attempts
  const safeCss = (typeof body.custom_css === 'string' ? body.custom_css : '')
    .slice(0, 50_000).replace(/<\/style>/gi, '').replace(/<script/gi, '')

  const supportEmail = str(body.support_email, 254)
  if (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) return res.status(400).json({ error: 'Invalid support email', code: 'invalid_email' })
  const supportWhatsApp = str(body.support_whatsapp, 32)
  if (supportWhatsApp && !/^\+?[\d\s()-]{6,20}$/.test(supportWhatsApp)) return res.status(400).json({ error: 'Invalid WhatsApp number', code: 'invalid_phone' })

  const row: Record<string, unknown> = {
    id: existing?.id || uuidv4(),
    user_id: user.userId,
    brand_name:            str(body.brand_name, 100),
    brand_logo:            httpsUrl(body.brand_logo),
    brand_color:           color(body.brand_color, '#00D46A'),
    brand_secondary_color: color(body.brand_secondary_color, '#F8FAFC'),
    custom_domain:         cleanDomain,
    favicon_url:           httpsUrl(body.favicon_url),
    support_email:         supportEmail,
    support_whatsapp:      supportWhatsApp,
    hide_powered_by:       body.hide_powered_by === true,
    custom_css:            safeCss || null,
    custom_footer:         str(body.custom_footer, 2000),
    updated_at:            new Date().toISOString(),
  }
  // A new domain starts unverified (existing rows keep their state).
  if (domainChanged) {
    row.domain_verified = false
    row.domain_verified_at = null
  }

  let { data, error } = await db.from('white_label_settings').upsert(row, { onConflict: 'user_id' }).select().single()
  if (error && isMissingDbObject(error) && domainChanged && !cleanDomain) {
    // Before 043, removing the domain must still work.
    delete row.domain_verified
    delete row.domain_verified_at
    ;({ data, error } = await db.from('white_label_settings').upsert(row, { onConflict: 'user_id' }).select().single())
  }
  if (error) {
    console.error('[white-label] save failed:', error.message)
    // Unique index from migration 027 (race between two accounts).
    if ((error as { code?: string }).code === '23505') return res.status(409).json({ error: 'This domain is already in use by another account', code: 'domain_taken' })
    if (isMissingDbObject(error)) return res.status(503).json({ error: 'Custom domains need database migration 043.', code: 'migration_required' })
    return res.status(500).json({ error: 'Could not save settings', code: 'server_error' })
  }

  const netlifyStatus: { added?: boolean; removed?: boolean; error?: string; configured?: boolean } = {}

  if (oldDomain && domainChanged && HOSTNAME_RE.test(oldDomain) && await canRemoveAlias(db, user.userId, oldDomain)) {
    await removeDomainFromNetlify(oldDomain)
    netlifyStatus.removed = true
  }

  // The hosting alias is only added for a verified domain (POST verify_domain
  // adds it right after verification).
  const verified = !!cleanDomain && data?.domain_verified !== false
  if (cleanDomain && verified) {
    const result = await addDomainToNetlify(cleanDomain)
    if (result.success) {
      netlifyStatus.added = true
      netlifyStatus.configured = true
    } else {
      netlifyStatus.error = result.error
    }
  }

  return res.status(200).json({
    settings: data,
    netlify: netlifyStatus,
    domain: domainInfo(user.userId, data),
    domain_status: !cleanDomain
      ? 'none'
      : !verified
        ? 'verification_required'
        : netlifyStatus.configured
          ? 'configured'
          : netlifyStatus.error
            ? 'netlify_error'
            : 'pending',
  })
}
