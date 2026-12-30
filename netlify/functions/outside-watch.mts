import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import { connect } from "node:http2"
import { SignJWT, importPKCS8 } from "jose"
import nodemailer from "nodemailer"

// Every 5 minutes, from Netlify: do the database, the QR server and the site answer?
// Our database runs on our own server, so when it is down nothing inside WABEK can tell
// anyone. This check needs no database: whom to tell is noted in Netlify Blobs while all
// is well. Everything is in this one file, because the other functions import nothing
// from lib/ either.

export type Part = 'database' | 'qr' | 'site'
export interface Person { token?: string; provider?: string; email?: string; lang?: string }
export interface Down { since: string; fails: number; told?: string }
export interface State { down: Partial<Record<Part, Down>>; people: Person[]; peopleAt?: string }
export interface Notice { part: Part; back: boolean; minutes: number }

/** Two checks in a row must fail, so a restart of a few seconds wakes nobody; then a reminder every 6 hours. */
const FAILS = 2, AGAIN_MS = 6 * 3600_000

/** The next state and what to say, from what answered now. A part that is not set up is left out of `ok`. */
export function step(state: State, ok: Partial<Record<Part, boolean>>, now: number): { state: State; notices: Notice[] } {
  const down: State['down'] = {}, notices: Notice[] = []
  const at = new Date(now).toISOString(), minutes = (d: Down) => Math.max(1, Math.round((now - Date.parse(d.since)) / 60_000))
  // Without the database the site cannot work: one message is enough. The site counts as not
  // told then, so one that stays down after the database is back is still reported.
  const quiet = ok.database === false
  for (const part of Object.keys(ok) as Part[]) {
    const was = state.down[part]
    if (ok[part]) {
      if (was?.told) notices.push({ part, back: true, minutes: minutes(was) })
      continue
    }
    const d: Down = was ? { ...was, fails: was.fails + 1 } : { since: at, fails: 1 }
    if (d.fails >= FAILS && !(quiet && part === 'site') && (!d.told || now - Date.parse(d.told) >= AGAIN_MS)) {
      d.told = at
      notices.push({ part, back: false, minutes: minutes(d) })
    }
    down[part] = d
  }
  return { state: { ...state, down }, notices }
}

type Lang = 'en' | 'ar' | 'fr' | 'tr'
const NAME: Record<Lang, Record<Part, string>> = {
  en: { database: 'The database', qr: 'The QR server', site: 'The website' },
  ar: { database: 'قاعدة البيانات', qr: 'سيرفر الـ QR', site: 'الموقع' },
  fr: { database: 'La base de données', qr: 'Le serveur QR', site: 'Le site' },
  tr: { database: 'Veritabanı', qr: 'QR sunucusu', site: 'Site' },
}
const TEXT: Record<Lang, { down: [string, string]; back: [string, string] }> = {
  en: { down: ['{part} is not answering', 'No answer for {n} min. Check the server host.webek.org.'], back: ['{part} is back', 'It answers again after {n} min.'] },
  ar: { down: ['{part}: مفيش رد', 'مفيش رد من {n} دقيقة. راجع السيرفر host.webek.org.'], back: ['{part}: رجع يشتغل', 'رجع يرد بعد {n} دقيقة.'] },
  fr: { down: ['{part} ne répond pas', 'Aucune réponse depuis {n} min. Vérifiez le serveur host.webek.org.'], back: ['{part} répond de nouveau', 'De retour après {n} min.'] },
  tr: { down: ['{part} yanıt vermiyor', '{n} dakikadır yanıt yok. host.webek.org sunucusunu kontrol edin.'], back: ['{part} yeniden çalışıyor', '{n} dakika sonra yeniden yanıt veriyor.'] },
}
export function textOf(n: Notice, lang?: string): { title: string; body: string } {
  const l: Lang = lang === 'ar' || lang === 'fr' || lang === 'tr' ? lang : 'en'
  const [title, body] = TEXT[l][n.back ? 'back' : 'down']
  const fill = (s: string) => s.replace('{part}', NAME[l][n.part]).replace('{n}', String(n.minutes))
  return { title: fill(title), body: fill(body) }
}

