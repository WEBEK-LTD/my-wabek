// Public pages: a message written on a reseller's own domain goes to the reseller, the
// language of a help centre, and saving one page's title keeps the other pages.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb, type FakeDb } from '../governance/fake-postgrest'

const R = 'aaaaaaaa-0000-4000-8000-000000000001', A = 'aaaaaaaa-0000-4000-8000-000000000002'
let db: FakeDb
let admin = ''
const mails: { to: string; subject: string; replyTo?: string }[] = []

before(async () => {
  db = await startFakeDb({
    users: [{ id: R, email: 'r@x.test', role: 'user', is_active: true, token_version: 0, plan_id: 'biz', language: 'fr' }, { id: A, email: 'admin@x.test', role: 'admin', is_active: true, token_version: 0 }],
    plans: [{ id: 'biz', name: 'Business', is_active: true, allow_white_label: true }],
    white_label_settings: [
      { user_id: R, custom_domain: 'chat.agency.test', domain_verified: true, brand_name: 'Agency', support_email: 'help@agency.test' },
      { user_id: R, custom_domain: 'nomail.agency.test', domain_verified: true, brand_name: 'Agency', support_email: null },
    ],
    status_messages: [], subscriptions: [], activity_logs: [], email_templates: [], team_members: [],
    system_settings: [{ key: 'seo_pages', value: { '/pricing': { title: { en: 'Old price title', ar: 'أسعار' } }, '/about': { title: { en: 'About' } } } }],
  })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'x'.repeat(40)
  delete process.env.ADMIN_EMAIL
  Object.defineProperty(await import('../../lib/email'), 'sendEmail', { value: async (m: typeof mails[number]) => { mails.push(m); return true } })
  const { signToken } = await import('../../lib/auth')
  admin = await signToken({ userId: A, email: 'admin@x.test', role: 'admin', tv: 0 } as never)
})
after(() => db.close())

function call(handler: (q: never, s: never) => unknown, o: { method: string; body?: unknown; host?: string; token?: string; ip?: string }): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    let status = 200
    const res: Record<string, unknown> = {
      setHeader: () => res, getHeader: () => undefined, status: (s: number) => { status = s; return res },
      json: (b: unknown) => { resolve({ status, body: b }); return res }, end: () => { resolve({ status, body: null }); return res },
    }
    Promise.resolve(handler({ method: o.method, body: o.body ?? {}, query: {}, cookies: {}, url: '/api/x', socket: { remoteAddress: o.ip || '10.0.0.9' },
      headers: { host: o.host || 'waabek.com', ...(o.token ? { authorization: `Bearer ${o.token}` } : {}) } } as never, res as never)).catch(reject)
  })
}
const form = (n: number) => ({ name: 'Sara', email: `s${n}@x.test`, subject: 'Hello', message: 'Question', owner_id: 'someone-else' })

test('the contact form follows the domain it was written on', async () => {
  const { default: contact } = await import('../../pages/api/status/contact')
  assert.equal((await call(contact, { method: 'POST', body: form(1), host: 'chat.agency.test' })).status, 200)
  assert.equal(mails[0].to, 'help@agency.test')
  assert.equal(mails[0].replyTo, 's1@x.test')
  assert.equal(db.tables.status_messages[0].owner_id, R)

  assert.equal((await call(contact, { method: 'POST', body: form(2) })).status, 200)
  assert.equal(mails[1].to, 'support@waabek.com')
  assert.equal(db.tables.status_messages[1].owner_id ?? null, null, 'never taken from the form')

  for (const host of ['nomail.agency.test', 'unknown.test']) {
    const r = await call(contact, { method: 'POST', body: form(3), host })
    assert.deepEqual([r.status, r.body.code], [404, 'no_contact'], host)
  }
  assert.equal(mails.length, 2)
  const list = await call(contact, { method: 'GET', token: admin })
  assert.deepEqual(list.body.messages.map((m: { email: string }) => m.email), ['s2@x.test'])
})

test('a help centre opens in the language most of its articles are in', async () => {
  const { centerLang } = await import('../../lib/crm-support/kb-public')
  const a = (...l: string[]) => l.map(language => ({ language }))
  assert.equal(centerLang(a('tr', 'tr', 'en'), 'ar'), 'tr')
  assert.equal(centerLang(a('en', 'ar'), 'ar'), 'ar', 'a tie goes to the owner')
  assert.equal(centerLang([], 'ar'), 'ar')
  assert.equal(centerLang([], 'de'), 'en')
})

test('saving one page leaves the others as they are', async () => {
  const { default: seo } = await import('../../pages/api/admin/seo')
  const stored = () => { const v = db.tables.system_settings.find(s => s.key === 'seo_pages')!.value; return typeof v === 'string' ? JSON.parse(v) : v }
  const r = await call(seo, { method: 'PUT', token: admin, body: { page: { path: '/pricing', title: { en: 'New price title' } } } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(stored()['/pricing'].title.en, 'New price title')
  assert.equal(stored()['/pricing'].title.ar, 'أسعار')
  assert.equal(stored()['/about'].title.en, 'About')
  assert.equal((await call(seo, { method: 'PUT', token: admin, body: { page: { path: 'pricing' } } })).status, 400)
})
