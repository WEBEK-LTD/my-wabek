// Screenshots of the CRM insights & B2B screens with mocked APIs (no database).
// Usage: npx next build && npx next start -p 3999 &  node scripts/insights-b2b-screenshots.mjs [outDir]
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright') // the preinstalled Playwright (not a project dependency)
import { mkdirSync } from 'node:fs'

const BASE = process.env.BASE_URL || 'http://localhost:3999'
const OUT = process.argv[2] || 'docs/screenshots/insights-b2b'
mkdirSync(OUT, { recursive: true })

const now = Date.now()
const iso = d => new Date(now - d * 86400000).toISOString()
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = uuid(1)

const features = {
  allow_crm: true, allow_crm_customers: true, allow_churn_forecast: true, allow_rfm: true, allow_photo_reco: true,
  allow_companies: true, allow_branches: true, allow_custom_objects: true, allow_appointments: true, allow_commerce: true,
  max_companies: 10000, max_branches: 5, max_custom_objects: 20, max_photo_reco_month: 300,
}
const people = [
  { id: ME, name: 'Account owner', email: 'owner@example.test', avatar_url: null, role: 'owner' },
  { id: uuid(2), name: 'Nour', email: 'nour@example.test', avatar_url: null, role: 'agent' },
  { id: uuid(3), name: 'Karim', email: 'karim@example.test', avatar_url: null, role: 'agent' },
]
const drivers = [
  [{ key: 'very_overdue', points: 40, value: 96 }, { key: 'open_tickets', points: 8, value: 1 }, { key: 'happy_customer', points: -10, value: 5 }],
  [{ key: 'overdue', points: 20, value: 51 }, { key: 'replies_dropped', points: 10, value: 1 }, { key: 'low_satisfaction', points: 15, value: 2 }],
  [{ key: 'fewer_orders', points: 15, value: 0 }, { key: 'gone_quiet', points: 10, value: 74 }],
  [{ key: 'single_old_order', points: 15, value: 120 }, { key: 'sla_breached', points: 6, value: 1 }, { key: 'open_tickets', points: 16, value: 2 }],
]
const names = ['Sara A.', 'Omar K.', 'Lina M.', 'Yusuf T.', 'Maya R.', 'Hadi S.']
const customers = names.map((n, i) => ({
  contact_id: uuid(100 + i), orders_count: [14, 6, 3, 1, 9, 4][i], revenue: [4820, 1260, 540, 90, 2210, 610][i], avg_order_value: [344, 210, 180, 90, 245, 152][i],
  last_order_at: iso([96, 51, 40, 120, 20, 70][i]), recency_days: [96, 51, 40, 120, 20, 70][i], r_score: [2, 3, 3, 1, 4, 2][i], f_score: [5, 4, 3, 1, 5, 3][i], m_score: [5, 4, 3, 1, 5, 3][i],
  rfm_segment: ['cant_lose', 'loyal', 'need_attention', 'lost', 'champions', 'at_risk'][i], clv_historical: [4820, 1260, 540, 90, 2210, 610][i], clv_predicted: [1310.4, 980, 310, 12, 2650, 280][i],
  churn_risk: [78, 62, 48, 71, 22, 55][i], churn_level: ['high', 'high', 'medium', 'high', 'low', 'medium'][i], churn_drivers: drivers[i % 4],
  contact: { id: uuid(100 + i), name: n, phone: `96650000000${i}`, lifecycle_stage: ['vip', 'repeat', 'customer', 'customer', 'vip', 'repeat'][i], opted_out: false },
}))
const months = [5, 4, 3, 2, 1].map(k => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 10) })
const nextMonth = (() => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 10) })()
const run = {
  id: uuid(9), created_at: iso(0.02), trigger: 'manual', customers: 160, currency: 'SAR', marked_at_risk: 0,
  forecast: { month: nextMonth, total: 48250, low: 39100, high: 57400, parts: { run_rate: 36400, pipeline: 9850, recurring: 2000 },
    counts: { months: 5, deals: 7, undated_deals: 3, subscriptions: 12, renewals: 14 }, trend: 0.12,
    drivers: [{ key: 'run_rate', value: 36400 }, { key: 'pipeline', value: 9850 }, { key: 'recurring', value: 2000 }, { key: 'trend_up', value: 12 }, { key: 'undated_deals', value: 3 }] },
  segments: { champions: { count: 14, revenue: 31200, clv: 26800 }, loyal: { count: 22, revenue: 24100, clv: 15400 }, potential_loyalists: { count: 18, revenue: 9300, clv: 7200 },
    new_customers: { count: 11, revenue: 2400, clv: 2100 }, promising: { count: 9, revenue: 1800, clv: 1200 }, need_attention: { count: 16, revenue: 7600, clv: 3900 },
    about_to_sleep: { count: 12, revenue: 2900, clv: 900 }, at_risk: { count: 15, revenue: 11800, clv: 3100 }, cant_lose: { count: 6, revenue: 14900, clv: 4200 },
    hibernating: { count: 21, revenue: 4100, clv: 600 }, lost: { count: 16, revenue: 1500, clv: 40 } },
  stats: { revenue_total: 111600, clv_predicted_total: 65440, churn: { low: 101, medium: 37, high: 22 }, revenue_at_risk: 9820, skipped_deals_currency: 0,
    history: months.map((m, i) => ({ month: m, revenue: [31800, 35200, 34100, 38900, 36200][i], recurring: [1800, 1900, 1900, 2000, 2000][i], orders: [180, 196, 190, 214, 201][i] })) },
}
const overview = {
  run, settings: { auto_at_risk: false, at_risk_threshold: 70, photo_mode: 'suggest', photo_max_products: 3, photo_min_score: 35 },
  features: { churn: true, rfm: true, photo: true }, photo_usage: { used: 42, limit: 300 }, can_edit: true,
  no_show: [
    { id: uuid(300), customer_name: 'Hadi S.', customer_phone: '966500000010', starts_at: new Date(now + 86400000 * 1.2).toISOString(), status: 'confirmed', risk_score: 72, deposit_status: 'none', customer_confirmed_at: null, service: { name: 'Consultation' } },
    { id: uuid(301), customer_name: 'Maya R.', customer_phone: '966500000011', starts_at: new Date(now + 86400000 * 2.4).toISOString(), status: 'pending', risk_score: 41, deposit_status: 'none', customer_confirmed_at: null, service: { name: 'Follow-up' } },
    { id: uuid(302), customer_name: 'Sara A.', customer_phone: '966500000012', starts_at: new Date(now + 86400000 * 3.1).toISOString(), status: 'confirmed', risk_score: 8, deposit_status: 'paid', customer_confirmed_at: iso(1), service: { name: 'Treatment' } },
  ],
}
const productSvg = color => `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#f1ede6"/><path d="M110 150h180l20 190H90z" fill="${color}"/><path d="M150 150c0-50 100-50 100 0" stroke="#5b3a29" stroke-width="14" fill="none"/></svg>`
const products = {
  [uuid(400)]: { id: uuid(400), name: 'Red leather handbag', price: 349, currency: 'SAR', image_url: 'https://media.test/p1.svg', sku: 'BAG-RED', is_active: true },
  [uuid(401)]: { id: uuid(401), name: 'Burgundy shoulder bag', price: 289, currency: 'SAR', image_url: 'https://media.test/p2.svg', sku: 'BAG-BRG', is_active: true },
  [uuid(402)]: { id: uuid(402), name: 'Leather wallet', price: 119, currency: 'SAR', image_url: null, sku: 'WAL-1', is_active: true },
}
const photos = { photos: [
  { id: uuid(500), phone: '966500000001', media_url: 'https://media.test/photo1.svg', mode: 'suggest', status: 'matched', description: 'A red leather handbag with a short top handle.',
    matches: [{ product_id: uuid(400), score: 86, reasons: ['category', 'color', 'material'], terms: [] }, { product_id: uuid(401), score: 61, reasons: ['category', 'material'], terms: [] }, { product_id: uuid(402), score: 28, reasons: ['material'], terms: [] }],
    replied_at: null, reply_error: null, created_at: iso(0.05), contact: { id: uuid(100), name: 'Sara A.', phone: '966500000001' } },
  { id: uuid(501), phone: '966500000002', media_url: 'https://media.test/photo2.svg', mode: 'auto', status: 'matched', description: 'A burgundy shoulder bag.',
    matches: [{ product_id: uuid(401), score: 74, reasons: ['category', 'color'], terms: [] }], replied_at: iso(0.2), reply_error: null, created_at: iso(0.3), contact: { id: uuid(101), name: 'Omar K.', phone: '966500000002' } },
], products, total: 2 }
const companies = [
  { id: uuid(600), name: 'Al Noor Trading', domain: 'alnoor.example', website: 'https://alnoor.example', industry: 'Retail', size: '51-200', phone: '+966 11 000 0000', address: { city: 'Riyadh', country: 'SA' }, owner_id: uuid(2), tags: ['b2b', 'key account'], notes: 'Quarterly restock, prefers WhatsApp.', created_at: iso(90), updated_at: iso(1), contacts_count: 4, deals_count: 3 },
  { id: uuid(601), name: 'Gulf Clinics', domain: 'gulfclinics.example', website: null, industry: 'Healthcare', size: '201-500', phone: null, address: { city: 'Dubai' }, owner_id: ME, tags: [], notes: null, created_at: iso(60), updated_at: iso(3), contacts_count: 7, deals_count: 1 },
  { id: uuid(602), name: 'Atlas Logistics', domain: 'atlaslog.example', website: null, industry: 'Logistics', size: '11-50', phone: null, address: {}, owner_id: null, tags: [], notes: null, created_at: iso(20), updated_at: iso(6), contacts_count: 2, deals_count: 0 },
]
const company360 = {
  company: companies[0],
  contacts: [
    { id: uuid(100), name: 'Sara A.', phone: '966500000001', email: 'sara@alnoor.example', company_role: 'Purchasing manager', lifecycle_stage: 'vip' },
    { id: uuid(101), name: 'Omar K.', phone: '966500000002', email: 'omar@alnoor.example', company_role: 'Finance', lifecycle_stage: 'customer' },
    { id: uuid(102), name: 'Lina M.', phone: '966500000003', email: null, company_role: null, lifecycle_stage: 'qualified' },
  ],
  deals: [
    { id: uuid(700), title: 'Q1 restock', value: 18000, currency: 'SAR', status: 'open', expected_close_date: nextMonth, company_id: uuid(600), stage: { name: 'Proposal', color: '#8B5CF6' } },
    { id: uuid(701), title: 'Display units', value: 6500, currency: 'SAR', status: 'won', expected_close_date: null, company_id: uuid(600), stage: { name: 'Won', color: '#22C55E' } },
  ],
  orders: [{ id: uuid(800), kind: 'commerce', ref: '#1042', amount: 2350, currency: 'SAR', status: 'delivered', created_at: iso(12) }],
  tickets: [{ id: uuid(900), number: 311, subject: 'Damaged box on delivery', status: 'open', priority: 'normal', created_at: iso(2) }],
  records: [], suggestions: [{ id: uuid(103), name: 'Yusuf T.', phone: '966500000004', email: 'yusuf@alnoor.example' }],
  rollups: { contacts: 3, open_deals: 1, open_deals_value: 18000, won_deals: 1, won_value: 6500, orders: 1, orders_value: 2350, open_tickets: 1, tickets: 1, deal_currency: 'SAR' },
}
const objType = { id: uuid(1000), key: 'property', label: 'Property', label_plural: 'Properties', icon: 'home', description: 'Units we sell and rent.',
  fields: [{ key: 'address', label: 'Address', type: 'text', options: [], currency: null, required: true }, { key: 'kind', label: 'Kind', type: 'select', options: ['Villa', 'Flat'], currency: null, required: false },
    { key: 'price', label: 'Price', type: 'currency', options: [], currency: 'SAR', required: false }, { key: 'ready', label: 'Ready on', type: 'date', options: [], currency: null, required: false }],
  primary_field: 'address', relations: { contact: true, company: true, deal: false }, records_count: 3 }
