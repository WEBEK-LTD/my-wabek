import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signBody, verifyBody, signedHeaders } from '../src/sign.mjs'
import { frames, deepgramUrl, FORMATS, twilioMedia } from '../src/audio.mjs'
import { overlayFilter, wrapText, fontSizes, targetBitrate, renderOverlay, fontFor, bidiText, arabicPunctuation, cleanup } from '../src/render.mjs'
import { CallSession } from '../src/call.mjs'

test('signature matches the app scheme and rejects tampering / stale timestamps', () => {
  const now = 1_800_000_000
  const sig = signBody('s3cret', now, '{"a":1}')
  assert.equal(verifyBody('s3cret', now, '{"a":1}', sig, now), true)
  assert.equal(verifyBody('s3cret', now, '{"a":2}', sig, now), false)
  assert.equal(verifyBody('other', now, '{"a":1}', sig, now), false)
  assert.equal(verifyBody('s3cret', now, '{"a":1}', sig, now + 301), false)
  const h = signedHeaders('k', 'x', now)
  assert.equal(verifyBody('k', h['x-vv-timestamp'], 'x', h['x-vv-signature'], now), true)
})

test('audio framing and Deepgram URL', () => {
  const f = frames(Buffer.alloc(500), 160)
  assert.equal(f.frames.length, 3)
  assert.equal(f.rest.length, 20)
  const u = new URL(deepgramUrl(FORMATS.twilio.deepgram, 'ar', 'nova-3'))
  assert.equal(u.searchParams.get('encoding'), 'mulaw')
  assert.equal(u.searchParams.get('sample_rate'), '8000')
  assert.equal(u.searchParams.get('language'), 'ar')
  assert.deepEqual(JSON.parse(twilioMedia('MZ1', Buffer.from([1, 2]))), { event: 'media', streamSid: 'MZ1', media: { payload: 'AQI=' } })
})

test('overlay filter: scaled size, position, colour, time window, files not inline text', () => {
  const vf = overlayFilter({ size: 64, color: '#FFCC00', position: 'bottom', start: 1, end: 4, box: true },
    { width: 1080, hasSub: true, headFile: '/t/h.txt', subFile: '/t/s.txt', headFont: '/f/a.ttf', subFont: '/f/b.ttf' })
  assert.match(vf, /^scale=720:-2,/)
  assert.match(vf, /textfile='\/t\/h\.txt':expansion=none/)
  assert.match(vf, /fontsize=43/) // 64 × 720/1080
  assert.match(vf, /fontcolor=0xFFCC00/)
  assert.match(vf, /between\(t\\,1\\,4\)/)
  assert.equal((vf.match(/drawtext=/g) || []).length, 2)
  const top = overlayFilter({ position: 'top', end: 0, start: 0, color: 'bad' }, { width: 480, hasSub: false, headFile: 'h', subFile: 's', headFont: 'a', subFont: 'b' })
  assert.match(top, /y=h\*0\.08/)
  assert.match(top, /fontcolor=white/)
  assert.match(top, /gte\(t\\,0\)/)
  assert.equal((top.match(/drawtext=/g) || []).length, 1)
})

test('font per script and WhatsApp-sized bitrate', () => {
  assert.match(fontFor('مرحبا أحمد!'), /Arabic/)
  assert.match(fontFor('مرحبا Ahmed'), /DejaVu/)
  assert.equal(arabicPunctuation('خصم 20% ؟?'), 'خصم 20٪ ؟؟')
  assert.equal(arabicPunctuation('20% off?'), '20% off?')
  assert.doesNotMatch(fontFor('Hi Ahmed'), /Arabic/)
  assert.match(fontFor('Hi', () => false), /DejaVu/)
  assert.equal(bidiText('أهلاً!'), '\u202Bأهلاً!\u202C')
  assert.equal(bidiText('Hi!'), 'Hi!')
  assert.equal(targetBitrate(1000), 400_000)
  assert.equal(targetBitrate(5), 2_500_000)
  const r = targetBitrate(60)
  assert.ok(r * 60 + 96000 * 60 < 16 * 1024 * 1024 * 8)
})

test('long texts are broken into lines that fit, or get smaller', () => {
  const room = 720 * 0.88
  assert.deepEqual(wrapText('Hi Ahmed!', 43, room), { lines: ['Hi Ahmed!'], size: 43 })
  const long = wrapText('Hello Ahmed, this week you get twenty percent off everything in our new shop', 43, room)
  assert.ok(long.lines.length > 1 && long.lines.length <= 4)
  assert.equal(long.lines.join(' '), 'Hello Ahmed, this week you get twenty percent off everything in our new shop')
  const word = wrapText('Donaudampfschifffahrtsgesellschaftskapitaen', 93, room)
  assert.equal(word.lines.length, 1)
  assert.ok(word.size < 93)
  const max = wrapText('a much longer text '.repeat(12), 93, room)
  assert.ok(max.lines.length <= 4 && max.size >= 12)
  assert.deepEqual(wrapText('', 40, room), { lines: [], size: 40 })
  assert.deepEqual(fontSizes({ size: 64 }, 1920), { head: 43, sub: 26 })
  const vf = overlayFilter({ position: 'bottom' }, { width: 1080, hasSub: true, lines: [2, 1], headFile: 'h', subFile: 's', headFont: 'a', subFont: 'b' })
  assert.match(vf, /fontcolor=white:text_align=C:line_spacing=0:x=/)
  assert.equal((vf.match(/text_align/g) || []).length, 1)
})

