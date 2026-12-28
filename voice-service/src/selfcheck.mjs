// Checks an installed service: node src/selfcheck.mjs https://host[/path]
// (with the service's own environment). Prints one line per check; exit code 1 when one fails.
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import { signedHeaders } from './sign.mjs'
import { renderOverlay, cleanup } from './render.mjs'

const base = String(process.argv[2] || '').replace(/\/+$/, '')
if (!/^https?:\/\//.test(base)) { console.error('usage: node src/selfcheck.mjs https://host[/path]'); process.exit(2) }
const id = '00000000-0000-4000-8000-000000000000'
let failed = 0

async function check(name, fn) {
  try { console.log(`ok    ${name}: ${await fn()}`) } catch (e) { failed++; console.log(`FAIL  ${name}: ${e?.message || e}`) }
}
const status = async (path, headers) => (await fetch(base + path, { headers, signal: AbortSignal.timeout(15000) })).status
const expect = (got, want) => { if (got !== want) throw new Error(`HTTP ${got}, expected ${want}`); return `HTTP ${got}` }

await check('health', async () => expect(await status('/health'), 200))
await check('request without a signature is refused', async () => expect(await status(`/render/${id}`), 401))
await check('signed request is accepted', async () => expect(await status(`/render/${id}`, signedHeaders(process.env.VOICE_SERVICE_SECRET || '', '')), 404))

// A start frame without a valid call: the service must receive it and close the socket.
for (const [path, frame] of [['/twilio', { event: 'start', start: { customParameters: { call_id: 'selfcheck' } } }], ['/vonage', { call_id: 'selfcheck' }]]) {
  await check(`live audio ${path}`, () => new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + path)
    const t = setTimeout(() => { ws.terminate(); reject(new Error('no answer within 10 s')) }, 10000)
    let opened = false
    ws.on('open', () => { opened = true; ws.send(JSON.stringify(frame)) })
    ws.on('close', () => { clearTimeout(t); opened ? resolve('connected, answered') : reject(new Error('refused')) })
    ws.on('error', e => { clearTimeout(t); reject(e) })
  }))
}

await check('video with Arabic and Latin text', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vv-'))
  const src = join(dir, 'src.mp4')
  let srv
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=720x1280:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src])
    const video = await readFile(src)
    srv = http.createServer((_, res) => res.end(video))
    await new Promise(r => srv.listen(0, '127.0.0.1', r))
    const at = Date.now()
    const out = await renderOverlay({ sourceUrl: `http://127.0.0.1:${srv.address().port}/v.mp4`, overlay: { headline: 'أهلاً أحمد!', subline: 'خصم 20% لك يا Ahmed', size: 72 } }, { fontExists: existsSync })
    await cleanup(out.dir)
    return `${Math.round(out.size / 1024)} KB in ${((Date.now() - at) / 1000).toFixed(1)} s`
  } finally { srv?.close(); await cleanup(dir) }
})
process.exit(failed ? 1 : 0)
