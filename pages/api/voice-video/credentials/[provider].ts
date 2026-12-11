import type { NextApiRequest, NextApiResponse } from 'next'
import { deleteCredential, getCredential, requireVoiceVideo, saveCredential, sendError, setCredentialStatus } from '@/lib/voice-video/server'
import { isProvider, parseCredential, type Provider } from '@/lib/voice-video/credentials-spec'
import { isManager } from '@/lib/voice-video/overview'
import { twilioCheck, vonageCheck, type TwilioCreds, type VonageCreds } from '@/lib/voice-video/voice/telephony'
import { keyCheckRequest } from '@/lib/voice-video/video/providers'

async function test(p: Provider, s: Record<string, string>): Promise<{ ok: boolean; error?: string }> {
  if (p === 'twilio') return twilioCheck(s as unknown as TwilioCreds)
  if (p === 'vonage') return vonageCheck(s as unknown as VonageCreds)
  try {
    const req = p === 'deepgram' ? { url: 'https://api.deepgram.com/v1/projects', headers: { Authorization: `Token ${s.api_key}` } }
      : p === 'elevenlabs' ? { url: 'https://api.elevenlabs.io/v1/voices', headers: { 'xi-api-key': s.api_key } }
      : keyCheckRequest(p, s.api_key)
    const r = await fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(8000) })
    return r.ok ? { ok: true } : { ok: false, error: `HTTP ${r.status}` }
  } catch (e) { return { ok: false, error: (e as Error).message } }
}

/**
 * PUT    /api/voice-video/credentials/{provider}   save the account's own keys (then checked against the provider)
 * POST   /api/voice-video/credentials/{provider}   re-check the saved keys
 * DELETE /api/voice-video/credentials/{provider}
 * Owner / team admin only. Secrets are write-only (encrypted at rest).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const ctx = await requireVoiceVideo(req, res, null, { write: true })
  if (!ctx) return
  if (!isManager(ctx)) return res.status(403).json({ error: 'Only the account owner or a team admin can change provider keys', code: 'owner_only' })
  const p = String(req.query.provider || '')
  if (!isProvider(p)) return res.status(404).json({ error: 'Unknown provider' })
  const { db, userId, actorId } = ctx
  try {
    if (req.method === 'DELETE') { await deleteCredential(db, userId, p); return res.status(200).json({ ok: true }) }
    if (req.method === 'PUT') {
      const parsed = parseCredential(p, req.body)
      if (!parsed.ok) return res.status(400).json({ error: 'Invalid value', code: 'invalid_field', field: parsed.field })
      await saveCredential(db, userId, actorId, p, parsed.secret, parsed.meta)
      const r = await test(p, parsed.secret)
      await setCredentialStatus(db, userId, p, r.ok, r.error)
      return res.status(200).json({ ok: true, verified: r.ok, error: r.ok ? null : r.error })
    }
    if (req.method === 'POST') {
      const s = await getCredential(db, userId, p)
      if (!s) return res.status(404).json({ error: 'Not connected', code: 'not_connected' })
      const r = await test(p, s)
      await setCredentialStatus(db, userId, p, r.ok, r.error)
      return res.status(200).json({ ok: true, verified: r.ok, error: r.ok ? null : r.error })
    }
    return res.status(405).json({ error: 'Method not allowed' })
  } catch (e) { return sendError(res, e) }
}
