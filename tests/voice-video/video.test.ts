import test from 'node:test'
import assert from 'node:assert/strict'
import { fillVars, cleanOverlayText, sanitizeOverlay, renderedOverlay, videoCaption, DEFAULT_OVERLAY } from '@/lib/voice-video/video/text'
import { parseTemplateInput, parseCampaignInput, parseAudience } from '@/lib/voice-video/video/input'
import {
  buildAvatarRequest, parseCreated, parsePoll, pollUrl, submitAvatar, pollAvatar, submitRender, pollRender, didAuth, keyCheckRequest, type Fetch,
} from '@/lib/voice-video/video/providers'
import { verifyBody } from '@/lib/voice-video/service-auth'
import { videoTone, campaignTone } from '@/components/voice-video/video/types'

test('placeholders', () => {
  assert.equal(fillVars('Hi {{name}}! {{ offer }} — {{first_name}}', { name: 'Sara Ali', offer: '20% off' }), 'Hi Sara Ali! 20% off — Sara')
  assert.equal(fillVars('أهلاً {name}', { name: 'أحمد' }), 'أهلاً أحمد')
  assert.equal(fillVars('Hi {{name}}', { name: '' }, 'there'), 'Hi there')
  assert.equal(fillVars('{{unknown}} stays', {}), '{{unknown}} stays')
  assert.equal(cleanOverlayText('a\u0000b\n  c'.repeat(1), 80), 'a b c')
  assert.equal(cleanOverlayText('x'.repeat(200), 80).length, 80)
})

test('overlay spec sanitising', () => {
  assert.deepEqual(sanitizeOverlay(null), DEFAULT_OVERLAY)
  const o = sanitizeOverlay({ headline: 'Hey', position: 'left', color: 'red', size: 500, start: -3, end: 2, box: false })
  assert.equal(o.position, 'bottom')
  assert.equal(o.color, '#FFFFFF')
  assert.equal(o.size, 140)
  assert.equal(o.start, 0)
  assert.equal(o.end, 2)
  assert.equal(o.box, false)
  assert.equal(sanitizeOverlay({ start: 5, end: 3 }).end, 0) // end before start → until the end
  const r = renderedOverlay(sanitizeOverlay({ headline: 'Hi {{name}}!', subline: '{{offer}}' }), { name: 'Omar\nX', offer: 'Free delivery' })
  assert.deepEqual([r.headline, r.subline], ['Hi Omar X!', 'Free delivery'])
})

test('WhatsApp caption: link + label always present, AI videos labelled', () => {
  const ai = videoCaption('en', { template: 'Hi {{name}}, {{offer}}', vars: { name: 'Sara', offer: '20% off' }, link: 'https://w/v/abc', aiGenerated: true })
  assert.equal(ai, 'Hi Sara, 20% off\n\n▶️ Watch: https://w/v/abc\n\n🤖 AI-generated video')
  const own = videoCaption('ar', { template: 'شاهد هنا: {{link}}', vars: { name: '' }, link: 'https://w/v/x', aiGenerated: false })
  assert.equal(own, 'شاهد هنا: https://w/v/x\n\n🎬 فيديو خاص لك')
  const def = videoCaption('tr', { template: null, vars: { name: '' }, link: 'L', aiGenerated: true })
  assert.match(def, /değerli müşterimiz/)
  assert.match(def, /Yapay zekâ ile oluşturulmuş video$/)
})

test('template / campaign / audience validation', () => {
  assert.deepEqual(parseTemplateInput({ kind: 'overlay', name: '' }, { partial: false }), { ok: false, field: 'name' })
  const ov = parseTemplateInput({ kind: 'overlay', name: 'Welcome', overlay: { headline: 'Hi {{name}}' }, provider: 'heygen' }, { partial: false })
  assert.equal(ov.ok && ov.values.provider, 'render')
  assert.deepEqual(parseTemplateInput({ kind: 'avatar', provider: 'render', name: 'x' }, { partial: false }), { ok: false, field: 'provider' })
  assert.deepEqual(parseTemplateInput({ kind: 'avatar', provider: 'did', name: 'x', avatar_id: 'abc', script: 'Hello {{name}}' }, { partial: false }), { ok: false, field: 'avatar_id' })
  assert.equal(parseTemplateInput({ kind: 'avatar', provider: 'did', name: 'x', avatar_id: 'https://img.example/p.jpg', script: 'Hello {{name}}' }, { partial: false }).ok, true)
  assert.deepEqual(parseTemplateInput({ kind: 'avatar', provider: 'heygen', name: 'x', avatar_id: 'Abby_1', script: 'hi' }, { partial: false }), { ok: false, field: 'script' })
  assert.deepEqual(parseTemplateInput({ cta_url: 'http://insecure' }, { partial: true, kind: 'overlay' }), { ok: false, field: 'cta_url' })
  assert.deepEqual(parseTemplateInput({ aspect: '4:3' }, { partial: true, kind: 'avatar' }), { ok: false, field: 'aspect' })

  assert.deepEqual(parseAudience({ contact_ids: ['bad', '123e4567-e89b-12d3-a456-426614174000', '123e4567-e89b-12d3-a456-426614174000'] }), { contact_ids: ['123e4567-e89b-12d3-a456-426614174000'] })
  assert.equal(parseAudience({ contact_ids: [] }), null)
  assert.deepEqual(parseAudience({ tags: ['vip', ' ', 'new'], tag_operator: 'all' }), { tags: ['vip', 'new'], tag_operator: 'all' })
  assert.deepEqual(parseAudience({ all: true }), { all: true })
  assert.equal(parseAudience({}), null)
  const c = parseCampaignInput({ name: 'Ramadan', template_id: '123e4567-e89b-12d3-a456-426614174000', audience: { all: true }, delivery: 'weird' })
  assert.equal(c.ok && c.values.delivery, 'video')
  assert.equal(c.ok && c.values.send_when_ready, true)
  assert.deepEqual(parseCampaignInput({ name: 'x', template_id: '123e4567-e89b-12d3-a456-426614174000', audience: { all: true }, wa_template_name: 'Bad-Name' }), { ok: false, field: 'wa_template_name' })
  assert.deepEqual(parseCampaignInput({ name: 'x', template_id: 'nope', audience: { all: true } }), { ok: false, field: 'template_id' })
})

