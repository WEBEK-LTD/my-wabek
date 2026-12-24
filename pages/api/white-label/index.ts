import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import { v4 as uuidv4 } from 'uuid'
import { checkPlanFeature, hitRateLimit } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { domainVerification, dnsInstructions, dnsTarget, hasVerificationRecord } from '@/lib/white-label-domain'
import { hexColor } from '@/lib/hex-color'

type DB = ReturnType<typeof supabaseAdmin>

// ── Netlify domain aliases ───────────────────────────────────────────────────
// The alias list is shared by every white-label account and Netlify replaces it
// wholesale on PATCH. So we never PATCH from a failed or unexpected read (that
// would wipe every other customer's domain), our own writers are serialised
// with a short lock row in system_settings, the list is read right before the
// PATCH, and the result is checked afterwards (retried on a conflict).

type AliasResult = { success: boolean; error?: string; alreadyExists?: boolean }

const ALIAS_LOCK_KEY = 'lock:netlify_domain_aliases'
const ALIAS_LOCK_TTL_MS = 30_000
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Takes the alias lock; returns its token, or null when it could not be taken. */
async function acquireAliasLock(db: DB): Promise<string | null> {
  const token = uuidv4()
  for (let attempt = 0; attempt < 12; attempt++) {
    const now = Date.now()
    const { error } = await db.from('system_settings').insert({
      key: ALIAS_LOCK_KEY,
      value: { token, expires_at: new Date(now + ALIAS_LOCK_TTL_MS).toISOString() },
      updated_at: new Date(now).toISOString(),
    })
    if (!error) return token
    if ((error as { code?: string }).code !== '23505') {
      console.error('[white-label] alias lock failed:', error.message)
      return null
    }
    // Held by another request: take it over only once it has expired.
    const { data: held } = await db.from('system_settings').select('value').eq('key', ALIAS_LOCK_KEY).maybeSingle()
    const v = (held?.value || {}) as { token?: string; expires_at?: string }
    const expires = v.expires_at ? Date.parse(v.expires_at) : 0
    if (!held || !Number.isFinite(expires) || expires < now) {
      let del = db.from('system_settings').delete().eq('key', ALIAS_LOCK_KEY)
      if (v.token) del = del.eq('value->>token', v.token)
      await del
      continue
    }
    await sleep(300 + Math.floor(Math.random() * 300))
  }
  return null
}

async function releaseAliasLock(db: DB, token: string): Promise<void> {
  const { error } = await db.from('system_settings').delete().eq('key', ALIAS_LOCK_KEY).eq('value->>token', token)
  if (error) console.error('[white-label] alias lock release failed:', error.message)
}

async function readAliases(siteId: string, token: string): Promise<{ ok: true; aliases: string[] } | { ok: false; error: string }> {
  try {
    const r = await fetch(`https://api.netlify.com/api/v1/sites/${encodeURIComponent(siteId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!r.ok) return { ok: false, error: `Netlify read failed (${r.status})` }
    const site = await r.json().catch(() => null)
    const aliases = site?.domain_aliases
    if (!Array.isArray(aliases) || !aliases.every((a: unknown) => typeof a === 'string')) {
      return { ok: false, error: 'Netlify returned no alias list' }
    }
    return { ok: true, aliases }
  } catch {
    return { ok: false, error: 'Netlify API error' }
  }
}

async function updateNetlifyAliases(db: DB, change: { add: string } | { remove: string }): Promise<AliasResult> {
  const siteId = process.env.NETLIFY_SITE_ID
  const token = process.env.NETLIFY_API_TOKEN
  if (!siteId || !token) return { success: false, error: 'NETLIFY_SITE_ID or NETLIFY_API_TOKEN not configured' }

  const adding = 'add' in change
  const target = (adding ? change.add : change.remove).toLowerCase()
  const lock = await acquireAliasLock(db)
  if (!lock) return { success: false, error: 'Netlify alias update busy' }
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      // Read right before writing; abort on anything but a real list.
      const cur = await readAliases(siteId, token)
      if (!cur.ok) {
        console.error('[white-label] Netlify alias read failed, not writing:', cur.error)
        return { success: false, error: cur.error }
      }
      const has = cur.aliases.some(a => a.toLowerCase() === target)
      if (adding && has) return { success: true, alreadyExists: true }
      if (!adding && !has) return { success: true }
      const next = adding ? [...cur.aliases, target] : cur.aliases.filter(a => a.toLowerCase() !== target)

      const upd = await fetch(`https://api.netlify.com/api/v1/sites/${encodeURIComponent(siteId)}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain_aliases: next }),
      })
      if (!upd.ok) {
        console.error('[white-label] Netlify alias update failed:', upd.status)
        return { success: false, error: 'Netlify API error' }
      }

      // Another writer (outside this lock) may have replaced the list in between.
      const after = await readAliases(siteId, token)
      if (!after.ok) return { success: true }
      const present = after.aliases.some(a => a.toLowerCase() === target)
      if (adding ? present : !present) return { success: true }
      console.warn('[white-label] Netlify alias list changed concurrently, retrying')
      await sleep(500)
    }
    return { success: false, error: 'Netlify alias update conflict' }
  } catch (e) {
    console.error('[white-label] Netlify alias update failed:', e)
    return { success: false, error: 'Netlify API error' }
  } finally {
    await releaseAliasLock(db, lock)
  }
}