const objTypes = { types: [objType, { ...objType, id: uuid(1001), key: 'course', label: 'Course', label_plural: 'Courses', icon: 'academic', description: null, records_count: 0 }], max: 20 }
const records = { type: objType, total: 3, records: [
  { id: uuid(1100), title: 'Olaya St 12', values: { address: 'Olaya St 12', kind: 'Villa', price: '1250000.00', ready: '2027-03-01' }, contact_id: uuid(100), company_id: null, deal_id: null, updated_at: iso(1), contact: { id: uuid(100), name: 'Sara A.', phone: '966500000001' }, company: null, deal: null },
  { id: uuid(1101), title: 'King Fahd Rd 4B', values: { address: 'King Fahd Rd 4B', kind: 'Flat', price: '640000.00' }, contact_id: null, company_id: uuid(600), deal_id: null, updated_at: iso(4), contact: null, company: { id: uuid(600), name: 'Al Noor Trading' }, deal: null },
  { id: uuid(1102), title: 'Corniche 7', values: { address: 'Corniche 7', kind: 'Villa' }, contact_id: null, company_id: null, deal_id: null, updated_at: iso(9), contact: null, company: null, deal: null },
] }
const allDay = { open: '09:00', close: '22:00' }
const branches = { scope: null, managed: null, max: 5, is_admin: true, branches: [
  { id: uuid(1200), name: 'Riyadh — Olaya', code: 'RUH-1', region: 'Central', address: { line: 'Olaya St', city: 'Riyadh', country: 'SA' }, hours: Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map(d => [d, [allDay]])), timezone: 'Asia/Riyadh', phone: '+966 11 000 0001', instance_id: uuid(1300), is_active: true, members: [{ member_id: uuid(2), role: 'manager' }, { member_id: uuid(3), role: 'member' }] },
  { id: uuid(1201), name: 'Jeddah — Corniche', code: 'JED-1', region: 'West', address: { city: 'Jeddah', country: 'SA' }, hours: { mon: [{ open: '01:00', close: '01:30' }] }, timezone: 'Asia/Riyadh', phone: null, instance_id: null, is_active: true, members: [] },
] }
const report = { days: 30, currency: 'SAR', branches: {
  [uuid(1200)]: { contacts: 412, open_deals: 9, open_value: 38500, won_value: 12400, orders: 164, revenue: 52100, upcoming: 23, no_shows: 3, past_appointments: 61 },
  [uuid(1201)]: { contacts: 188, open_deals: 4, open_value: 9100, won_value: 3100, orders: 71, revenue: 19800, upcoming: 8, no_shows: 1, past_appointments: 19 },
  none: { contacts: 95, open_deals: 2, open_value: 2400, won_value: 0, orders: 12, revenue: 3100, upcoming: 1, no_shows: 0, past_appointments: 2 },
} }

