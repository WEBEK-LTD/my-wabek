import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  accessCount, audienceOf, byDay, campaignActions, campaignBody, campaignFigures, campaignState, campaignTrouble, carriesText, daysAgo, filled, inFilter, isActive, missing,
  noticeTarget, openBlanks, postponed, presetFor, splitTags, startResult, startValues, withLevel, withPreset, type Campaign, type CampaignTemplate, type Catalog, type Draft,
} from '../../mobile/src/lib/work/core'
import { teamCatalog } from '../../lib/team-catalog'
import { freeTextParams, openPlaceholders } from '../../lib/campaign-text'
import fs from 'node:fs'
import path from 'node:path'

const ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const NOW = Date.parse('2026-12-30T12:00:00Z')
const c = (v: Partial<Campaign>): Campaign => ({ id: ID, name: 'x', message: 'm', status: 'draft', instance_id: 'i', created_at: '2026-12-30T10:00:00Z', ...v })

describe('where a notification leads', () => {
  const to = (link: string | null, code?: string) => noticeTarget({ link, code })
  it('opens the screen that shows the same thing', () => {
    assert.deepEqual(to(`/dashboard/chat?conversation=${ID}`), { screen: `/chat/${ID}` })
    assert.deepEqual(to(`/dashboard/chat?contact=${ID}`), { screen: `/chat/latest?contact=${ID}` })
    assert.deepEqual(to('/dashboard/chat'), { screen: '/inbox' })
    assert.deepEqual(to(`/dashboard/campaigns/${ID}`), { screen: `/campaigns/${ID}` })
    assert.deepEqual(to(`/dashboard/crm/deals?deal=${ID}`), { screen: `/deals/${ID}` })
    assert.deepEqual(to(`/dashboard/crm/tasks?task=${ID}`), { screen: '/tasks' })
    assert.deepEqual(to(`/dashboard/instances?reconnect=${ID}`), { screen: '/numbers' })
    assert.deepEqual(to('/dashboard/ai-agent?tab=review'), { screen: '/ai-review' })
    assert.deepEqual(to(`/dashboard/delivery?job=${ID}`, 'delivery_assigned'), { screen: `/courier/${ID}` })
    assert.deepEqual(to('/dashboard/security', 'login_verified'), { screen: '/security/sessions' })
  })
  it('leaves the rest to the web, and never follows a strange link', () => {
    assert.deepEqual(to('/dashboard/ai-agent'), { web: '/dashboard/ai-agent' })
    assert.deepEqual(to('/dashboard/reseller?tab=payouts'), { web: '/dashboard/reseller?tab=payouts' })
    assert.deepEqual(to('/dashboard/crm/contacts/import'), { web: '/dashboard/crm/contacts/import' })
    assert.deepEqual(to(`/dashboard/delivery?job=${ID}`), { web: `/dashboard/delivery?job=${ID}` })
    for (const bad of [null, '', 'javascript:alert(1)', '//evil.example', 'http://x.example']) assert.equal(to(bad), null)
  })
  it('every screen it names exists', () => {
    const app = path.resolve(process.cwd(), 'mobile/src/app')
    const src = fs.readFileSync(path.resolve(process.cwd(), 'mobile/src/lib/work/core.ts'), 'utf8')
    const pages = src.slice(src.indexOf('const PAGES'), src.indexOf('/** Where a notification leads'))
    const routes = [...pages.matchAll(/'(\/[a-z/{}-]+)'/g)].map(m => m[1])
    assert.ok(routes.length > 25)
    for (const r of routes) {
      const file = r.replace('{id}', '[id]').slice(1)
      assert.ok([`${file}.tsx`, `${file}/index.tsx`].some(f => fs.existsSync(path.join(app, f))), r)
    }
  })
  it('groups by day', () => {
    const rows = [{ created_at: '2026-12-30T10:00:00' }, { created_at: '2026-12-30T09:00:00' }, { created_at: '2026-12-29T23:00:00' }]
    assert.deepEqual(byDay(rows).map(x => ('day' in x ? 'd' : 'r')).join(''), 'drrdr')
    assert.equal(daysAgo('2026-12-29T23:59:00', new Date('2026-12-30T00:01:00')), 1)
  })
})

describe('team access', () => {
  const cat = teamCatalog('en') as unknown as Catalog
  it('a role fills in the sections; changing one makes it custom', () => {
    const support = withPreset('support', { preset: 'custom', areas: {} }, cat)
    assert.equal(presetFor(support.areas, cat), 'support')
    const key = cat.groups[0].key
    const other = support.areas[key] === 'edit' ? 'none' : 'edit'
    const changed = withLevel(key, other, support, cat)
    assert.notEqual(changed.preset, 'support')
    assert.equal(withLevel(key, support.areas[key], changed, cat).preset, 'support', 'and back')
    const n = accessCount(support.areas, cat)
    assert.ok(n.edit + n.view > 0 && n.edit + n.view <= cat.groups.length)
  })
  it('the server sends every role and section with a name in both languages', () => {
    for (const lang of ['en', 'ar'] as const) {
      const k = teamCatalog(lang)
      for (const p of k.presets) assert.ok(p.label && p.desc, p.key)
      for (const g of k.groups) assert.ok(g.label && g.label !== g.key, g.key)
    }
  })
})

