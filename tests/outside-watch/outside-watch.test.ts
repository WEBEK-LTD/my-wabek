// The check from outside our server (netlify/functions/outside-watch.mts): the whole run against
// stand-ins for the database, the QR server, the site, Google and the mail server.
// Run: node scripts/run-ts-tests.mjs tests/outside-watch
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import { createServer as tcp, type AddressInfo } from 'node:net'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { BlobsServer } from '@netlify/blobs/server'
// eslint-disable-next-line @typescript-eslint/no-var-requires
require.extensions['.mts'] = require.extensions['.ts']
// eslint-disable-next-line @typescript-eslint/no-var-requires
const watch = require('../../netlify/functions/outside-watch.mts') as {
  default(): Promise<void>
  step(state: State, ok: Record<string, boolean>, now: number): { state: State; notices: { part: string; back: boolean; minutes: number }[] }
  textOf(n: { part: string; back: boolean; minutes: number }, lang?: string): { title: string; body: string }
}
interface State { down: Record<string, unknown>; people: unknown[] }

const MIN = 60_000, T = Date.parse('2027-01-01T00:00:00Z')

test('one failed check says nothing, the second does, then a reminder after 6 hours, then "back"', () => {
  let s: State = { down: {}, people: [] }
  const at = (m: number, database: boolean) => { const r = watch.step(s, { database, qr: true, site: true }, T + m * MIN); s = r.state; return r.notices }
  assert.deepEqual(at(0, true), [])
  assert.deepEqual(at(5, false), [])
  assert.deepEqual(at(10, false), [{ part: 'database', back: false, minutes: 5 }])
  assert.deepEqual(at(15, false), [])
  assert.deepEqual(at(369, false), [])
  assert.deepEqual(at(370, false), [{ part: 'database', back: false, minutes: 365 }])
  assert.deepEqual(at(375, true), [{ part: 'database', back: true, minutes: 370 }])
  assert.deepEqual(at(380, true), [])
  assert.deepEqual(s.down, {})
})

test('a short restart is never mentioned, not even as "back"', () => {
  const a = watch.step({ down: {}, people: [] }, { qr: false }, T)
  assert.deepEqual(watch.step(a.state, { qr: true }, T + 5 * MIN).notices, [])
})

test('the site is not reported on its own while the database is down', () => {
  const a = watch.step({ down: {}, people: [] }, { database: false, site: false, qr: true }, T)
  assert.deepEqual(watch.step(a.state, { database: false, site: false, qr: true }, T + 5 * MIN).notices.map(n => n.part), ['database'])
})

test('a site that stays down after the database is back is reported then, and its return too', () => {
  let s: State = { down: {}, people: [] }
  const at = (m: number, database: boolean, site: boolean) => { const r = watch.step(s, { database, site }, T + m * MIN); s = r.state; return r.notices.map(n => `${n.part} ${n.back ? 'back' : 'down'}`) }
  at(0, false, false)
  assert.deepEqual(at(5, false, false), ['database down'])
  assert.deepEqual(at(10, true, false).sort(), ['database back', 'site down'])
  assert.deepEqual(at(15, true, true), ['site back'])
  // Back together: the site was never mentioned.
  s = { down: {}, people: [] }; at(0, false, false); at(5, false, false)
  assert.deepEqual(at(10, true, true), ['database back'])
})

test('every language has every text filled in', () => {
  for (const lang of ['en', 'ar', 'fr', 'tr', undefined, 'xx']) for (const part of ['database', 'qr', 'site'] as const) for (const back of [true, false]) {
    const t = watch.textOf({ part, back, minutes: 7 }, lang)
    assert.ok(t.title && t.body.includes('7') && !/[{}]/.test(t.title + t.body), JSON.stringify(t))
  }
  assert.match(watch.textOf({ part: 'qr', back: false, minutes: 5 }, 'ar').title, /QR/)
})

const up = { database: true, qr: true, site: true }
const mails: string[] = [], pushes: any[] = [], asked: string[] = []
let host: Server, smtp: ReturnType<typeof tcp>, blobs: BlobsServer, dir: string
const port = (s: { address(): any }) => (s.address() as AddressInfo).port
const real = globalThis.fetch