function routeFor(url, lang) {
  const u = new URL(url)
  const p = u.pathname
  if (p === '/api/auth/me') return { user: { id: ME, email: 'owner@example.test', name: 'Account owner', role: 'user', plan_id: uuid(5), trial_ends_at: null, language: lang } }
  if (p === '/api/billing/plan-features') return { features, plan: { name: 'Business' } }
  if (p === '/api/crm/people') return { people, me: ME, plan: { allow_crm_customers: true, allow_crm_dedupe: true, allow_lead_scoring: true, max_crm_custom_fields: -1, max_crm_saved_views: -1 } }
  if (p === '/api/crm/insights/overview') return overview
  if (p === '/api/crm/insights/customers') return { customers: u.searchParams.get('view') === 'at_risk' ? customers.filter(c => c.churn_level !== 'low') : customers, total: 6, page: 1, limit: 25 }
  if (p === '/api/crm/insights/photos') return photos
  if (p === '/api/crm/companies') return { companies, total: 3, page: 1, limit: 50, industries: ['Healthcare', 'Logistics', 'Retail'], max: 10000 }
  if (p === `/api/crm/companies/${uuid(600)}`) return company360
  if (p === '/api/crm/objects') return objTypes
  if (p === '/api/crm/objects/property/records') return records
  if (p === '/api/crm/branches') return branches
  if (p === '/api/crm/branches/report') return report
  if (p === '/api/whatsapp/instances') return { instances: [{ id: uuid(1300), display_name: 'Riyadh store', phone_number: '966110000001', status: 'connected' }] }
  if (p.startsWith('/api/notifications')) return { notifications: [], unread: 0 }
  if (p.startsWith('/api/inbox/inboxes')) return { inboxes: [] }
  return {}
}

