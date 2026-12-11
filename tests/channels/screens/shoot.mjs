// Screenshots of the channels-wave screens with every API mocked (page.route).
//   node tests/channels/screens/shoot.mjs <baseUrl> <outDir> [only]
// Runs each screen in en + ar, light + dark, 1440 + 390 against a running
// `next start`. Mocks come from tests/channels/screens/*.mocks.json (forks)
// and ./channels.mocks.mjs; any other /api call gets an empty 200 JSON.
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { channelsMocks, channelsEmptyMocks, chatMocks } from './channels.mocks.mjs'

// Playwright is resolved like `require` (also from a global install).
const { chromium } = createRequire(import.meta.url)('playwright')

const dir = path.dirname(fileURLToPath(import.meta.url))
const [base = 'http://localhost:3210', outDir = 'screens-out', only = ''] = process.argv.slice(2)
fs.mkdirSync(outDir, { recursive: true })
const load = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))
const email = load('email.mocks.json'), groups = load('groups.mocks.json'), reviews = load('reviews.mocks.json'), zapier = load('zapier.mocks.json')

const ALL_ON = Object.fromEntries(['allow_omnichannel', 'allow_email_marketing', 'allow_wa_groups', 'allow_wa_newsletters', 'allow_google_reviews', 'allow_zapier_make', 'allow_google_sheets', 'allow_crm', 'allow_crm_customers', 'allow_api_access', 'allow_helpdesk'].map(k => [k, true]))
const shell = lang => ({
  '/api/auth/me': { user: { id: 'u', email: 'owner@example.com', name: 'Sample Owner', role: 'user', plan_id: 'p', language: lang, is_verified: true } },
  '/api/billing/plan-features': { plan: { name: 'Business' }, features: { ...ALL_ON, max_channel_accounts: -1, max_email_sends_month: 100000, max_sheets_syncs: -1 } },
  '/api/notifications': { notifications: [], unread: 0 },
  '/api/seo/public': {},
})

const SCREENS = [
  { name: 'channels', route: '/dashboard/channels', mocks: channelsMocks, full: true },
  { name: 'channels-empty', route: '/dashboard/channels', mocks: channelsEmptyMocks, full: true, only: ['1440'] },
  { name: 'inbox-list', route: '/dashboard/chat', mocks: chatMocks },
  { name: 'inbox-thread', route: '/dashboard/chat', mocks: chatMocks, click: 'button:has-text("Lina K.")' },
  ...email.routes.map((r, i) => ({ name: `email-${['campaigns', 'audiences', 'suppression', 'settings', 'editor', 'report', 'unsubscribe'][i] || i}`, route: r, mocks: email.mocks, full: true })),
  { name: 'groups', route: '/dashboard/wa-groups', mocks: groups.mocks, full: false },
  { name: 'reviews', route: '/dashboard/google-reviews', mocks: reviews.states.connected, full: true },
  { name: 'reviews-connect', route: '/dashboard/google-reviews', mocks: reviews.states.not_connected, full: true, only: ['1440'] },
  { name: 'zapier', route: '/dashboard/zapier', mocks: zapier.mocks, full: true },
]

function lookup(mocks, method, pathname) {
  const keyed = mocks[`${method} ${pathname}`]
  if (keyed !== undefined) return keyed
  if (mocks[pathname] !== undefined && (method === 'GET' || !mocks[`POST ${pathname}`])) return method === 'GET' ? mocks[pathname] : undefined
  // longest prefix match for GETs (e.g. /api/notifications?limit=10 → /api/notifications)
  if (method === 'GET') {
    const k = Object.keys(mocks).filter(k => !k.includes(' ') && pathname.startsWith(k + '/')).sort((a, b) => b.length - a.length)[0]
    if (k && mocks[k]?.__prefix) return mocks[k]
  }
  return undefined
}

const browser = await chromium.launch()
const problems = []
for (const s of SCREENS) {
  if (only && !s.name.startsWith(only)) continue
  for (const lang of ['en', 'ar']) for (const theme of ['light', 'dark']) for (const width of [1440, 390]) {
    if (s.only && !s.only.includes(String(width))) continue
    if (s.only && (theme === 'dark' && lang === 'en')) continue
    const ctx = await browser.newContext({ viewport: { width, height: width > 600 ? 900 : 844 }, deviceScaleFactor: 1, locale: lang === 'ar' ? 'ar' : 'en-GB' })
    await ctx.addInitScript(([l, t]) => { try { localStorage.setItem('wabek_lang', l); localStorage.setItem('wabek_theme', t) } catch {} }, [lang, theme])
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', e => errors.push(String(e.message || e)))
    const mocks = { ...shell(lang), ...s.mocks }
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.hostname.includes('fonts.g')) return route.abort()
      if (!url.pathname.startsWith('/api/')) return route.continue()
      const method = route.request().method()
      let body = lookup(mocks, method, url.pathname)
      let status = 200
      if (body && typeof body === 'object' && '__status' in body) { status = body.__status; body = body.body ?? body }
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body ?? {}) })
    })
    const file = path.join(outDir, `${s.name}-${lang}-${theme}-${width}.png`)
    try {
      await page.goto(base + s.route, { waitUntil: 'networkidle', timeout: 45000 })
      if (s.click) {
        const el = page.locator(s.click).first()
        if (await el.count()) { await el.click(); await page.waitForTimeout(600) }
      }
      await page.waitForTimeout(700)
      if (s.full) {
        // The dashboard scrolls an inner container: grow the viewport to its content.
        const h = await page.evaluate(() => {
          let max = document.documentElement.scrollHeight
          for (const el of Array.from(document.querySelectorAll('*'))) {
            const st = getComputedStyle(el)
            if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 4) max = Math.max(max, el.scrollHeight + el.getBoundingClientRect().top + 24)
          }
          return Math.ceil(max)
        })
        await page.setViewportSize({ width, height: Math.min(Math.max(h, width > 600 ? 900 : 844), 6000) })
        await page.waitForTimeout(400)
      }
      await page.screenshot({ path: file, fullPage: !!s.full })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (overflow > 1) problems.push(`${path.basename(file)}: horizontal overflow ${overflow}px`)
    } catch (e) { problems.push(`${path.basename(file)}: ${e.message.split('\n')[0]}`) }
    if (errors.length) problems.push(`${path.basename(file)}: page errors: ${errors.slice(0, 2).join(' | ')}`)
    await ctx.close()
  }
}
await browser.close()
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'no problems')
