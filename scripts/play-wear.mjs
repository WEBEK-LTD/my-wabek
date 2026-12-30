#!/usr/bin/env node
// Google Play: the Wear OS build, its pictures and the texts → wear:production. Without SEND=1 it is tried and thrown away.
//   PLAY_SERVICE_ACCOUNT_JSON=…  AAB=wabek-wear.aab   node scripts/play-wear.mjs
import { createSign } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
const PKG = 'com.webek.wabek', ROOT = 'https://androidpublisher.googleapis.com', API = `${ROOT}/androidpublisher/v3/applications/${PKG}`
const sa = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON), now = Math.floor(Date.now() / 1000), b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url')
const head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`
const { access_token } = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${createSign('RSA-SHA256').update(head).sign(sa.private_key).toString('base64url')}` }) })).json()
const call = async (method, url, body, type = 'application/json') => {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${access_token}`, 'content-type': type }, body: body && type === 'application/json' ? JSON.stringify(body) : body })
  const t = await r.text(); return { ok: r.ok, status: r.status, body: t ? JSON.parse(t) : {} }
}
const say = (what, r) => { console.log(`WEAR ${what}: ${r.status} ${r.ok ? JSON.stringify(r.body).slice(0, 300) : r.body.error?.message}`); return r }
const { body: { id } } = await call('POST', `${API}/edits`, {})
const up = say('upload', await call('POST', `${ROOT}/upload/androidpublisher/v3/applications/${PKG}/edits/${id}/bundles?uploadType=media`, readFileSync(process.env.AAB), 'application/octet-stream'))
const names = async () => ((await call('GET', `${API}/edits/${id}/tracks`)).body.tracks || []).map(t => `${t.track}: ${(t.releases || []).map(r => `${r.name} ${r.versionCodes} ${r.status}`)}`).join(' | ')
console.log('WEAR tracks', await names())
const must = r => { if (!r.ok) throw new Error('stopped, nothing sent'); return r }
must(up)
const LANG = { 'en-US': 'en', ar: 'ar' }, L = 'mobile/store/listing', text = f => readFileSync(f, 'utf8').trim()
const notes = Object.entries(LANG).map(([language, l]) => ({ language, text: text(`${L}/${l}/release_notes.txt`).split('\n').filter(x => /^• (Watch|الساعة):/.test(x)).join('\n') }))
must(say('release', await call('PUT', `${API}/edits/${id}/tracks/wear:production`, { track: 'wear:production', releases: [{ name: process.env.VERSION, versionCodes: [String(up.body.versionCode)], status: 'completed', releaseNotes: notes }] })))
for (const [language, l] of Object.entries(LANG)) {
  must(say(`description ${language}`, await call('PATCH', `${API}/edits/${id}/listings/${language}`, { language, fullDescription: text(`${L}/${l}/description.txt`).replace('{{PLANS}}', text(`${L}/${l}/plans_google.txt`)) })))
  must(say(`old pictures ${language}`, await call('DELETE', `${API}/edits/${id}/listings/${language}/wearScreenshots`)))
  const dir = `mobile/store-assets/google-play-wear-os/${l}`
  for (const f of readdirSync(dir).sort()) must(say(`picture ${language} ${f}`, await call('POST', `${ROOT}/upload/androidpublisher/v3/applications/${PKG}/edits/${id}/listings/${language}/wearScreenshots?uploadType=media`, readFileSync(`${dir}/${f}`), 'image/jpeg')))
}
must(say('validate', await call('POST', `${API}/edits/${id}:validate`)))
if (process.env.SEND === '1') { must(say('SENT to Google', await call('POST', `${API}/edits/${id}:commit`))) } else say('throw away', await call('DELETE', `${API}/edits/${id}`))