const SCREENS = [
  ['insights-overview', '/dashboard/crm/insights?tab=overview'],
  ['insights-at-risk', '/dashboard/crm/insights?tab=at_risk'],
  ['insights-segments', '/dashboard/crm/insights?tab=segments'],
  ['insights-photos', '/dashboard/crm/insights?tab=photos'],
  ['insights-no-show', '/dashboard/crm/insights?tab=no_show'],
  ['companies', '/dashboard/crm/companies'],
  ['company-360', `/dashboard/crm/companies/${uuid(600)}`],
  ['objects', '/dashboard/crm/objects'],
  ['object-records', '/dashboard/crm/objects/property'],
  ['branches', '/dashboard/crm/branches'],
]
// Forms opened from a page (button name in en | ar).
const MODALS = [
  ['modal-object-schema', '/dashboard/crm/objects', /New object|كائن جديد/],
  ['modal-object-record', '/dashboard/crm/objects/property', /New Property|Property جديد/],
  ['modal-branch', '/dashboard/crm/branches', /New branch|فرع جديد/],
  ['modal-company', '/dashboard/crm/companies', /New company|شركة جديدة/],
  ['modal-insights-settings', '/dashboard/crm/insights?tab=overview', /^Settings$|^الإعدادات$/],
]
const only = process.env.ONLY ? process.env.ONLY.split(',') : null

