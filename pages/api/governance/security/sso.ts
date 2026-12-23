import type { NextApiRequest, NextApiResponse } from 'next'
import { bodyOf, govFail, requireGov, str } from '@/lib/governance/server'
import { loadGov, saveGov, publicSettings } from '@/lib/governance/settings'
import { SSO_PROVIDERS, issuerFor, normalizeDomains, tenantFromIssuer, type SsoProvider } from '@/lib/governance/oidc-logic'
import { SsoError, canonicalIssuer, discover, sealClientSecret, ssoRedirectUri } from '@/lib/governance/sso'
import { auditChange } from '@/lib/governance/audit'
import { sendGovEmail, appUrl } from '@/lib/governance/emails'
import { supabaseAdmin } from '@/lib/supabase'

/** Whoever controls the identity provider can sign in as the owner, so only the owner in person sets it. */
const OWNER_ONLY = ['sso_provider', 'issuer', 'tenant', 'sso_client_id', 'client_secret', 'sso_domains'] as const
const IDENTITY = ['sso_provider', 'sso_issuer', 'sso_client_id', 'sso_client_secret_enc', 'sso_domains'] as const

/**
 * GET  /api/governance/security/sso → { settings, redirect_uri, tenant, can_edit }
 * PUT  /api/governance/security/sso { sso_enabled?, sso_enforced?, sso_provider?, issuer?|tenant?, sso_client_id?, client_secret?, sso_domains? }
 * POST /api/governance/security/sso { test: true } → checks the issuer's discovery document
 * Owner / team admin; plan allow_sso (Business). The client secret is write-only.
 * A team admin or an agency reads the settings and switches SSO on / off; the provider, client and domains
 * are the owner's (403 member_forbidden), who also gets an email when they change.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_sso', adminOnly: true, methods: ['GET', 'PUT', 'POST'] })
  if (!c) return
  try {
    const { raw } = await loadGov(c.ownerId, { fresh: true })
    if (req.method === 'GET') {
      return res.status(200).json({ settings: publicSettings(raw), redirect_uri: ssoRedirectUri(), tenant: tenantFromIssuer(raw.sso_issuer), can_edit: !c.user.actualUserId })
    }
    if (req.method === 'POST') {
      if (!raw.sso_issuer) return res.status(400).json({ error: 'Save the identity provider first', code: 'sso_not_configured' })
      try {
        const d = await discover(raw.sso_issuer)
        return res.status(200).json({ ok: true, authorization_endpoint: d.authorization_endpoint })
      } catch (e) {
        return res.status(200).json({ ok: false, code: e instanceof SsoError ? e.code : 'sso_discovery' })
      }
    }
    const b = bodyOf(req)
    if (c.user.actualUserId && OWNER_ONLY.some(k => b[k] !== undefined)) {
      return res.status(403).json({ error: 'Only the account owner can do this', code: 'member_forbidden' })
    }
    const patch: Record<string, unknown> = {}
    const provider = (b.sso_provider ?? raw.sso_provider) as SsoProvider | null
    if (b.sso_provider !== undefined && !(SSO_PROVIDERS as readonly string[]).includes(String(b.sso_provider))) return res.status(400).json({ error: 'Invalid provider', code: 'invalid_provider' })
    if (b.sso_provider !== undefined) patch.sso_provider = b.sso_provider
    if (b.sso_provider !== undefined || b.issuer !== undefined || b.tenant !== undefined) {
      if (!provider) return res.status(400).json({ error: 'Choose a provider', code: 'invalid_provider' })
      const issuer = issuerFor(provider, { issuer: str(b.issuer, 300), tenant: str(b.tenant, 100) })
      if (!issuer) return res.status(400).json({ error: provider === 'microsoft' ? 'Enter your directory (tenant) ID or domain' : 'Enter the issuer URL (https://…)', code: 'invalid_issuer' })
      patch.sso_issuer = await canonicalIssuer(provider, issuer)
    }
    if (b.sso_client_id !== undefined) {
      const id = str(b.sso_client_id, 300)
      if (!id) return res.status(400).json({ error: 'Enter the client ID', code: 'invalid_client_id' })
      patch.sso_client_id = id
    }
    if (typeof b.client_secret === 'string' && b.client_secret.trim()) {
      patch.sso_client_secret_enc = sealClientSecret(c.ownerId, b.client_secret.trim().slice(0, 500))
    }
    if (b.sso_domains !== undefined) {
      const d = normalizeDomains(b.sso_domains)
      if (!d) return res.status(400).json({ error: 'Invalid email domain', code: 'invalid_domain' })
      patch.sso_domains = d
    }
    for (const k of ['sso_enabled', 'sso_enforced'] as const) {
      if (b[k] === undefined) continue
      if (typeof b[k] !== 'boolean') return res.status(400).json({ error: `${k} must be true/false` })
      patch[k] = b[k]
    }
    const next = { ...raw, ...patch }
    if (next.sso_enabled && (!next.sso_provider || !next.sso_issuer || !next.sso_client_id || !next.sso_client_secret_enc)) {
      return res.status(400).json({ error: 'Fill in the provider, client ID and client secret before turning SSO on', code: 'sso_incomplete' })
    }
    if (next.sso_provider === 'google' && next.sso_enabled && !next.sso_domains.length) {
      return res.status(400).json({ error: 'Add your Google Workspace domain', code: 'invalid_domain' })
    }
    if (next.sso_enforced && !next.sso_enabled) patch.sso_enforced = false
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' })
    const saved = await saveGov(c.ownerId, patch)
    const { sso_client_secret_enc: _s, ...auditable } = patch
    await auditChange(req, c.user, 'security', 'sso', raw as unknown as Record<string, unknown>, { ...auditable, ...(_s ? { client_secret: 'changed' } : {}) }, { summary: 'single sign-on' })
    if (IDENTITY.some(k => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(raw[k]))) {
      const { data: owner } = await supabaseAdmin().from('users').select('email, language').eq('id', c.ownerId).maybeSingle()
      if (owner?.email) await sendGovEmail('sso', owner.email, appUrl('/dashboard/security?tab=sso'), { issuer: saved.sso_issuer || '—' }, owner.language).catch(() => false)
    }
    return res.status(200).json({ settings: publicSettings(saved), redirect_uri: ssoRedirectUri(), tenant: tenantFromIssuer(saved.sso_issuer), can_edit: !c.user.actualUserId })
  } catch (e) {
    return govFail(res, 'sso', e)
  }
}
