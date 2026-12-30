#!/usr/bin/env node
// Google Play: can this account's tracks take a Wear OS build? Tries it in an edit that is thrown away.
//   PLAY_SERVICE_ACCOUNT_JSON=…  AAB=wabek-wear.aab   node scripts/play-wear.mjs
import { createSign } from 'node:crypto'
import { readFileSync } from 'node:fs'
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
say('create closed track', await call('POST', `${API}/edits/${id}/tracks`, { track: 'wear:closed', type: 'CLOSED_TESTING', formFactor: 'WEAR' }))
say('tracks', await call('GET', `${API}/edits/${id}/tracks`))
const code = up.body.versionCode
for (const track of ['wear:qa', 'wear:production', 'wear:closed']) say(`put ${track}`, await call('PUT', `${API}/edits/${id}/tracks/${track}`, { track, releases: [{ versionCodes: [String(code)], status: 'completed' }] }))
say('validate', await call('POST', `${API}/edits/${id}:validate`))
say('throw away', await call('DELETE', `${API}/edits/${id}`))