const env = (k: string) => (process.env[k] || '').trim()
const db = () => ({ url: env('WABEK_DB_URL').replace(/\/+$/, ''), key: env('WABEK_DB_KEY') })
const dbHeaders = () => ({ apikey: db().key, authorization: `Bearer ${db().key}` })

/** Tried twice: one lost packet is not an outage. */
async function answers(url: string, good: (r: Response) => Promise<boolean> | boolean, headers: Record<string, string> = {}): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(6000) })
      if (await good(r)) return true
      console.error(`[watch] ${new URL(url).host} answered ${r.status}`)
    } catch (e) { console.error(`[watch] ${new URL(url).host}:`, (e as Error).message) }
    if (!i) await new Promise(r => setTimeout(r, 2000))
  }
  return false
}

/** The admins' phones and addresses. */
async function people(): Promise<Person[]> {
  const get = async (q: string) => {
    const r = await fetch(`${db().url}/rest/v1/${q}`, { headers: dbHeaders(), signal: AbortSignal.timeout(6000) })
    if (!r.ok) throw new Error(`people ${r.status}`)
    return await r.json() as Record<string, any>[]
  }
  const admins = await get('users?select=id,email,language&role=eq.admin&is_active=is.true&limit=20')
  if (!admins.length) return []
  const tokens = await get(`mobile_push_tokens?select=token,provider,locale,prefs,user_id,actual_user_id&user_id=in.(${admins.map(a => a.id).join(',')})&limit=100`)
  return [
    ...tokens.filter(t => t.prefs?.admin !== false && (!t.actual_user_id || t.actual_user_id === t.user_id)).map(t => ({ token: t.token, provider: t.provider, lang: t.locale })),
    ...admins.filter(a => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a.email || '')).map(a => ({ email: a.email, lang: a.language })),
  ]
}

async function toApple(list: { token: string; title: string; body: string }[]): Promise<number> {
  if (!list.length || !env('APNS_KEY') || !env('APNS_KEY_ID') || !env('APNS_TEAM_ID')) return 0
  const key = await importPKCS8(env('APNS_KEY').replace(/\\n/g, '\n'), 'ES256')
  const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: env('APNS_KEY_ID') }).setIssuer(env('APNS_TEAM_ID')).setIssuedAt().sign(key)
  const client = connect('https://api.push.apple.com')
  client.on('error', e => console.error('[watch] Apple:', e.message))
  try {
    const sent = await Promise.all(list.map(m => new Promise<number>(done => {
      const timer = setTimeout(() => done(0), 5000), end = (n: number) => { clearTimeout(timer); done(n) }
      const req = client.request({ ':method': 'POST', ':path': `/3/device/${m.token}`, authorization: `bearer ${jwt}`, 'apns-topic': env('APNS_BUNDLE_ID') || 'com.webek.wabek', 'apns-push-type': 'alert', 'apns-priority': '10' })
      req.on('response', h => end(Number(h[':status']) === 200 ? 1 : 0)); req.on('error', () => end(0))
      const data = { route: 'admin_users', kind: 'server' }
      req.end(JSON.stringify({ aps: { alert: { title: m.title, body: m.body }, sound: 'default' }, ...data, body: data }))
    })))
    return sent.reduce((a, b) => a + b, 0)
  } finally { client.close() }
}

async function toGoogle(list: { token: string; title: string; body: string }[]): Promise<number> {
  if (!list.length || !env('FCM_SERVICE_ACCOUNT')) return 0
  const sa = JSON.parse(env('FCM_SERVICE_ACCOUNT')) as { client_email: string; private_key: string; project_id: string }
  const key = await importPKCS8(sa.private_key.replace(/\\n/g, '\n'), 'RS256')
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' }).setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.client_email).setAudience('https://oauth2.googleapis.com/token').setIssuedAt().setExpirationTime('1h').sign(key)
  const t = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }), signal: AbortSignal.timeout(5000) })
  const { access_token } = await t.json() as { access_token?: string }
  if (!access_token) throw new Error(`Google sign-in ${t.status}`)
  const data = { route: 'admin_users', kind: 'server' }
  const sent = await Promise.all(list.map(m => fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: 'POST', headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ message: { token: m.token, notification: { title: m.title, body: m.body }, data: { ...data, body: JSON.stringify(data) }, android: { priority: 'HIGH', notification: { channel_id: 'alerts', sound: 'default' } } } }),
  }).then(r => (r.ok ? 1 : 0), () => 0)))
  return sent.reduce((a: number, b) => a + b, 0)
}

