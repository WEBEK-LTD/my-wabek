// WABEK voice & video service (separate from the Next.js app on Netlify,
// which cannot hold WebSockets or run ffmpeg). Deploy notes: ../README.md.
//
//   WS   /twilio          Twilio Media Streams (<Connect><Stream>) — μ-law 8 kHz
//   WS   /vonage          Vonage Voice WebSocket endpoint — L16 16 kHz
//   POST /render          render a personalised overlay video (signed by the app)
//   GET  /render/{jobId}  job status (signed)
//   GET  /health
//
// Env: APP_URL (e.g. https://waabek.com), VOICE_SERVICE_SECRET (same value as the
// app's), PORT, HOST (default: every interface), RENDER_CONCURRENCY (default 1),
// FONT_LATIN / FONT_ARABIC / FONT_FALLBACK (optional).
import http from 'node:http'
import { existsSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { verifyBody, TS_HEADER, SIG_HEADER } from './sign.mjs'
import { appClient } from './app-api.mjs'
import { CallSession } from './call.mjs'
import { twilioMedia, twilioMark, twilioClear } from './audio.mjs'
import { renderOverlay, uploadResult, cleanup } from './render.mjs'

const PORT = Number(process.env.PORT || 8080)
const HOST = process.env.HOST || undefined
/** A socket that does not name its call within this time is closed. */
const START_MS = 15_000
const APP_URL = String(process.env.APP_URL || '').replace(/\/+$/, '')
const SECRET = String(process.env.VOICE_SERVICE_SECRET || '')
const CONCURRENCY = Math.max(1, Number(process.env.RENDER_CONCURRENCY || 1))
if (!APP_URL || !SECRET) { console.error('APP_URL and VOICE_SERVICE_SECRET are required'); process.exit(1) }

const app = appClient({ appUrl: APP_URL, secret: SECRET })
const log = (...a) => console.log(new Date().toISOString(), ...a)

// ── Render queue ────────────────────────────────────────────────────────────
const jobs = new Map() // id → { status, error, at }
const queue = []
let running = 0

function pump() {
  while (running < CONCURRENCY && queue.length) {
    const job = queue.shift()
    running++
    void (async () => {
      jobs.set(job.jobId, { status: 'rendering', at: Date.now() })
      let dir = null
      try {
        const r = await renderOverlay(job, { fontExists: existsSync })
        dir = r.dir
        await uploadResult(job.uploadUrl, r.out)
        jobs.set(job.jobId, { status: 'done', size: r.size, at: Date.now() })
        await app.renderDone(job.callbackUrl, { job_id: job.jobId, status: 'done', size: r.size }).catch(() => {})
        log('render done', job.jobId, r.size)
      } catch (e) {
        jobs.set(job.jobId, { status: 'failed', error: String(e?.message || e).slice(0, 300), at: Date.now() })
        await app.renderDone(job.callbackUrl, { job_id: job.jobId, status: 'failed', error: String(e?.message || e).slice(0, 300) }).catch(() => {})
        log('render failed', job.jobId, e?.message)
      } finally {
        if (dir) await cleanup(dir)
        running--
        pump()
      }
    })()
  }
}
setInterval(() => { const old = Date.now() - 6 * 3600_000; for (const [k, v] of jobs) if (v.at < old) jobs.delete(k) }, 600_000).unref()

const readBody = req => new Promise((resolve, reject) => {
  let size = 0; const parts = []
  req.on('data', c => { size += c.length; if (size > 64 * 1024) { reject(new Error('too large')); req.destroy() } else parts.push(c) })
  req.on('end', () => resolve(Buffer.concat(parts).toString('utf-8')))
  req.on('error', reject)
})
const send = (res, status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)) }
const signed = (req, body) => verifyBody(SECRET, req.headers[TS_HEADER], body, req.headers[SIG_HEADER])

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://x')
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, renders: { queued: queue.length, running } })
    if (req.method === 'POST' && url.pathname === '/render') {
      const body = await readBody(req)
      if (!signed(req, body)) return send(res, 401, { error: 'bad signature' })
      const job = JSON.parse(body)
      if (!/^[0-9a-f-]{36}$/i.test(job.jobId || '') || !/^https:\/\//.test(job.sourceUrl || '') || !/^https:\/\//.test(job.uploadUrl || '') || !/^https:\/\//.test(job.callbackUrl || '')) return send(res, 400, { error: 'bad job' })
      if (new URL(job.callbackUrl).origin !== new URL(APP_URL).origin) return send(res, 400, { error: 'bad callback' })
      if (jobs.get(job.jobId)?.status === 'rendering') return send(res, 202, { accepted: true })
      if (queue.length > 500) return send(res, 503, { error: 'busy' })
      jobs.set(job.jobId, { status: 'queued', at: Date.now() })
      queue.push(job); pump()
      return send(res, 202, { accepted: true })
    }
    const m = url.pathname.match(/^\/render\/([0-9a-f-]{36})$/i)
    if (req.method === 'GET' && m) {
      if (!signed(req, '')) return send(res, 401, { error: 'bad signature' })
      const j = jobs.get(m[1])
      return j ? send(res, 200, { status: j.status, error: j.error || null, size: j.size || null }) : send(res, 404, { error: 'not found' })
    }
    return send(res, 404, { error: 'not found' })
  } catch (e) {
    return send(res, 500, { error: 'failed' })
  }
})

