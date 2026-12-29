#!/usr/bin/env node
// Google Play: show the release tracks, or promote the newest internal build to production (sent to Google's review).
//   ACTION=show | promote   VERSION=1.2.0   PLAY_SERVICE_ACCOUNT_JSON=…   node scripts/play-release.mjs
import { createSign } from 'node:crypto'
const PKG = 'com.webek.wabek', API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PKG}`
const sa = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON || '{}'), ACTION = process.env.ACTION || 'show', VERSION = process.env.VERSION || ''
const NOTES = [
  { language: 'en-US', text: 'What is new in 1.2:\n• Clearer plans screen and subscriptions through Google Play\n• Email campaigns, posts, logs and more tools from your phone\n• Faster and more stable inbox' },
]
const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url'), now = Math.floor(Date.now() / 1000)
const head = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })}`
const sig = createSign('RSA-SHA256').update(head).sign(sa.private_key).toString('base64url')
const t = await (await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${sig}` }) })).json()
if (!t.access_token) { console.error('No access token:', t.error); process.exit(1) }
const call = async (method, path, body) => {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${t.access_token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text(); if (!r.ok) throw new Error(`${method} ${path.replace(/edits\/[^/:]+/, 'edits/…')} ${r.status}: ${text.slice(0, 1500)}`)
  return text ? JSON.parse(text) : {}
}
const { id } = await call('POST', '/edits', {})
const { tracks = [] } = await call('GET', `/edits/${id}/tracks`)
for (const tr of tracks) for (const r of tr.releases || []) console.log(`track ${tr.track}: ${r.name} codes=${(r.versionCodes || []).join(',')} status=${r.status}${r.userFraction ? ` fraction=${r.userFraction}` : ''} countries=${r.countryTargeting ? JSON.stringify(r.countryTargeting) : 'default'} notes=${JSON.stringify(r.releaseNotes || [])}`)
const { listings = [] } = await call('GET', `/edits/${id}/listings`); console.log('listing languages:', listings.map(l => l.language).join(', '))
if (ACTION !== 'promote') { await call('DELETE', `/edits/${id}`); process.exit(0) }
const src = (tracks.find(x => x.track === 'internal')?.releases || []).find(r => r.status === 'completed' && r.versionCodes?.length)
if (!src || (VERSION && !String(src.name).includes(VERSION))) throw new Error(`The internal track holds ${src?.name || 'nothing'}, not ${VERSION}`)
const languages = new Set(listings.map(l => l.language))
await call('PUT', `/edits/${id}/tracks/production`, { track: 'production', releases: [{ name: src.name, versionCodes: src.versionCodes, status: 'completed', releaseNotes: NOTES.filter(n => languages.has(n.language)) }] })
await call('POST', `/edits/${id}:validate`)
await call('POST', `/edits/${id}:commit`)
console.log(`Sent to Google: ${src.name} (${src.versionCodes.join(',')}) → production`)
