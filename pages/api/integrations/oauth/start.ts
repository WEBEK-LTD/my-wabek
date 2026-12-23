import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { signState } from '@/lib/security'
import { connectorAuth, sendError, str } from '@/lib/integrations/api'
import { CATEGORY_FEATURE, getProvider } from '@/lib/integrations/registry'
import { OAUTH_SPECS } from '@/lib/integrations/providers'
import { canAddConnection, categoryAllowed, integrationGate, listConnections, oauthClientFor, planError } from '@/lib/integrations/server'
import { appBaseUrl } from '@/lib/integrations/engine'

// POST /api/integrations/oauth/start { provider, settings?, import_only?, return_to? } → { url }
// `import_only`: Zoho CRM connected only as a contact-import source (Starter plan).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await connectorAuth(req, res, { write: true })
  if (!user) return
  try {
    const def = getProvider(req.body?.provider)
    const spec = def ? OAUTH_SPECS[def.id] : undefined
    if (!def || def.auth !== 'oauth' || !spec) return res.status(400).json({ error: 'Unknown provider', code: 'invalid_input' })
    const client = await oauthClientFor(def)
    if (!client) return res.status(400).json({ error: `${def.name} is not configured on this server yet`, code: 'oauth_not_configured' })
    const importOnly = req.body?.import_only === true && def.id === 'zoho_crm'
    const gate = await integrationGate(user.userId, supabaseAdmin())
    const allowed = importOnly ? gate.features.allow_contact_import : categoryAllowed(gate, def.category)
    if (!allowed) return res.status(403).json(planError(importOnly ? 'allow_contact_import' : CATEGORY_FEATURE[def.category]))
    // Signing in again to an account that is connected renews its keys (the callback checks which account it is).
    const again = (await listConnections(user.userId)).some(c => c.provider === def.id)
    if (!again && !canAddConnection(gate)) return res.status(403).json(planError('max_integration_connections', gate.maxConnections))
    const settings: Record<string, string> = {}
    for (const f of def.fields) {
      const v = str(req.body?.settings?.[f.key], 100)
      if (v && (!f.options || f.options.some(o => o.value === v))) settings[f.key] = v
    }
    if (def.id === 'zoho_crm' && !settings.dc) settings.dc = 'com'
    const returnTo = typeof req.body?.return_to === 'string' && /^\/dashboard\/[\w/-]*$/.test(req.body.return_to) ? req.body.return_to : null
    const state = signState({ u: user.userId, m: user.actualUserId || null, p: def.id, s: settings, io: importOnly, r: returnTo }, 900)
    const url = spec.authorizeUrl({
      clientId: client.clientId, redirectUri: `${appBaseUrl()}/api/integrations/oauth/callback/${def.id}`, state, settings,
    })
    return res.status(200).json({ url })
  } catch (e) {
    return sendError(res, e, 'oauth.start')
  }
}