// ── Phone audio ─────────────────────────────────────────────────────────────
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })
server.on('upgrade', (req, socket, head) => {
  // LiteSpeed passes the public path on as it is (/voice/twilio), Apache without the prefix.
  const path = new URL(req.url || '/', 'http://x').pathname.replace(/^\/voice(?=\/)/, '')
  if (path !== '/twilio' && path !== '/vonage') { log('unknown socket path', path.slice(0, 80)); return socket.destroy() }
  wss.handleUpgrade(req, socket, head, ws => (path === '/twilio' ? twilioSocket(ws) : vonageSocket(ws)))
})

function twilioSocket(ws) {
  let streamSid = null
  const waiting = setTimeout(() => ws.close(), START_MS)
  const session = new CallSession({
    app, kind: 'twilio', log: (...a) => log('[twilio]', ...a),
    adapter: {
      sendAudio: b => { if (streamSid && ws.readyState === 1) ws.send(twilioMedia(streamSid, b)) },
      clear: () => { if (streamSid && ws.readyState === 1) ws.send(twilioClear(streamSid)) },
      mark: name => { if (streamSid && ws.readyState === 1) ws.send(twilioMark(streamSid, name)) },
      close: () => { try { ws.close() } catch { /* ignore */ } },
    },
  })
  ws.on('message', raw => {
    let m
    try { m = JSON.parse(String(raw)) } catch { return }
    if (m.event === 'start') {
      streamSid = m.start?.streamSid || m.streamSid
      const callId = String(m.start?.customParameters?.call_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(callId)) return ws.close()
      clearTimeout(waiting)
      void session.start(callId)
    } else if (m.event === 'media' && m.media?.payload) session.onAudio(Buffer.from(m.media.payload, 'base64'))
    else if (m.event === 'mark') session.onMark(m.mark?.name)
    else if (m.event === 'stop') session.close()
  })
  ws.on('close', () => { clearTimeout(waiting); session.close() })
  ws.on('error', () => session.close())
}

// verify: Vonage WebSocket protocol — first text frame carries the connect headers (call_id);
// audio is binary 16-bit PCM; {"action":"clear"} stops buffered playback.
function vonageSocket(ws) {
  let started = false
  const waiting = setTimeout(() => ws.close(), START_MS)
  const session = new CallSession({
    app, kind: 'vonage', log: (...a) => log('[vonage]', ...a),
    adapter: {
      sendAudio: b => { if (ws.readyState === 1) ws.send(b, { binary: true }) },
      clear: () => { if (ws.readyState === 1) ws.send(JSON.stringify({ action: 'clear' })) },
      mark: () => {},
      close: () => { try { ws.close() } catch { /* ignore */ } },
    },
  })
  ws.on('message', (raw, isBinary) => {
    if (isBinary) return session.onAudio(Buffer.from(raw))
    if (started) return
    let m
    try { m = JSON.parse(String(raw)) } catch { return }
    const callId = String(m.call_id || m.headers?.call_id || '')
    if (!/^[0-9a-f-]{36}$/i.test(callId)) return ws.close()
    started = true
    clearTimeout(waiting)
    void session.start(callId)
  })
  ws.on('close', () => { clearTimeout(waiting); session.close() })
  ws.on('error', () => session.close())
}

server.listen(PORT, HOST, () => log(`voice-service listening on ${HOST || ''}:${PORT}`))