const browser = await chromium.launch()
for (const lang of ['en', 'ar']) for (const theme of ['light', 'dark']) for (const [w, h, tag] of [[1440, 1700, 'desktop'], [390, 1600, 'mobile']]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, locale: lang === 'ar' ? 'ar' : 'en-GB', timezoneId: 'Asia/Riyadh' })
  await ctx.addCookies([{ name: 'wabek_token', value: 'test', url: BASE }, { name: 'wabek_lang', value: lang, url: BASE }])
  await ctx.addInitScript(([l, t]) => { try { localStorage.setItem('wabek_lang', l); localStorage.setItem('lang', l); localStorage.setItem('wabek_theme', t) } catch {} }, [lang, theme])
  const page = await ctx.newPage()
  await page.route('**/api/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(routeFor(r.request().url(), lang)) }))
  await page.route('https://media.test/**', r => {
    const u = r.request().url()
    r.fulfill({ status: 200, contentType: 'image/svg+xml', body: productSvg(u.includes('2') ? '#7a1f3d' : '#c0392b') })
  })
  for (const [name, path] of SCREENS) {
    if (only && !only.includes(name)) continue
    await page.goto(BASE + path, { waitUntil: 'networkidle' })
    await page.waitForSelector('main h1, h1', { timeout: 20000 }).catch(() => {})
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${OUT}/${name}-${lang}-${theme}-${tag}.png`, fullPage: true })
  }
  for (const [name, path, button] of MODALS) {
    if (only && !only.includes(name)) continue
    if (theme === 'dark' && tag === 'desktop') continue
    await page.goto(BASE + path, { waitUntil: 'networkidle' })
    await page.waitForSelector('h1', { timeout: 20000 }).catch(() => {})
    await page.getByRole('button', { name: button }).first().click().catch(() => {})
    await page.waitForTimeout(900)
    await page.screenshot({ path: `${OUT}/${name}-${lang}-${theme}-${tag}.png`, fullPage: false })
  }
  await ctx.close()
}
await browser.close()
console.log('done')