const addDomainToNetlify = (db: DB, domain: string) => updateNetlifyAliases(db, { add: domain })
const removeDomainFromNetlify = (db: DB, domain: string) => updateNetlifyAliases(db, { remove: domain })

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

/** Empty → the default colour; null = not a colour. */
const color = (v: unknown, fallback: string): string | null => (v === undefined || v === null || v === '' ? fallback : hexColor(v))

// Image URLs: http(s) or inline data:image/* only (no javascript: etc.).
// Empty → null (cleared); anything else that is not acceptable → invalid
// (reported to the caller instead of being silently dropped).
function imageUrl(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === undefined || v === null) return { ok: true, value: null }
  if (typeof v !== 'string') return { ok: false }
  const s = v.trim()
  if (!s) return { ok: true, value: null }
  if (/^https?:\/\/[^\s/]+\.[^\s]*$/i.test(s) && s.length <= 2000) {
    try { new URL(s); return { ok: true, value: s } } catch { return { ok: false } }
  }
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=\s]+$/i.test(s) && s.length <= 500_000) return { ok: true, value: s }
  return { ok: false }
}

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

/** Only remove a Netlify alias this user owned and no other account has verified. */
async function canRemoveAlias(db: DB, userId: string, domain: string): Promise<boolean> {
  if (isReservedDomain(domain)) return false
  const { data: others, error } = await db.from('white_label_settings')
    .select('*').ilike('custom_domain', domain).neq('user_id', userId)
  if (error) return false
  // Rows without the column (before 043) count as verified (legacy).
  return !(others || []).some(o => o.domain_verified !== false)
}

