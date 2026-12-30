#!/usr/bin/env node
// Google Play: show the release tracks, or promote the newest internal build to production (sent to Google's review).
//   ACTION=show | promote | promote-wear (track wear:qa → wear:production)   VERSION=1.2.0   PLAY_SERVICE_ACCOUNT_JSON=…   node scripts/play-release.mjs
import { createSign } from 'node:crypto'
import { readFileSync } from 'node:fs'
const PKG = 'com.webek.wabek', API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PKG}`
const sa = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON || '{}'), ACTION = process.env.ACTION || 'show', VERSION = process.env.VERSION || ''
const notesOf = l => readFileSync(`mobile/store/listing/${l}/release_notes.txt`, 'utf8').trim()
const NOTES = [{ language: 'en-US', text: notesOf('en') }, { language: 'ar', text: notesOf('ar') }]
for (const n of NOTES) if (n.text.length > 500) throw new Error(`Release notes ${n.language}: ${n.text.length} characters, 500 allowed`)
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
if (ACTION === 'show') for (const l of listings) console.log('LISTING', JSON.stringify(l))
const wear = ACTION === 'promote-wear', FROM = wear ? 'wear:qa' : 'internal', TO = wear ? 'wear:production' : 'production'
if (!ACTION.startsWith('promote')) { await call('DELETE', `/edits/${id}`); process.exit(0) }
const src = (tracks.find(x => x.track === FROM)?.releases || []).find(r => r.status === 'completed' && r.versionCodes?.length)
if (!src || (VERSION && !String(src.name).includes(VERSION))) throw new Error(`The ${FROM} track holds ${src?.name || 'nothing'}, not ${VERSION}`)
// The watch is only mentioned once its own app can be installed.
if (!tracks.some(x => x.track.startsWith('wear:'))) for (const n of NOTES) n.text = n.text.split('\n').filter(l => !/^• (Watch|الساعة):/.test(l)).join('\n')
console.log('NOTES', JSON.stringify(NOTES))
await call('PUT', `/edits/${id}/tracks/${TO}`, { track: TO, releases: [{ name: src.name, versionCodes: src.versionCodes, status: 'completed', releaseNotes: NOTES }] })
await call('POST', `/edits/${id}:validate`)
await call('POST', `/edits/${id}:commit`)
console.log(`Sent to Google: ${src.name} (${src.versionCodes.join(',')}) → ${TO}`)