describe('campaign status', () => {
  it('uses the words of the web', () => {
    assert.equal(campaignState(c({ status: 'failed', meta: { cancelled: true } })), 'cancelled')
    assert.equal(campaignState(c({ status: 'scheduled', meta: { queued_reason: 'busy' } })), 'queued')
    assert.ok(isActive(c({ status: 'scheduled', scheduled_at: '2026-12-30T11:00:00Z' }), NOW))
    assert.ok(!isActive(c({ status: 'scheduled', scheduled_at: '2026-12-30T13:00:00Z' }), NOW))
    assert.ok(inFilter(c({ status: 'paused' }), 'active', NOW))
  })
  it('says why it waits', () => {
    assert.equal(campaignTrouble(c({ status: 'paused', meta: { paused_reason: 'plan_limit' } })), 'hold_plan_limit')
    assert.equal(campaignTrouble(c({ status: 'paused', meta: { paused_reason: 'budget_cap' } })), 'hold_budget_cap')
    assert.equal(postponed(c({ status: 'scheduled', scheduled_at: '2026-12-31T07:00:00Z', meta: { paused_reason: 'warmup_cap' } })), 'warmup_cap')
    assert.equal(campaignTrouble(c({ status: 'running', meta: { down_since: 'x', down_reason: 'disconnected' } })), 'wait_number')
    assert.equal(campaignTrouble(c({ status: 'draft', instance_id: null })), 'number_removed')
    assert.equal(campaignTrouble(c({ status: 'completed', instance_id: null })), null)
  })
  it('counts a read message as delivered', () => {
    const f = campaignFigures(c({ total_contacts: 10, sent_count: 8, failed_count: 1, delivered_count: 2, read_count: 4 }))
    assert.deepEqual([f.delivered, f.progress, f.deliveredPct, f.readPct], [4, 90, 50, 50])
  })
  it('offers only what the server accepts', () => {
    assert.deepEqual(campaignActions(c({ status: 'running' })), { start: false, pause: true, stop: true, remove: false })
    assert.deepEqual(campaignActions(c({ status: 'draft' })), { start: true, pause: false, stop: false, remove: true })
    assert.equal(campaignActions(c({ status: 'draft', instance_id: null })).start, false)
  })
  it('reads the answer of a start', () => {
    assert.equal(startResult({ code: 'plan_limit', offset: 3, total: 9 }).ok, false)
    assert.equal(startResult({ done: true, sent: 5, failed: 1 }).key, 'done_failed')
    assert.equal(startResult({}).key, 'started')
  })
})

describe('a new campaign', () => {
  const tpl: CampaignTemplate = { name: 'offer', language: 'ar', status: 'APPROVED', body: 'Hi {{customer}}, {{offer}}', parameterFormat: 'NAMED', paramNames: ['customer', 'offer'], variableCount: 2, headerFormat: 'IMAGE', urlButtons: [{ index: 1, text: 'Open', url: 'https://x.example/{{1}}' }] }
  const d = (v: Partial<Draft>): Draft => ({ name: 'Sale', instanceId: 'i', audience: 'tags', segmentId: '', tags: 'vip، new, vip', mode: 'template', template: null, values: [], headerValue: '', buttons: [], media: '', text: '', when: 'now', date: '', time: '', delay: '3', ...v })
  it('never goes to everybody unless that was chosen', () => {
    assert.equal(audienceOf({ audience: 'tags', segmentId: '', tags: ' , ' }), null)
    assert.equal(audienceOf({ audience: 'segment', segmentId: '', tags: 'x' }), null)
    assert.deepEqual(audienceOf({ audience: 'all', segmentId: '', tags: '' }), { all: true })
    assert.deepEqual(splitTags('vip، new, vip'), ['vip', 'new'])
  })
  it('asks for what is missing', () => {
    assert.equal(missing(1, d({ name: '' }), false, null), 'name')
    assert.equal(missing(1, d({ tags: '' }), false, null), 'tags')
    assert.equal(missing(2, d({}), false, null), 'template')
    assert.equal(missing(2, d(startValues(tpl)), false, null), 'values')
    assert.equal(missing(2, d({ template: tpl, values: ['{name}', 'x'], buttons: ['a'] }), false, null), 'file')
    assert.equal(missing(2, d({ text: 'hi' }), true, null), null)
    assert.equal(missing(3, d({ delay: '0' }), false, null), 'delay')
    assert.equal(missing(3, d({ delay: '٥' }), false, null), null)
    assert.equal(missing(3, d({ when: 'later' }), false, null), 'time')
  })
  it('sends a template with its values, or a plain text', () => {
    const b = campaignBody(d({ template: tpl, values: ['{name}', '20%'], buttons: ['sale'], media: 'https://f.example/a.png' }), false, null)
    assert.equal(b.message, 'Hi {name}, 20%')
    assert.deepEqual(b.template_param_names, ['customer', 'offer'])
    assert.deepEqual(b.template_button_params, [{ index: 1, text: 'sale' }])
    assert.equal(b.template_header_format, 'IMAGE')
    assert.equal(b.media_url, 'https://f.example/a.png')
    const q = campaignBody(d({ template: tpl, text: ' hello ', when: 'later' }), true, '2027-01-01T10:00:00.000Z')
    assert.equal(q.message, 'hello')
    assert.ok(!('template_name' in q))
    assert.equal(q.scheduled_at, '2027-01-01T10:00:00.000Z')
  })
  it('has the rules of the server for blanks', () => {
    const texts = ['Hi {{name}} {{City}} {{offer}}']
    assert.deepEqual(openBlanks(texts, ['city']), openPlaceholders(texts, ['city']))
    assert.equal(filled(tpl, ['', '20%']), 'Hi {{customer}}, 20%')
    for (const b of ['{{offer_details}}', '{{customer_name}} {{offer_details}}', '{{offer_details}} {{x}}', 'none']) assert.equal(carriesText(b), !!freeTextParams(b), b)
  })
})