test('avatar providers: request shapes, responses, polling (mocked HTTP)', async () => {
  const job = { avatarId: 'Abby_1', voiceId: 'v1', script: 'Hi Sara', aspect: '9:16' as const, background: '#000000', title: 'T' }
  const hg = buildAvatarRequest('heygen', 'key', job)
  assert.equal(hg.url, 'https://api.heygen.com/v2/video/generate')
  assert.equal(hg.headers['X-Api-Key'], 'key')
  assert.deepEqual((hg.body as any).dimension, { width: 720, height: 1280 })
  assert.equal((hg.body as any).video_inputs[0].voice.input_text, 'Hi Sara')
  const did = buildAvatarRequest('did', 'user:pass', { ...job, avatarId: 'https://img/p.jpg' })
  assert.equal(did.headers.Authorization, `Basic ${Buffer.from('user:pass').toString('base64')}`)
  assert.equal(didAuth('YWJj'), 'Basic YWJj')
  assert.equal((did.body as any).source_url, 'https://img/p.jpg')
  const sy = buildAvatarRequest('synthesia', 'k', { ...job, aspect: '16:9' })
  assert.equal((sy.body as any).aspectRatio, '16:9')
  assert.equal(parseCreated('heygen', { data: { video_id: 'h1' } }), 'h1')
  assert.equal(parseCreated('did', { id: 'tlk_1' }), 'tlk_1')
  assert.equal(parseCreated('synthesia', {}), null)
  assert.match(pollUrl('heygen', 'a b'), /video_id=a%20b$/)
  assert.deepEqual(parsePoll('heygen', { data: { status: 'completed', video_url: 'https://x/v.mp4', duration: 12 } }), { state: 'done', url: 'https://x/v.mp4', seconds: 12 })
  assert.deepEqual(parsePoll('heygen', { data: { status: 'processing' } }), { state: 'pending' })
  assert.equal(parsePoll('did', { status: 'error', error: { description: 'bad image' } }).state, 'failed')
  assert.deepEqual(parsePoll('synthesia', { status: 'complete', download: 'https://d' }), { state: 'done', url: 'https://d', seconds: null })
  assert.match(keyCheckRequest('did', 'a:b').url, /credits$/)

  const calls: { url: string; init?: any }[] = []
  const mock = (status: number, body: unknown): Fetch => async (url, init) => { calls.push({ url, init }); return { ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) } }
  assert.deepEqual(await submitAvatar(mock(200, { data: { video_id: 'v9' } }), 'heygen', 'k', job), { ok: true, id: 'v9' })
  assert.deepEqual(await submitAvatar(mock(429, { message: 'slow down' }), 'heygen', 'k', job), { ok: false, error: 'slow down', retry: true })
  assert.deepEqual(await submitAvatar(mock(400, { error: { message: 'bad avatar' } }), 'heygen', 'k', job), { ok: false, error: 'bad avatar', retry: false })
  assert.deepEqual(await pollAvatar(mock(404, {}), 'did', 'k', 'x'), { state: 'failed', error: 'not_found' })
  assert.deepEqual(await pollAvatar(mock(502, {}), 'did', 'k', 'x'), { state: 'pending' })
})

test('render service: signed requests and status mapping (mocked HTTP)', async () => {
  let seen: { url: string; headers: Record<string, string>; body?: string } | null = null
  const f: Fetch = async (url, init) => { seen = { url, headers: init?.headers || {}, body: init?.body }; return { ok: true, status: 202, json: async () => ({ status: 'done' }), text: async () => '' } }
  const svc = { url: 'https://svc', secret: 's3' }
  const r = await submitRender(f, svc, { jobId: 'j', sourceUrl: 'https://src', uploadUrl: 'https://up', callbackUrl: 'https://cb', overlay: { ...DEFAULT_OVERLAY }, rtl: false })
  assert.deepEqual(r, { ok: true })
  assert.equal(seen!.url, 'https://svc/render')
  assert.equal(verifyBody('s3', seen!.headers['x-vv-timestamp'], seen!.body || '', seen!.headers['x-vv-signature']), true)
  assert.equal((await pollRender(f, svc, 'j')).state, 'done')
  const lost: Fetch = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => '' })
  assert.deepEqual(await pollRender(lost, svc, 'j'), { state: 'failed', error: 'render_job_lost' })
})

test('status tones', () => {
  assert.equal(videoTone('sent'), 'success')
  assert.equal(videoTone('failed'), 'danger')
  assert.equal(campaignTone('generating'), 'brand')
})
