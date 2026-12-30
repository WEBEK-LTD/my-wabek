// /api/admin/platform-keys — platform owner only.
//   GET   masked status of every platform key + the URLs to paste on the provider side
//   PUT   { name, value }        save a dashboard value (encrypted at rest)
//         { name, value: null }  remove the dashboard value (the env var applies again)
//   POST  { provider }           cheap live check of the active credentials
// Plain values never leave the server; audit-log entries carry key names only.
import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin, type OAuthProvider } from '@/lib/auth'
import { socialClient } from '@/lib/social-login'
import { logAction, getClientIp } from '@/lib/middleware'
import { appBaseUrl } from '@/lib/email'
import { secretsKey } from '@/lib/secret-box'
import { platformKeyStatuses, platformKeys, setPlatformKey } from '@/lib/platform-keys'
import {
  ENV_ONLY_PATTERN, PLATFORM_PROVIDERS, TESTABLE, platformKeyDef, providerUrls, validateKeyValue,
  type PlatformProviderId,
} from '@/lib/platform-keys-registry'
import { WA_API_VERSION } from '@/lib/whatsapp'
import { voiceServiceConfigFrom } from '@/lib/voice-video/service-auth'

type TestResult = { ok: boolean; code: string; detail?: string }

const TIMEOUT = 8000

async function safeJson(r: Response): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  try { return await r.json() } catch { return null }
}

/** OAuth client check without a user: a bogus code is refused with invalid_grant when the client is valid. */
async function testGoogleClient(clientId: string, clientSecret: string, redirectUri: string): Promise<TestResult> {
  if (!clientId || !clientSecret) return { ok: false, code: 'missing_keys' }
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: 'wabek-platform-key-check', client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }).toString(),
  })
  const j = await safeJson(r)
  const err = String(j?.error || '')
  if (err === 'invalid_client' || err === 'unauthorized_client') return { ok: false, code: 'rejected' }
  if (err === 'invalid_grant' || err === 'redirect_uri_mismatch') return { ok: true, code: 'client_ok', detail: err === 'redirect_uri_mismatch' ? 'redirect_uri_mismatch' : undefined }
  return { ok: false, code: r.ok ? 'unexpected' : `http_${r.status}` }
}

async function testMetaApp(id: string, secret: string): Promise<{ ok: boolean; name: string }> {
  const r = await fetch(`https://graph.facebook.com/${WA_API_VERSION}/${encodeURIComponent(id)}?fields=id,name&access_token=${encodeURIComponent(`${id}|${secret}`)}`, { signal: AbortSignal.timeout(TIMEOUT) })
  const j = await safeJson(r)
  return r.ok && String(j?.id) === id ? { ok: true, name: String(j?.name || '') } : { ok: false, name: '' }
}

/** GitHub answers a made-up code with bad_verification_code when it knows the app and its secret. */
async function testGitHubClient(id: string, secret: string, redirectUri: string): Promise<TestResult> {
  if (!id || !secret) return { ok: false, code: 'missing_keys' }
  const r = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT), headers: { Accept: 'application/json' },
    body: new URLSearchParams({ client_id: id, client_secret: secret, code: 'wabek-platform-key-check', redirect_uri: redirectUri }),
  })
  const err = String((await safeJson(r))?.error || '')
  if (err === 'bad_verification_code') return { ok: true, code: 'login_ok' }
  if (err === 'redirect_uri_mismatch') return { ok: false, code: 'redirect_mismatch' }
  return { ok: false, code: err === 'incorrect_client_credentials' || r.status === 404 ? 'rejected' : r.ok ? 'unexpected' : `http_${r.status}` }
}

async function testBearerList(url: string, headers: Record<string, string>): Promise<TestResult> {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT) })
  if (r.status === 401 || r.status === 403) return { ok: false, code: 'rejected' }
  if (!r.ok) return { ok: false, code: `http_${r.status}` }
  const j = await safeJson(r)
  const n = Array.isArray(j?.data) ? j.data.length : null
  return { ok: true, code: 'key_ok', detail: n !== null ? String(n) : undefined }
}

