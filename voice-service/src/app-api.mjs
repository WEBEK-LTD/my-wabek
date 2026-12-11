// Calls into the WABEK app (POST /api/voice/internal/{action}, /api/ai-videos/render-callback).
import { signedHeaders } from './sign.mjs'

export function appClient({ appUrl, secret, fetchImpl = fetch }) {
  const post = async (path, payload, timeoutMs = 12000) => {
    const body = JSON.stringify(payload)
    const r = await fetchImpl(`${appUrl}${path}`, { method: 'POST', headers: signedHeaders(secret, body), body, signal: AbortSignal.timeout(timeoutMs) })
    const data = await r.json().catch(() => ({}))
    return { ok: r.ok, status: r.status, data }
  }
  return {
    session: callId => post('/api/voice/internal/session', { call_id: callId }),
    turn: (callId, text) => post('/api/voice/internal/turn', { call_id: callId, text }, 15000),
    silence: callId => post('/api/voice/internal/silence', { call_id: callId }),
    end: callId => post('/api/voice/internal/end', { call_id: callId }),
    renderDone: (url, payload) => post(new URL(url).pathname, payload),
  }
}
