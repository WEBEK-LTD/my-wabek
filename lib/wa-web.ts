// WhatsApp Web via external Baileys server
// Baileys is NOT bundled with WABEK to avoid Netlify secrets scanner false positives.
// Run the Baileys server separately on a VPS — see docs/baileys-server.md

import { supabaseAdmin } from './supabase'
import { assertSafeMediaUrl } from './media-storage'

export interface WAWebSession {
  instanceId: string
  status: 'initializing' | 'qr_pending' | 'connected' | 'disconnected'
  qrCode?: string
  phoneNumber?: string
}

export async function getInstanceStatus(instanceId: string): Promise<WAWebSession> {
  const db = supabaseAdmin()
  const { data } = await db
    .from('whatsapp_instances')
    .select('id, status, qr_code, phone_number')
    .eq('id', instanceId)
    .single()

  return {
    instanceId,
    status: (data?.status as WAWebSession['status']) || 'disconnected',
    qrCode: data?.qr_code || undefined,
    phoneNumber: data?.phone_number || undefined,
  }
}

/** Only instance ids we generate (UUIDs) may appear in Baileys URL paths. */
export function isValidInstanceId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)
}

export async function callWAServer(path: string, body?: object, opts: { method?: string; timeoutMs?: number } = {}): Promise<unknown> {
  const waServerUrl = process.env.WA_WEB_SERVER_URL
  if (!waServerUrl) throw new Error('WA_WEB_SERVER_URL not configured')
  const secret = process.env.WA_WEB_SERVER_SECRET
  if (!secret) throw new Error('WA_WEB_SERVER_SECRET not configured')

  const fullUrl = `${waServerUrl.replace(/\/+$/, '')}${path}`
  const method  = opts.method || (body ? 'POST' : 'GET')

  // Request log — never the secret, never message bodies
  console.log(`[wa-web] ${method} ${path}`)

  let res: Response
  let rawText: string
  try {
    res = await fetch(fullUrl, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Secret': secret,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      ...(opts.timeoutMs ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
    })
    rawText = await res.text()
  } catch (fetchErr) {
    console.error(`[wa-web] FETCH ERROR ${fullUrl}:`, fetchErr instanceof Error ? fetchErr.message : fetchErr)
    // Out of time, or the connection broke after it was made: the server may
    // have carried out the request. A refused connection means it did not.
    const e = fetchErr as { name?: string; cause?: { code?: string } } | null
    if (e?.name === 'TimeoutError' || ['UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE'].includes(String(e?.cause?.code))) throw new Error('WA Web server did not answer')
    throw new Error(`WA Web server unreachable: ${fetchErr instanceof Error ? fetchErr.message : fetchErr}`)
  }

  console.log(`[wa-web] RESPONSE ${res.status} ${path}`)

  if (!res.ok) {
    let errMsg = `Server error ${res.status}`
    try {
      const parsed = JSON.parse(rawText)
      errMsg = parsed?.error || parsed?.message || errMsg
    } catch {}
    console.error(`[wa-web] ${method} ${path} failed (${res.status}): ${rawText.slice(0, 300)}`)
    throw new Error(`[wa-web] ${method} ${path} failed (${res.status}): ${errMsg}`)
  }

  try {
    return JSON.parse(rawText)
  } catch {
    return { raw: rawText }
  }
}

/** `timeoutMs`: longest wait for the whole send (campaigns, whose function is killed at a fixed time). */
export async function sendWAWebMessage(params: { instanceId: string; to: string; text: string; timeoutMs?: number }): Promise<{ messageId: string }> {
  if (!isValidInstanceId(params.instanceId)) throw new Error('Invalid instance id')
  const deadline = params.timeoutMs ? Date.now() + params.timeoutMs : 0
  const wait = () => (deadline ? { timeoutMs: Math.max(1, deadline - Date.now()) } : {})
  const send = () => callWAServer(`/instance/${params.instanceId}/send`, { to: params.to, text: params.text }, wait()) as Promise<{ messageId: string }>
  try {
    return await send()
  } catch (err: any) {
    // If instance not found, try to restore the session automatically
    if (err?.message?.includes('Instance not found') || err?.message?.includes('404')) {
      console.log(`[wa-web] Instance ${params.instanceId} not found — attempting auto-restore...`)
      try {
        await callWAServer(`/instance/${params.instanceId}/restore`, {}, wait())
      } catch (restoreErr: any) {
        throw new Error(`Instance not found and restore failed: ${restoreErr?.message}`)
      }
      // Retry send after restore
      return send()
    }
    throw err
  }
}

// Send media (image/video/audio/document) via the Baileys server.
// Uses route /instance/:id/send-media on the Railway server.
// Throws on failure (same pattern as sendWAWebMessage above) so callers
// get the full detailed error from callWAServer's logging.
export async function sendWAWebMedia(params: {
  instanceId: string
  to: string
  mediaUrl: string
  mediaType: string
  caption?: string
  filename?: string
  mimetype?: string
  timeoutMs?: number
}): Promise<{ messageId: string }> {
  if (!isValidInstanceId(params.instanceId)) throw new Error('Invalid instance id')
  // SSRF guard: the Baileys server fetches this URL, so only public https
  // URLs (or our own storage) may be passed on.
  const mediaUrl = await assertSafeMediaUrl(params.mediaUrl)
  const data = await callWAServer(`/instance/${params.instanceId}/send-media`, {
    to: params.to,
    mediaUrl,
    mediaType: params.mediaType,
    caption: params.caption,
    filename: params.filename,
    mimetype: params.mimetype,
  }, params.timeoutMs ? { timeoutMs: params.timeoutMs } : {}) as { messageId: string }
  return data
}