async function runTest(provider: PlatformProviderId): Promise<TestResult> {
  const base = appBaseUrl()
  switch (provider) {
    case 'meta': {
      const k = await platformKeys(['META_APP_ID', 'META_APP_SECRET', 'META_CHANNELS_APP_ID', 'META_CHANNELS_APP_SECRET'] as const)
      if (!k.META_APP_ID || !k.META_APP_SECRET) return { ok: false, code: 'missing_keys' }
      const main = await testMetaApp(k.META_APP_ID, k.META_APP_SECRET)
      if (!main.ok) return { ok: false, code: 'rejected' }
      if (k.META_CHANNELS_APP_ID && k.META_CHANNELS_APP_SECRET && k.META_CHANNELS_APP_ID !== k.META_APP_ID) {
        const ch = await testMetaApp(k.META_CHANNELS_APP_ID, k.META_CHANNELS_APP_SECRET)
        if (!ch.ok) return { ok: false, code: 'channels_rejected', detail: main.name }
      }
      return { ok: true, code: 'app_ok', detail: main.name }
    }
    case 'google_business': case 'google_calendar': case 'google_sheets': {
      const prefix = provider === 'google_business' ? 'GOOGLE_BUSINESS' : provider === 'google_calendar' ? 'GOOGLE_CALENDAR' : 'GOOGLE_SHEETS'
      const k = await platformKeys([`${prefix}_CLIENT_ID`, `${prefix}_CLIENT_SECRET`])
      return testGoogleClient(k[`${prefix}_CLIENT_ID`], k[`${prefix}_CLIENT_SECRET`], providerUrls(provider, base)[0].value)
    }
    case 'login_google': case 'login_facebook': case 'login_github': {
      const c = await socialClient(provider.slice(6) as OAuthProvider, base)
      if (!c) return { ok: false, code: 'missing_keys' }
      if (c.provider === 'google') return testGoogleClient(c.id, c.secret, c.redirectUri)
      if (c.provider === 'github') return testGitHubClient(c.id, c.secret, c.redirectUri)
      const app = await testMetaApp(c.id, c.secret)
      return app.ok ? { ok: true, code: 'app_ok', detail: app.name } : { ok: false, code: 'rejected' }
    }
    case 'openai': {
      const key = (await platformKeys(['OPENAI_API_KEY'] as const)).OPENAI_API_KEY
      if (!key) return { ok: false, code: 'missing_keys' }
      return testBearerList('https://api.openai.com/v1/models', { Authorization: `Bearer ${key}` })
    }
    case 'anthropic': {
      const key = (await platformKeys(['ANTHROPIC_API_KEY'] as const)).ANTHROPIC_API_KEY
      if (!key) return { ok: false, code: 'missing_keys' }
      return testBearerList('https://api.anthropic.com/v1/models', { 'x-api-key': key, 'anthropic-version': '2023-06-01' })
    }
    case 'deepseek': {
      const key = (await platformKeys(['DEEPSEEK_API_KEY'] as const)).DEEPSEEK_API_KEY
      if (!key) return { ok: false, code: 'missing_keys' }
      return testBearerList('https://api.deepseek.com/models', { Authorization: `Bearer ${key}` })
    }
    case 'voice': {
      const k = await platformKeys(['VOICE_SERVICE_URL', 'VOICE_SERVICE_SECRET'] as const)
      const cfg = voiceServiceConfigFrom(k.VOICE_SERVICE_URL, k.VOICE_SERVICE_SECRET)
      if (!cfg) return { ok: false, code: 'missing_keys' }
      const r = await fetch(`${cfg.url}/health`, { signal: AbortSignal.timeout(TIMEOUT) })
      const j = await safeJson(r)
      return r.ok && j?.ok ? { ok: true, code: 'service_ok' } : { ok: false, code: `http_${r.status}` }
    }
    case 'google_play': {
      const { testGooglePlayAccess } = await import('@/lib/store-iap/google-play-api')
      return testGooglePlayAccess()
    }
    default:
      return { ok: false, code: 'no_test' }
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireAdmin(req, res)
  if (!user) return
  res.setHeader('Cache-Control', 'no-store')

  if (req.method === 'GET') {
    const keys = await platformKeyStatuses()
    const base = appBaseUrl()
    const urls = Object.fromEntries(PLATFORM_PROVIDERS.map(p => [p, providerUrls(p, base)]))
    const encryption = process.env.RESELLER_SECRETS_KEY?.trim() ? 'explicit' : secretsKey() ? 'derived' : 'none'
    return res.status(200).json({
      keys, urls, testable: TESTABLE, appUrl: base,
      appUrlSet: !!process.env.NEXT_PUBLIC_APP_URL?.trim(), encryption,
    })
  }

  if (req.method === 'PUT') {
    const { name, value } = (req.body || {}) as { name?: unknown; value?: unknown }
    const def = typeof name === 'string' ? platformKeyDef(name) : null
    if (!def || ENV_ONLY_PATTERN.test(def.name)) return res.status(400).json({ error: 'Unknown key', code: 'unknown_key' })
    if (value === null) {
      try { await setPlatformKey(def.name, null) } catch { return res.status(500).json({ error: 'Could not remove the key', code: 'save_failed' }) }
      await logAction({ userId: user.userId, action: 'admin_platform_key_remove', resource: 'platform_keys', resourceId: def.name, details: { key: def.name, provider: def.provider }, ipAddress: getClientIp(req) })
      return res.status(200).json({ success: true })
    }
    const v = validateKeyValue(def, value)
    if (!v.ok) return res.status(400).json({ error: 'Invalid value', code: v.error })
    if (!secretsKey()) return res.status(400).json({ error: 'No encryption key on the server', code: 'no_encryption_key' })
    try { await setPlatformKey(def.name, v.value, user.userId) } catch { return res.status(500).json({ error: 'Could not save the key', code: 'save_failed' }) }
    await logAction({ userId: user.userId, action: 'admin_platform_key_set', resource: 'platform_keys', resourceId: def.name, details: { key: def.name, provider: def.provider }, ipAddress: getClientIp(req) })
    return res.status(200).json({ success: true })
  }

  if (req.method === 'POST') {
    const provider = String((req.body || {}).provider || '') as PlatformProviderId
    if (!TESTABLE.includes(provider)) return res.status(400).json({ error: 'No test for this provider', code: 'no_test' })
    let result: TestResult
    try { result = await runTest(provider) } catch (e) {
      result = { ok: false, code: (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'unreachable' }
    }
    await logAction({ userId: user.userId, action: 'admin_platform_key_test', resource: 'platform_keys', resourceId: provider, details: { provider, ok: result.ok, code: result.code }, ipAddress: getClientIp(req) })
    return res.status(200).json(result)
  }

  res.setHeader('Allow', 'GET, PUT, POST')
  return res.status(405).json({ error: 'Method not allowed' })
}