test('renders an Arabic + Latin overlay on a real video with ffmpeg', { skip: !hasFfmpeg() }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vvt-'))
  const src = join(dir, 'src.mp4')
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=720x1280:rate=25:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src])
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'video/mp4' }); res.end(readFileSync(src)) })
  await new Promise(r => srv.listen(0, r))
  try {
    const out = await renderOverlay({ sourceUrl: `http://127.0.0.1:${srv.address().port}/v.mp4`, overlay: { headline: 'أهلاً أحمد!', subline: 'خصم 20% لك يا Ahmed', size: 72, color: '#FFFFFF', box: true, position: 'bottom', start: 0, end: 0 } }, { fontExists: existsSync })
    assert.ok(out.size > 10_000)
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width', '-of', 'json', out.out]).toString())
    assert.deepEqual(probe.streams.map(s => s.codec_name).sort(), ['aac', 'h264'])
    assert.equal(probe.streams.find(s => s.codec_name === 'h264').width, 720)
    if (process.env.KEEP_FRAME) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '1', '-i', out.out, '-frames:v', '1', process.env.KEEP_FRAME])
    await cleanup(out.dir)
  } finally { srv.close() }
})

test('call session: final transcript → app turn → TTS frames → mark → end', async () => {
  const sent = []
  const calls = []
  const app = {
    session: async () => ({ ok: true, data: { max_seconds: 60, stt: { api_key: 'k', language: 'en-US' }, tts: { api_key: 't', voice_id: 'v1', model: 'm' } } }),
    turn: async (_id, text) => { calls.push(['turn', text]); return { ok: true, data: { next: 'end', say: 'Goodbye.' } } },
    silence: async () => ({ ok: true, data: { next: 'listen', say: 'Hello?' } }),
    end: async id => { calls.push(['end', id]); return { ok: true } },
  }
  class FakeWS { constructor() { this.readyState = 1; this.h = {} } on(e, f) { this.h[e] = f } send() {} close() {} }
  const audio = new Uint8Array(400).fill(7)
  const fetchImpl = async () => ({ ok: true, body: (async function* () { yield audio })() })
  let closed = false
  const s = new CallSession({ app, kind: 'twilio', WS: FakeWS, fetchImpl, adapter: { sendAudio: b => sent.push(b.length), clear: () => {}, mark: n => sent.push(n), close: () => { closed = true } } })
  await s.start('00000000-0000-0000-0000-000000000001')
  s.onDeepgram({ type: 'Results', is_final: true, speech_final: true, channel: { alternatives: [{ transcript: 'Bye then' }] } })
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(calls[0], ['turn', 'Bye then'])
  assert.deepEqual(sent.slice(0, 2), [160, 160]) // 400 bytes → 2 frames of 160 (+80 dropped at the end)
  const mark = sent.find(x => typeof x === 'string')
  s.onMark(mark)
  assert.equal(closed, true)
  assert.deepEqual(calls[1][0], 'end')
})

test('noise without words: the bot still asks "are you there?"', async () => {
  let asked = 0
  const app = {
    session: async () => ({ ok: true, data: { max_seconds: 60, stt: { api_key: 'k', language: 'ar' }, tts: { api_key: 't', voice_id: 'v1', model: 'm' } } }),
    turn: async () => ({ ok: true, data: { next: 'listen', say: '' } }),
    silence: async () => { asked++; return { ok: true, data: { next: 'listen', say: '' } } }, end: async () => ({ ok: true }),
  }
  class FakeWS { constructor() { this.readyState = 1 } on() {} send() {} close() {} }
  const start = async () => {
    const s = new CallSession({ app, kind: 'twilio', WS: FakeWS, silenceMs: 40, adapter: { sendAudio() {}, clear() {}, mark() {}, close() {} } })
    await s.start('00000000-0000-0000-0000-000000000002')
    return s
  }
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const said = (transcript, more = {}) => ({ type: 'Results', channel: { alternatives: [{ transcript }] }, ...more })
  // A street: sounds all the time, never a word.
  const a = await start()
  for (let i = 0; i < 12; i++) { a.onDeepgram({ type: 'SpeechStarted' }); a.onDeepgram(said('', { is_final: true })); await wait(10) }
  assert.equal(asked, 1)
  a.close()
  // A guess that is taken back: interim words, then nothing.
  asked = 0
  const b = await start()
  b.onDeepgram({ type: 'SpeechStarted' }); b.onDeepgram(said('mm')); b.onDeepgram(said('', { is_final: true, speech_final: true }))
  await wait(60)
  assert.equal(asked, 1)
  b.close()
  // Somebody who is speaking is not interrupted.
  asked = 0
  const c = await start()
  c.onDeepgram({ type: 'SpeechStarted' }); c.onDeepgram(said('I would like'))
  await wait(60)
  assert.equal(asked, 0)
  c.close()
})

function hasFfmpeg() { try { execFileSync('ffmpeg', ['-version']); return existsSync('/usr/share/fonts/truetype/noto/NotoSansArabic-Bold.ttf') } catch { return false } }
