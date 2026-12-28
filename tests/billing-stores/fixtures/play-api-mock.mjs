// Fake Google APIs (OAuth, Android Publisher monetization, Service Usage, Pub/Sub) for
// tests/billing-stores/play-setup.test.ts. Loaded with --import; state persists in MOCK_STATE.
import { readFileSync, writeFileSync } from 'node:fs'
const F = process.env.MOCK_STATE
const store = F ? (() => { try { return JSON.parse(readFileSync(F, 'utf8')) } catch { return null } })() || { subs: {}, offers: {}, topic: false, policy: { bindings: [] }, sub: null, svc: 'DISABLED' } : { subs: {}, offers: {}, topic: false, policy: { bindings: [] }, sub: null, svc: 'DISABLED' }
process.on('exit', () => { if (F) writeFileSync(F, JSON.stringify(store)) })
const log = []
globalThis.__log = log
const J = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)); const m = init.method || 'GET'; let body = null; try { body = init.body ? JSON.parse(init.body) : null } catch {}
  log.push(`${m} ${u.pathname}`)
  if (u.host === 'oauth2.googleapis.com') return J(200, { access_token: 'x' })
  const p = u.pathname
  if (p.endsWith('/pricing:convertRegionPrices')) {
    const usd = body.price
    if (process.env.MOCK_NOBILLING) return J(400, { error: { message: 'This app does not have the BILLING permission. Please upload an APK with it.' } })
    return J(200, { regionVersion: { version: '2022/02' }, convertedRegionPrices: { US: { regionCode: 'US', price: { ...usd, units: String(Number(usd.units) + 1) } }, EG: { regionCode: 'EG', price: { currencyCode: 'EGP', units: process.env.MOCK_EGP || '999', nanos: 990000000 } } }, convertedOtherRegionsPrice: { usdPrice: usd, eurPrice: { currencyCode: 'EUR', units: '30' } } })
  }
  let mm
  // Google's per-country maximum, reported one price at a time.
  if (process.env.MOCK_MAX_EGP && (m === 'POST' || m === 'PATCH') && body?.basePlans && !p.includes('/basePlans/')) {
    const max = Number(process.env.MOCK_MAX_EGP)
    const cur = process.env.MOCK_SYMBOL || 'EGP\u00a0'
    for (const b of body.basePlans) {
      if (process.env.MOCK_ONLY && b.basePlanId !== process.env.MOCK_ONLY) continue
      const c = b.regionalConfigs.find(x => x.regionCode === 'EG').price
      if (Number(c.units) + (c.nanos || 0) / 1e9 > max) return J(400, { error: { message: `${b.basePlanId}: Price for EG must be between ${cur}5.00 and ${cur}${max.toLocaleString('en-US', { minimumFractionDigits: 2 })}, found ${cur}${Number(c.units).toLocaleString('en-US')}.99` } })
    }
  }
  if ((mm = /\/subscriptions\/(wabek_[a-z]+)\/basePlans\/(\w+)\/offers\/([\w-]+):activate$/.exec(p))) { store.offers[mm.slice(1).join('/')].state = 'ACTIVE'; return J(200, {}) }
  if ((mm = /\/subscriptions\/(wabek_[a-z]+)\/basePlans\/(\w+)\/offers\/([\w-]+)$/.exec(p))) { const o = store.offers[mm.slice(1).join('/')]; return o ? J(200, o) : J(404, {}) }
  if ((mm = /\/subscriptions\/(wabek_[a-z]+)\/basePlans\/(\w+)\/offers$/.exec(p)) && m === 'POST') { store.offers[`${mm[1]}/${mm[2]}/${u.searchParams.get('offerId')}`] = { ...body, state: 'INACTIVE' }; return J(200, body) }
  if ((mm = /\/subscriptions\/(wabek_[a-z]+)\/basePlans\/(\w+):activate$/.exec(p))) { const s = store.subs[mm[1]]; s.basePlans.find(b => b.basePlanId === mm[2]).state = 'ACTIVE'; return J(200, s) }
  if ((mm = /\/subscriptions\/(wabek_[a-z]+)$/.exec(p))) {
    if (m === 'GET') return store.subs[mm[1]] ? J(200, store.subs[mm[1]]) : J(404, {})
    if (m === 'PATCH') { store.subs[mm[1]] = { ...body, basePlans: body.basePlans.map(b => ({ state: 'DRAFT', ...b })) }; return J(200, store.subs[mm[1]]) }
  }
  if (p.endsWith('/subscriptions') && m === 'POST') { const id = u.searchParams.get('productId'); store.subs[id] = { ...body, basePlans: body.basePlans.map(b => ({ ...b, state: 'DRAFT' })) }; return J(200, store.subs[id]) }
  if (u.host === 'serviceusage.googleapis.com') { if (m === 'POST') { store.svc = 'ENABLED'; return J(200, {}) } return J(200, { state: store.svc }) }
  if (u.host === 'pubsub.googleapis.com') {
    if (process.env.MOCK_PUBSUB_403) return J(403, { error: { message: 'User not authorized to perform this action.' } })
    if (p.endsWith(':getIamPolicy')) return J(200, store.policy)
    if (p.endsWith(':setIamPolicy')) { store.policy = body.policy; return J(200, store.policy) }
    if (p.includes('/topics/')) { if (m === 'PUT') { store.topic = true; return J(200, {}) } return store.topic ? J(200, {}) : J(404, {}) }
    if (p.includes('/subscriptions/')) { if (m === 'PUT') { store.sub = body; return J(200, body) } return store.sub ? J(200, store.sub) : J(404, {}) }
  }
  return J(500, { error: { message: `unmocked ${m} ${p}` } })
}
