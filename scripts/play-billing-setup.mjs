#!/usr/bin/env node
// Google Play Billing setup for WABEK — run by .github/workflows/play-billing-setup.yml.
//
//   PLAY_SERVICE_ACCOUNT_JSON=<json> DRY_RUN=true node --experimental-strip-types scripts/play-billing-setup.mjs
//
// 1. Subscriptions (Android Publisher v3 monetization API), idempotent:
//    wabek_starter / wabek_pro / wabek_business, base plans monthly / yearly
//    (auto-renewing; Business monthly only), free-trial offer trial-3d for new
//    customers. USD prices come from lib/store-iap/products.ts (the one source of
//    truth shared with the server and the app); every other region is filled with
//    Google's own conversion (monetization.convertRegionPrices). Base plans and
//    offers are activated.
// 2. Real-time developer notifications (Cloud Pub/Sub, project = the key's
//    project_id): enable the API, topic play-rtdn, publisher role for
//    google-play-developer-notifications@system.gserviceaccount.com, push
//    subscription to the WABEK endpoint with OIDC auth (the key's own service
//    account, audience = the endpoint URL). If Google Cloud refuses (Play Console
//    permissions don't include Cloud IAM), the exact manual steps are printed and
//    the run does not fail for that.
// DRY_RUN=true (default) only reads and prints what would change.
// The secret is never printed: only its client_email and project_id.
import { createSign } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import {
  APP_PACKAGE, GOOGLE_TRIAL_OFFER_ID, STORE_PLANS, STORE_PLAN_TITLES, STORE_TRIAL_DAYS, googleProductId, storePrices,
} from '../lib/store-iap/products.ts'

const DRY = String(process.env.DRY_RUN ?? 'true').toLowerCase() !== 'false'
const PKG = process.env.PACKAGE_NAME || APP_PACKAGE
const ENDPOINT = process.env.RTDN_ENDPOINT || 'https://waabek.com/api/billing/google-notifications'
const TOPIC_ID = process.env.RTDN_TOPIC || 'play-rtdn'
const SUB_ID = `${TOPIC_ID}-push`
const PLAY_NOTIFIER = 'google-play-developer-notifications@system.gserviceaccount.com'
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications'
const SCOPE_PLAY = 'https://www.googleapis.com/auth/androidpublisher'
const SCOPE_CLOUD = 'https://www.googleapis.com/auth/cloud-platform'

const rows = [] // { area, item, result, note }
const manual = []
const row = (area, item, result, note = '') => { rows.push({ area, item, result, note }); console.log(`  ${result.padEnd(16)} ${area} · ${item}${note ? ` — ${note}` : ''}`) }

class Fatal extends Error {}

// ── Credentials ──────────────────────────────────────────────────────────────
function serviceAccount() {
  const raw = (process.env.PLAY_SERVICE_ACCOUNT_JSON || '').trim()
  if (!raw) throw new Fatal('The PLAY_SERVICE_ACCOUNT_JSON secret is not set.')
  let j
  try { j = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')) } catch { throw new Fatal('PLAY_SERVICE_ACCOUNT_JSON is not a JSON key file.') }
  if (!j.client_email || !j.private_key) throw new Fatal('PLAY_SERVICE_ACCOUNT_JSON has no client_email / private_key.')
  return { email: j.client_email, key: String(j.private_key).replace(/\\n/g, '\n'), project: j.project_id || null, tokenUri: j.token_uri || 'https://oauth2.googleapis.com/token' }
}
const b64url = v => Buffer.from(v).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const tokens = {}
async function token(sa, scope) {
  if (tokens[scope]) return tokens[scope]
  const now = Math.floor(Date.now() / 1000)
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss: sa.email, scope, aud: sa.tokenUri, iat: now, exp: now + 3600 }))
  const signer = createSign('RSA-SHA256'); signer.update(`${head}.${claims}`)
  const assertion = `${head}.${claims}.${b64url(signer.sign(sa.key))}`
  const r = await fetch(sa.tokenUri, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.access_token) throw new Fatal(`Google refused the service-account key (${r.status} ${j.error || ''}). Check that the key in PLAY_SERVICE_ACCOUNT_JSON is still valid.`)
  return (tokens[scope] = j.access_token)
}
async function call(sa, scope, method, url, body) {
  const r = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await token(sa, scope)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await r.json().catch(() => ({}))
  return { status: r.status, ok: r.ok, json, message: json?.error?.message || '' }
}