async function toMail(list: { email: string; title: string; body: string }[]): Promise<number> {
  if (!list.length || !env('SMTP_HOST')) return 0
  const port = Number(env('SMTP_PORT') || 587), secure = env('SMTP_SECURE') === 'ssl'
  const mail = nodemailer.createTransport({ host: env('SMTP_HOST'), port, secure, requireTLS: !secure && port === 587, auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') }, connectionTimeout: 6000, greetingTimeout: 6000, socketTimeout: 8000 })
  let sent = 0
  for (const m of list) {
    try { await mail.sendMail({ from: `"${env('SMTP_FROM_NAME') || 'WABEK'}" <${env('SMTP_FROM') || 'noreply@waabek.com'}>`, to: m.email, subject: `WABEK: ${m.title}`, text: m.body }); sent++ }
    catch (e) { console.error('[watch] mail:', (e as Error).message); break }
  }
  return sent
}

/** Every way at once: one that fails must not stop the others. */
async function tell(list: Person[], notices: Notice[]): Promise<void> {
  for (const n of notices) {
    const phone = (provider: string) => list.filter(p => p.token && p.provider === provider).map(p => ({ token: p.token as string, ...textOf(n, p.lang) }))
    const mails = new Map(list.filter(p => p.email).map(p => [p.email as string, { email: p.email as string, ...textOf(n, p.lang) }]))
    const r = await Promise.allSettled([toApple(phone('apns')), toGoogle(phone('fcm')), toMail([...mails.values()])])
    console.log(`[watch] ${n.part} ${n.back ? 'back' : 'down'} after ${n.minutes} min, told:`, r.map((x, i) => `${['Apple', 'Google', 'mail'][i]} ${x.status === 'fulfilled' ? x.value : `failed (${(x.reason as Error)?.message})`}`).join(', '))
  }
}

export default async () => {
  const store = getStore({ name: 'outside-watch', consistency: 'strong' })
  const state: State = (await store.get('state', { type: 'json' }) as State | null) || { down: {}, people: [] }
  const now = Date.now(), ok: Partial<Record<Part, boolean>> = {}, site = env('URL') || 'https://waabek.com', qr = env('WA_WEB_SERVER_URL').replace(/\/+$/, '')
  await Promise.all([
    db().url && db().key ? answers(`${db().url}/rest/v1/users?select=id&limit=1`, r => r.ok, dbHeaders()).then(r => { ok.database = r }) : null,
    qr ? answers(`${qr}/health`, r => r.ok).then(r => { ok.qr = r }) : null,
    answers(`${site}/auth/login?watch=${now}`, r => r.ok).then(r => { ok.site = r }),
  ])
  const next = step(state, ok, now)
  if (ok.database && (!next.state.people.length || now - Date.parse(next.state.peopleAt || '') > 3600_000 || !next.state.peopleAt)) {
    try { next.state.people = await people(); next.state.peopleAt = new Date(now).toISOString() } catch (e) { console.error('[watch] people:', (e as Error).message) }
  }
  // Noted before telling: a run that is cut off must not repeat the message every 5 minutes.
  await store.setJSON('state', next.state)
  await tell(next.state.people, next.notices)
  console.log('[watch]', Object.entries(ok).map(([k, v]) => `${k} ${v ? 'ok' : 'DOWN'}`).join(', '), `· ${next.state.people.filter(p => p.token).length} phones, ${next.state.people.filter(p => p.email).length} addresses`)
}

export const config: Config = {
  schedule: "*/5 * * * *"
}