/** Clears other accounts' never-verified claims on a domain the caller has proven (TXT). */
async function releaseUnverifiedClaims(db: DB, userId: string, domain: string): Promise<boolean> {
  const { error } = await db.from('white_label_settings')
    .update({ custom_domain: null, updated_at: new Date().toISOString() })
    .ilike('custom_domain', domain).neq('user_id', userId).eq('domain_verified', false)
  if (error) console.error('[white-label] releasing unverified claims failed:', error.message)
  return !error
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
      const { data: others, error: oErr } = await db.from('white_label_settings').select('user_id, domain_verified')
        .ilike('custom_domain', domain).neq('user_id', user.userId)
      if (oErr) {
        console.error('[white-label] domain lookup failed:', oErr.message)
        return res.status(500).json({ error: 'Could not verify the domain', code: 'server_error' })
      }
      if ((others || []).some(o => o.domain_verified !== false)) {
        return res.status(409).json({ error: 'This domain is already in use by another account', code: 'domain_taken' })
      }
      // The caller proved ownership: other accounts' unverified claims are released.
      if (others?.length && !(await releaseUnverifiedClaims(db, user.userId, domain))) {
        return res.status(500).json({ error: 'Could not verify the domain', code: 'server_error' })
      }
      const { error: vErr } = await db.from('white_label_settings')
        .update({ domain_verified: true, domain_verified_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('user_id', user.userId).ilike('custom_domain', domain)
      if (vErr) {
        console.error('[white-label] verify update failed:', vErr.message)
        if ((vErr as { code?: string }).code === '23505') return res.status(409).json({ error: 'This domain is already in use by another account', code: 'domain_taken' })
        return res.status(500).json({ error: 'Could not verify the domain', code: 'server_error' })
      }
    }

    const result = await addDomainToNetlify(db, domain)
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
    // One verified domain ↔ one account (case-insensitive). HOSTNAME_RE excludes
    // % and _, so ilike here is an exact case-insensitive match. Claims that were
    // never verified do not block anyone, but they are only released when the
    // caller's own TXT record already verifies; otherwise both unverified claims
    // coexist and whoever verifies first wins (migration 048 makes the unique
    // index cover verified domains only).
    const { data: claimed, error: clErr } = await db.from('white_label_settings')
      .select('*').ilike('custom_domain', cleanDomain).neq('user_id', user.userId)
    if (clErr) {
      console.error('[white-label] domain lookup failed:', clErr.message)
      return res.status(500).json({ error: 'Could not save settings', code: 'server_error' })
    }
    if ((claimed || []).some(o => !('domain_verified' in o) || o.domain_verified !== false)) {
      return res.status(409).json({ error: 'This domain is already in use by another account', code: 'domain_taken' })
    }
    if (claimed?.length && await hasVerificationRecord(user.userId, cleanDomain)) {
      await releaseUnverifiedClaims(db, user.userId, cleanDomain)
    }
  }

  // Sanitize custom_css — strip </style> injection attempts
  const safeCss = (typeof body.custom_css === 'string' ? body.custom_css : '')
    .slice(0, 50_000).replace(/<\/style>/gi, '').replace(/<script/gi, '')

  const supportEmail = str(body.support_email, 254)
  if (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) return res.status(400).json({ error: 'Invalid support email', code: 'invalid_email' })
  const supportWhatsApp = str(body.support_whatsapp, 32)
  if (supportWhatsApp && !/^\+?[\d\s()-]{6,20}$/.test(supportWhatsApp)) return res.status(400).json({ error: 'Invalid WhatsApp number', code: 'invalid_phone' })
  const logo = imageUrl(body.brand_logo)
  if (!logo.ok) return res.status(400).json({ error: 'Invalid logo URL', code: 'invalid_logo_url', field: 'brand_logo' })
  const favicon = imageUrl(body.favicon_url)
  if (!favicon.ok) return res.status(400).json({ error: 'Invalid favicon URL', code: 'invalid_favicon_url', field: 'favicon_url' })

  const brandColor = color(body.brand_color, '#00D46A')
  if (!brandColor) return res.status(400).json({ error: 'Invalid colour', code: 'invalid_color', field: 'brand_color' })
  const secondaryColor = color(body.brand_secondary_color, '#F8FAFC')
  if (!secondaryColor) return res.status(400).json({ error: 'Invalid colour', code: 'invalid_color', field: 'brand_secondary_color' })

  const row: Record<string, unknown> = {
    id: existing?.id || uuidv4(),
    user_id: user.userId,
    brand_name:            str(body.brand_name, 100),
    brand_logo:            logo.value,
    brand_color:           brandColor,
    brand_secondary_color: secondaryColor,
    custom_domain:         cleanDomain,
    favicon_url:           favicon.value,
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
    const removed = await removeDomainFromNetlify(db, oldDomain)
    netlifyStatus.removed = removed.success
    if (!removed.success) console.error('[white-label] old alias not removed:', oldDomain, removed.error)
  }

  // The hosting alias is only added for a verified domain (POST verify_domain
  // adds it right after verification).
  const verified = !!cleanDomain && data?.domain_verified !== false
  if (cleanDomain && verified) {
    const result = await addDomainToNetlify(db, cleanDomain)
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