before(async () => {
  host = createServer((req, res) => {
    const url = req.url || '', say = (ok: boolean, body: unknown) => { res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
    if (url.startsWith('/rest/v1/')) {
      asked.push(url)
      if (req.headers.apikey !== 'secret-key') { res.writeHead(401); return res.end() }
      if (url.includes('mobile_push_tokens')) return say(up.database, [
        { token: 'android-1', provider: 'fcm', locale: 'ar', prefs: {}, user_id: 'a1', actual_user_id: null },
        { token: 'android-off', provider: 'fcm', locale: 'en', prefs: { admin: false }, user_id: 'a1', actual_user_id: null },
        { token: 'android-member', provider: 'fcm', locale: 'en', prefs: null, user_id: 'a1', actual_user_id: 'm9' },
      ])
      return say(up.database, url.includes('role=eq.admin') ? [{ id: 'a1', email: 'boss@example.com', language: 'en' }, { id: 'a2', email: 'not-an-address', language: 'en' }] : [{ id: 'a1' }])
    }
    if (url === '/health') return say(up.qr, { ok: true })
    return say(up.site, {})
  }).listen(0)
  smtp = tcp(sock => {
    let data = false, text = ''
    sock.write('220 test\r\n')
    sock.on('data', b => {
      const s = b.toString()
      if (data) { text += s; if (text.endsWith('\r\n.\r\n')) { data = false; mails.push(text); text = ''; sock.write('250 ok\r\n') } return }
      if (/^EHLO/i.test(s)) sock.write('250-test\r\n250 AUTH PLAIN\r\n')
      else if (/^AUTH/i.test(s)) sock.write('235 ok\r\n')
      else if (/^DATA/i.test(s)) { data = true; sock.write('354 go\r\n') }
      else if (/^QUIT/i.test(s)) sock.end('221 bye\r\n')
      else sock.write('250 ok\r\n')
    })
    sock.on('error', () => {})
  }).listen(0)
  dir = mkdtempSync(path.join(tmpdir(), 'watch-'))
  blobs = new BlobsServer({ directory: dir, token: 't', port: 0 })
  const b = await blobs.start()
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  const at = `http://127.0.0.1:${port(host)}`
  Object.assign(process.env, {
    NETLIFY_BLOBS_CONTEXT: Buffer.from(JSON.stringify({ edgeURL: `http://127.0.0.1:${b.port}`, uncachedEdgeURL: `http://127.0.0.1:${b.port}`, token: 't', siteID: 's', deployID: 'd', primaryRegion: 'x' })).toString('base64'),
    WABEK_DB_URL: at, WABEK_DB_KEY: 'secret-key', WA_WEB_SERVER_URL: `${at}/`, URL: at,
    FCM_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'x@example.com', private_key: privateKey, project_id: 'p' }),
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port(smtp)), SMTP_USER: 'u', SMTP_PASS: 'p',
  })
  delete process.env.APNS_KEY
  globalThis.fetch = (async (url: any, init?: any) => {
    const u = String(url?.url || url)
    if (u.startsWith('https://oauth2.googleapis.com/')) return Response.json({ access_token: 'g' })
    if (u.startsWith('https://fcm.googleapis.com/')) { pushes.push(JSON.parse(init.body).message); return Response.json({}) }
    return real(url, init)
  }) as typeof fetch
})
after(async () => { globalThis.fetch = real; await blobs.stop(); host.close(); smtp.close(); rmSync(dir, { recursive: true, force: true }) })

test('the whole run: people are noted while all is well and told when the database cannot say who they are', async () => {
  await watch.default()
  assert.equal(asked.filter(u => u.includes('role=eq.admin')).length, 1)
  await watch.default()
  assert.equal(asked.filter(u => u.includes('role=eq.admin')).length, 1, 'not asked again within the hour')
  assert.equal(pushes.length + mails.length, 0)
  up.database = false
  await watch.default()
  assert.equal(pushes.length + mails.length, 0, 'the first failure is not reported')
  await watch.default()
  assert.deepEqual(pushes.map(p => p.token), ['android-1'], 'only an admin phone that wants these notices')
  assert.match(pushes[0].notification.title, /قاعدة البيانات/)
  assert.equal(mails.length, 1)
  assert.match(mails[0], /To: boss@example\.com/)
  assert.match(mails[0], /The database is not answering/)
  await watch.default()
  assert.equal(pushes.length, 1, 'not repeated')
  up.database = true
  await watch.default()
  assert.equal(pushes.length, 2)
  assert.match(pushes[1].notification.title, /رجع/)
  assert.match(mails[1], /The database is back/)
})