// Plain-language translation of the Play errors the owner can act on.
function explainPlay(res, what) {
  const m = res.message || ''
  if (/billing permission|BILLING|in-app (products|billing)|does not have.*(in-app|billing)|app.*(not|isn't).*(monetiz|billing)/i.test(m)) {
    return new Fatal(
      'Google Play says this app cannot have subscriptions yet: no uploaded build declares the BILLING permission.\n' +
      '→ First release a build that includes billing (app 1.2.0, "Mobile app — build & publish" with upload) to the INTERNAL TESTING track,\n' +
      '  wait until Play Console shows it as available to testers, then run this workflow again.')
  }
  if (/payments? profile|merchant|payment(s)? (account|profile)|monetization.*(set ?up|not enabled)/i.test(m)) {
    return new Fatal(
      'Google Play says the developer account has no payments (merchant) profile, which paid products need.\n' +
      '→ Play Console → Settings → Developer account → Payments profile: create or link it, wait for verification, then run this workflow again.')
  }
  if (res.status === 401 || res.status === 403) {
    return new Fatal(`Google Play refused ${what} (${res.status}): the service account lacks Play Console permission for ${PKG}. Give it "Manage store presence" + "View financial data" + "Manage orders and subscriptions" in Play Console → Users and permissions. Google said: ${m}`)
  }
  return new Fatal(`Google Play error on ${what} (${res.status}): ${m || 'no details'}`)
}

// ── Money helpers ─────────────────────────────────────────────────────────────
const money = (usd, currency = 'USD') => { const cents = Math.round(usd * 100); return { currencyCode: currency, units: String(Math.floor(cents / 100)), nanos: (cents % 100) * 10_000_000 } }
const sameMoney = (a, b) => !!a && !!b && a.currencyCode === b.currencyCode && String(a.units || '0') === String(b.units || '0') && Number(a.nanos || 0) === Number(b.nanos || 0)
const fmt = m => (m ? `${m.currencyCode} ${m.units || 0}.${String(Math.round(Number(m.nanos || 0) / 1e7)).padStart(2, '0')}` : '—')

// Google converts the US price (and adds local tax), then refuses the result where it
// is above that country's own maximum, one price at a time: "yearly: Price for AE must
// be between AED 0.30 and AED 3,700.00, found AED 3,799.99" (or "€0.05 and €940.00").
// Such a price goes down to the maximum when that is at most MAX_PRICE_CUT % less;
// otherwise a new base plan is left out and reported, and the rest goes on.
const MAX_CUT = Math.min(50, Math.max(0, Number(process.env.MAX_PRICE_CUT ?? 5) || 0)) / 100
const amount = m => Number(m?.units || 0) + Number(m?.nanos || 0) / 1e9
function overMaximum(basePlans, message) {
  const m = /^\W*(\w+):\s+Price for ([A-Z]{2}) must be between \D*[\d.,]+\s+and\s+\D*?([\d.,]*\d), found \D*?([\d.,]*\d)/.exec(message || '')
  if (!m) return null
  const number = v => Number(v.replace(/,/g, ''))
  const [max, found] = [number(m[3]), number(m[4])]
  const region = basePlans.find(b => b.basePlanId === m[1])?.regionalConfigs?.find(c => c.regionCode === m[2])
  // "found" must be the price that was sent: then the numbers were read correctly.
  if (!region || !(max > 0) || max >= found || Math.abs(amount(region.price) - found) > 0.01) return null
  return { plan: m[1], country: m[2], region, max, found }
}
async function writeSubscription(sa, method, url, body, canSkip = () => false) {
  const sent = structuredClone(body)
  const notes = [] // [item, result, note]
  for (let i = 0; ; i++) {
    const r = await call(sa, SCOPE_PLAY, method, url, sent)
    const over = r.status === 400 && i < 300 ? overMaximum(sent.basePlans, r.message) : null
    if (!over) return { r, notes }
    const { plan, country, region, max, found } = over
    const was = region.price
    if (country !== 'US' && 1 - max / found <= MAX_CUT) {
      // Keep the .99 ending where the currency has decimals.
      const cents = Number(was.nanos || 0) && Number.isInteger(max) ? max * 100 - 1 : Math.floor(max * 100 + 1e-6)
      region.price = { currencyCode: was.currencyCode, units: String(Math.floor(cents / 100)), nanos: (cents % 100) * 10_000_000 }
      notes.push([`${plan}/${country}`, 'capped', `${fmt(was)} → ${fmt(region.price)} (-${((1 - max / found) * 100).toFixed(1)}%, the highest price Google allows there)`])
    } else if (canSkip(plan) && sent.basePlans.length > 1) {
      console.log(`  converted ${plan} prices: ${sent.basePlans.find(b => b.basePlanId === plan).regionalConfigs.map(c => `${c.regionCode} ${fmt(c.price)}`).join(', ')}`)
      sent.basePlans = sent.basePlans.filter(b => b.basePlanId !== plan)
      notes.push([plan, 'NOT CREATED', `${country}: Google allows at most ${was.currencyCode} ${max}, the converted price is ${found} (-${((1 - max / found) * 100).toFixed(1)}%). Allow a bigger cut (max_price_cut) or lower the price`])
      skipped = true
    } else return { r, notes }
  }
}
let skipped = false

// ── 1. Subscriptions ─────────────────────────────────────────────────────────
async function subscriptions(sa) {
  console.log(`\n== Google Play subscriptions for ${PKG} ${DRY ? '(dry run: nothing is changed)' : ''}`)
  const base = `${API}/${encodeURIComponent(PKG)}`
  const conv = {}
  let regionsVersion = null
  for (const p of storePrices()) {
    if (conv[p.usd]) continue
    const r = await call(sa, SCOPE_PLAY, 'POST', `${base}/pricing:convertRegionPrices`, { price: money(p.usd) })
    if (!r.ok) throw explainPlay(r, 'the price conversion')
    conv[p.usd] = { regions: Object.values(r.json.convertedRegionPrices || {}), other: r.json.convertedOtherRegionsPrice || {} }
    regionsVersion = r.json.regionVersion?.version || regionsVersion
  }
  const rv = regionsVersion ? `regionsVersion.version=${encodeURIComponent(regionsVersion)}` : 'regionsVersion.version=2022%2F02'

  for (const plan of STORE_PLANS) {
    const productId = googleProductId(plan)
    const offers = storePrices().filter(o => o.plan === plan)
    const desiredBase = offers.map(o => {
      const c = conv[o.usd]
      return {
        basePlanId: o.cycle,
        autoRenewingBasePlanType: {
          billingPeriodDuration: o.cycle === 'yearly' ? 'P1Y' : 'P1M',
          resubscribeState: 'RESUBSCRIBE_STATE_ACTIVE',
          prorationMode: 'SUBSCRIPTION_PRORATION_MODE_CHARGE_ON_NEXT_BILLING_DATE',
          legacyCompatible: o.cycle === 'monthly',
        },
        // Google's conversion also rounds the US price (358.99 → 359.99): the US pays exactly ours.
        regionalConfigs: c.regions.map(rp => ({ regionCode: rp.regionCode, newSubscriberAvailability: true, price: rp.regionCode === 'US' ? money(o.usd) : rp.price })),
        otherRegionsConfig: { usdPrice: c.other.usdPrice || money(o.usd), eurPrice: c.other.eurPrice, newSubscriberAvailability: true },
        _usd: money(o.usd),
      }
    })
    const strip = b => { const { _usd, ...rest } = b; return rest }
    const listings = [{ languageCode: 'en-US', title: STORE_PLAN_TITLES[plan] }]

    const got = await call(sa, SCOPE_PLAY, 'GET', `${base}/subscriptions/${productId}`)
    let current = null
    if (got.ok) current = got.json
    else if (got.status !== 404) throw explainPlay(got, `reading ${productId}`)

    if (!current) {
      if (DRY) { row('subscription', productId, 'would create', offers.map(o => `${o.cycle} ${fmt(money(o.usd))}`).join(', ')) }
      else {
        const { r, notes } = await writeSubscription(sa, 'POST', `${base}/subscriptions?productId=${productId}&${rv}`,
          { packageName: PKG, productId, listings, basePlans: desiredBase.map(strip) }, () => true)
        if (!r.ok) throw explainPlay(r, `creating ${productId}`)
        current = r.json
        row('subscription', productId, 'created', offers.map(o => `${o.cycle} ${fmt(money(o.usd))}`).join(', '))
        for (const [item, result, note] of notes) row('price', `${productId}/${item}`, result, note)
      }
    } else {
      // Compare: listing title, base plans present, period, US price.
      const diffs = []
      if (!(current.listings || []).some(l => l.title === listings[0].title)) diffs.push('title')
      const before = current
      const merged = [...(current.basePlans || [])]
      for (const want of desiredBase) {
        const have = merged.find(b => b.basePlanId === want.basePlanId)
        if (!have) { merged.push(strip(want)); diffs.push(`add ${want.basePlanId}`); continue }
        if (have.autoRenewingBasePlanType?.billingPeriodDuration !== want.autoRenewingBasePlanType.billingPeriodDuration) {
          row('base plan', `${productId}/${want.basePlanId}`, 'CONFLICT', `period is ${have.autoRenewingBasePlanType?.billingPeriodDuration || '?'} in Play Console; fix by hand`)
          continue
        }
        const us = (have.regionalConfigs || []).find(c => c.regionCode === 'US')?.price
        if (!sameMoney(us, want._usd)) {
          diffs.push(`${want.basePlanId} price ${fmt(us)} → ${fmt(want._usd)}`)
          merged[merged.indexOf(have)] = { ...have, regionalConfigs: want.regionalConfigs, otherRegionsConfig: want.otherRegionsConfig }
        }
      }
      if (!diffs.length) row('subscription', productId, 'unchanged')
      else if (DRY) row('subscription', productId, 'would update', diffs.join('; '))
      else {
        const { r, notes } = await writeSubscription(sa, 'PATCH', `${base}/subscriptions/${productId}?updateMask=listings,basePlans&${rv}`,
          { packageName: PKG, productId, listings: current.listings?.length ? current.listings.map(l => (l.languageCode === 'en-US' ? { ...l, title: listings[0].title } : l)) : listings, basePlans: merged }, bp => !(before.basePlans || []).some(b => b.basePlanId === bp))
        if (!r.ok) throw explainPlay(r, `updating ${productId}`)
        current = r.json
        row('subscription', productId, 'updated', diffs.join('; ') + ' (existing subscribers keep their price until you migrate them in Play Console)')
        for (const [item, result, note] of notes) row('price', `${productId}/${item}`, result, note)
      }
    }

    // Base plans: activate; trial offer on each.
    for (const want of desiredBase) {
      const bp = want.basePlanId
      const have = (current?.basePlans || []).find(b => b.basePlanId === bp)
      if (!have) { if (DRY) row('base plan', `${productId}/${bp}`, 'would activate'); else continue }
      else if (have.state === 'ACTIVE') row('base plan', `${productId}/${bp}`, 'unchanged', 'active')
      else if (DRY) row('base plan', `${productId}/${bp}`, 'would activate', String(have.state || 'DRAFT'))
      else {
        const r = await call(sa, SCOPE_PLAY, 'POST', `${base}/subscriptions/${productId}/basePlans/${bp}:activate`, { packageName: PKG, productId, basePlanId: bp })
        if (!r.ok) throw explainPlay(r, `activating ${productId}/${bp}`)
        row('base plan', `${productId}/${bp}`, 'activated')
      }

      const offerUrl = `${base}/subscriptions/${productId}/basePlans/${bp}/offers`
      const o = have ? await call(sa, SCOPE_PLAY, 'GET', `${offerUrl}/${GOOGLE_TRIAL_OFFER_ID}`) : { status: 404 }
      if (o.ok) {
        const days = o.json.phases?.[0]?.duration
        if (o.json.state === 'ACTIVE') row('offer', `${productId}/${bp}/${GOOGLE_TRIAL_OFFER_ID}`, 'unchanged', `active, ${days}`)
        else if (DRY) row('offer', `${productId}/${bp}/${GOOGLE_TRIAL_OFFER_ID}`, 'would activate')
        else {
          const r = await call(sa, SCOPE_PLAY, 'POST', `${offerUrl}/${GOOGLE_TRIAL_OFFER_ID}:activate`, { packageName: PKG, productId, basePlanId: bp, offerId: GOOGLE_TRIAL_OFFER_ID })
          if (!r.ok) throw explainPlay(r, `activating the ${GOOGLE_TRIAL_OFFER_ID} offer`)
          row('offer', `${productId}/${bp}/${GOOGLE_TRIAL_OFFER_ID}`, 'activated')
        }
        continue
      }
      if (o.status !== 404) throw explainPlay(o, `reading the ${GOOGLE_TRIAL_OFFER_ID} offer`)
      if (DRY) { row('offer', `${productId}/${bp}/${GOOGLE_TRIAL_OFFER_ID}`, 'would create', `${STORE_TRIAL_DAYS}-day free trial, new customers`); continue }
      const regions = conv[offers.find(x => x.cycle === bp).usd].regions
      const r = await call(sa, SCOPE_PLAY, 'POST', `${offerUrl}?offerId=${GOOGLE_TRIAL_OFFER_ID}&${rv}`, {
        packageName: PKG, productId, basePlanId: bp, offerId: GOOGLE_TRIAL_OFFER_ID,
        phases: [{ recurrenceCount: 1, duration: `P${STORE_TRIAL_DAYS}D`, regionalConfigs: regions.map(rp => ({ regionCode: rp.regionCode, free: {} })), otherRegionsConfig: { free: {} } }],
        // New customers only: never had any subscription of this app (like Apple's one trial per group).
        targeting: { acquisitionRule: { scope: { anySubscriptionInApp: {} } } },
        regionalConfigs: regions.map(rp => ({ regionCode: rp.regionCode, newSubscriberAvailability: true })),
        otherRegionsConfig: { otherRegionsNewSubscriberAvailability: true },
      })
      if (!r.ok) throw explainPlay(r, `creating the ${GOOGLE_TRIAL_OFFER_ID} offer`)
      const act = await call(sa, SCOPE_PLAY, 'POST', `${offerUrl}/${GOOGLE_TRIAL_OFFER_ID}:activate`, { packageName: PKG, productId, basePlanId: bp, offerId: GOOGLE_TRIAL_OFFER_ID })
      if (!act.ok) throw explainPlay(act, `activating the ${GOOGLE_TRIAL_OFFER_ID} offer`)
      row('offer', `${productId}/${bp}/${GOOGLE_TRIAL_OFFER_ID}`, 'created', `${STORE_TRIAL_DAYS}-day free trial, active`)
    }
  }
}

// ── 2. Real-time developer notifications (Pub/Sub) ────────────────────────────
async function notifications(sa) {
  console.log(`\n== Real-time developer notifications (Pub/Sub) ${DRY ? '(dry run)' : ''}`)
  const project = sa.project
  const topic = `projects/${project}/topics/${TOPIC_ID}`
  const sub = `projects/${project}/subscriptions/${SUB_ID}`
  const pushConfig = { pushEndpoint: ENDPOINT, oidcToken: { serviceAccountEmail: sa.email, audience: ENDPOINT } }
  const manualSteps = [
    `Google Cloud console → project "${project}" → APIs & Services → enable "Cloud Pub/Sub API".`,
    `Pub/Sub → Topics → Create topic "${TOPIC_ID}".`,
    `Topic "${TOPIC_ID}" → Permissions → Add principal ${PLAY_NOTIFIER} with role "Pub/Sub Publisher".`,
    `Topic "${TOPIC_ID}" → Create subscription "${SUB_ID}": delivery type Push, endpoint ${ENDPOINT}, ` +
      `"Enable authentication" with service account ${sa.email} and audience ${ENDPOINT}. ` +
      `(If your organisation does not allow that, leave authentication off, use ${ENDPOINT}?token=<random>, and set GOOGLE_PLAY_RTDN_TOKEN=<random> in Netlify.)`,
  ]
  if (!project) { row('pubsub', 'project', 'MANUAL', 'the key has no project_id'); manual.push(...manualSteps); return }
  const refuse = (what, r) => {
    row('pubsub', what, 'MANUAL', `Google Cloud refused (${r.status}${r.message ? `: ${r.message.slice(0, 140)}` : ''})`)
    manual.push(...manualSteps)
  }
  try {
    // API enabled?
    const svc = await call(sa, SCOPE_CLOUD, 'GET', `https://serviceusage.googleapis.com/v1/projects/${project}/services/pubsub.googleapis.com`)
    if (svc.ok && svc.json.state === 'ENABLED') row('pubsub', 'Pub/Sub API', 'unchanged', 'enabled')
    else if (DRY) row('pubsub', 'Pub/Sub API', svc.ok ? 'would enable' : 'unknown', svc.ok ? '' : `cannot read (${svc.status})`)
    else {
      const en = await call(sa, SCOPE_CLOUD, 'POST', `https://serviceusage.googleapis.com/v1/projects/${project}/services/pubsub.googleapis.com:enable`, {})
      if (!en.ok) return refuse('enable the Pub/Sub API', en)
      row('pubsub', 'Pub/Sub API', 'enabled')
      await new Promise(r => setTimeout(r, Number(process.env.PUBSUB_ENABLE_WAIT_MS ?? 15000)))
    }
    const PS = 'https://pubsub.googleapis.com/v1'
    // Topic
    const t = await call(sa, SCOPE_CLOUD, 'GET', `${PS}/${topic}`)
    if (t.ok) row('pubsub', `topic ${TOPIC_ID}`, 'unchanged')
    else if (t.status !== 404) return refuse(`read topic ${TOPIC_ID}`, t)
    else if (DRY) row('pubsub', `topic ${TOPIC_ID}`, 'would create')
    else {
      const c = await call(sa, SCOPE_CLOUD, 'PUT', `${PS}/${topic}`, {})
      if (!c.ok) return refuse(`create topic ${TOPIC_ID}`, c)
      row('pubsub', `topic ${TOPIC_ID}`, 'created')
    }
    // Publisher role for Google Play
    if (t.ok || !DRY) {
      const pol = await call(sa, SCOPE_CLOUD, 'POST', `${PS}/${topic}:getIamPolicy`, {})
      if (!pol.ok) return refuse('read the topic permissions', pol)
      const policy = pol.json || {}
      const member = `serviceAccount:${PLAY_NOTIFIER}`
      const has = (policy.bindings || []).some(b => b.role === 'roles/pubsub.publisher' && (b.members || []).includes(member))
      if (has) row('pubsub', 'publisher role for Google Play', 'unchanged')
      else if (DRY) row('pubsub', 'publisher role for Google Play', 'would grant')
      else {
        const bindings = [...(policy.bindings || [])]
        const b = bindings.find(x => x.role === 'roles/pubsub.publisher')
        if (b) b.members = [...(b.members || []), member]; else bindings.push({ role: 'roles/pubsub.publisher', members: [member] })
        const s = await call(sa, SCOPE_CLOUD, 'POST', `${PS}/${topic}:setIamPolicy`, { policy: { ...policy, bindings } })
        if (!s.ok) return refuse('grant roles/pubsub.publisher to Google Play', s)
        row('pubsub', 'publisher role for Google Play', 'granted')
      }
    } else row('pubsub', 'publisher role for Google Play', 'would grant')
    // Push subscription (OIDC)
    const s = await call(sa, SCOPE_CLOUD, 'GET', `${PS}/${sub}`)
    if (s.ok) {
      const pc = s.json.pushConfig || {}
      const same = pc.pushEndpoint === ENDPOINT && pc.oidcToken?.serviceAccountEmail === sa.email && pc.oidcToken?.audience === ENDPOINT
      if (same) row('pubsub', `push subscription ${SUB_ID}`, 'unchanged', 'OIDC')
      else if (DRY) row('pubsub', `push subscription ${SUB_ID}`, 'would update', 'endpoint / OIDC')
      else {
        const m = await call(sa, SCOPE_CLOUD, 'POST', `${PS}/${sub}:modifyPushConfig`, { pushConfig })
        if (!m.ok) return refuse(`update push subscription ${SUB_ID}`, m)
        row('pubsub', `push subscription ${SUB_ID}`, 'updated', 'OIDC')
      }
    } else if (s.status !== 404) return refuse(`read subscription ${SUB_ID}`, s)
    else if (DRY) row('pubsub', `push subscription ${SUB_ID}`, 'would create', `→ ${ENDPOINT} (OIDC as ${sa.email})`)
    else {
      const c = await call(sa, SCOPE_CLOUD, 'PUT', `${PS}/${sub}`, {
        topic, pushConfig, ackDeadlineSeconds: 60, retryPolicy: { minimumBackoff: '10s', maximumBackoff: '600s' },
      })
      if (!c.ok) {
        if (/actAs|serviceAccountUser|iam\.serviceAccounts/i.test(c.message)) {
          manual.push(`Allow the service account to sign push tokens as itself: Google Cloud console → IAM → Service accounts → ${sa.email} → Permissions → Grant access: principal ${sa.email}, role "Service Account User". Then run this workflow again.`)
        }
        return refuse(`create push subscription ${SUB_ID}`, c)
      }
      row('pubsub', `push subscription ${SUB_ID}`, 'created', `→ ${ENDPOINT} (OIDC as ${sa.email})`)
    }
  } catch (e) {
    if (e instanceof Fatal) throw e
    row('pubsub', 'setup', 'MANUAL', String(e?.message || e))
    manual.push(...manualSteps)
  }
}

// ── Main ─────────────────────────────────────────────────────────────────────
function summary(sa) {
  const lines = [
    `## Google Play billing setup ${DRY ? '(dry run)' : ''}`,
    '',
    `Package \`${PKG}\` · service account \`${sa?.email || '—'}\` · project \`${sa?.project || '—'}\``,
    '',
    '| Area | Item | Result | Note |', '|---|---|---|---|',
    ...rows.map(r => `| ${r.area} | \`${r.item}\` | **${r.result}** | ${r.note.replace(/\|/g, '/')} |`),
  ]
  const uniq = [...new Set(manual)]
  if (uniq.length) lines.push('', '### Manual steps', ...uniq.map((m, i) => `${i + 1}. ${m}`))
  lines.push('', '### Play Console (one manual click)',
    `Play Console → WABEK → Monetize with Play → Monetization setup → Real-time developer notifications: topic name \`projects/${sa?.project || '<project-id>'}/topics/${TOPIC_ID}\`, notification content "Subscriptions, voided purchases…", **Save**, then **Send test notification**. (Google offers no API for this setting.)`)
  return lines.join('\n')
}

let sa = null
let failed = false
try {
  sa = serviceAccount()
  console.log(`Service account: ${sa.email} · project: ${sa.project || '—'} · package: ${PKG} · ${DRY ? 'DRY RUN' : 'APPLY'}`)
  console.log('Prices (USD, from lib/store-iap/products.ts): ' + storePrices().map(p => `${p.plan}.${p.cycle} ${p.usd.toFixed(2)}`).join(', '))
  await subscriptions(sa)
} catch (e) {
  failed = true
  console.error(`\n✗ ${e instanceof Fatal ? e.message : (e?.stack || e)}`)
  rows.push({ area: 'subscriptions', item: '—', result: 'FAILED', note: String(e?.message || e).split('\n')[0] })
}
if (sa) {
  try { await notifications(sa) } catch (e) { console.error(`✗ ${e?.message || e}`) }
}
const text = summary(sa)
console.log('\n' + text)
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n')
process.exit(failed || skipped ? 1 : 0)
