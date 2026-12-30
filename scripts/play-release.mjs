#!/usr/bin/env node
// Google Play: show the release tracks, or promote the newest internal build to production (sent to Google's review).
//   ACTION=show | promote   VERSION=1.2.0   PLAY_SERVICE_ACCOUNT_JSON=…   node scripts/play-release.mjs
import { createSign } from 'node:crypto'
const PKG = 'com.webek.wabek', API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PKG}`
const sa = JSON.parse(process.env.PLAY_SERVICE_ACCOUNT_JSON || '{}'), ACTION = process.env.ACTION || 'show', VERSION = process.env.VERSION || ''
const NOTES = [
  { language: 'en-US', text: "WABEK 1.2.0:\n• Subscribe to a plan with Google Play\n• Message logs: see what was sent and why a message failed\n• Start new chats with templates, including files\n• More reliable inbox: full history and drafts for each chat\n• Better field visits, with or without signal\n• Clearer alerts for your numbers\n• Many fixes and improvements\nFeatures appear based on your plan and team permissions." },
  { language: 'ar', text: "WABEK 1.2.0:\n• اشترك في الباقة عن طريق Google Play\n• سجل الرسائل: اعرف إيه اللي اتبعت وليه رسالة فشلت\n• ابدأ محادثات جديدة بالقوالب، ومعاها ملفات\n• صندوق وارد أثبت: المحادثة كاملة ومسودة لكل محادثة\n• زيارات ميدانية أفضل، بإنترنت أو من غيره\n• تنبيهات أوضح لأرقامك\n• إصلاحات وتحسينات كتير\nتظهر الميزات حسب باقتك وصلاحيات فريقك." },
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
await call('PUT', `/edits/${id}/tracks/production`, { track: 'production', releases: [{ name: src.name, versionCodes: src.versionCodes, status: 'completed', releaseNotes: NOTES }] })
await call('POST', `/edits/${id}:validate`)
await call('POST', `/edits/${id}:commit`)
console.log(`Sent to Google: ${src.name} (${src.versionCodes.join(',')}) → production`)
