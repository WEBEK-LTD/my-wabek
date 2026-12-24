// Rules of the report pages that need no database: empty commission values, the currency a
// goal is measured in, who may do what with a dashboard, and what a summary's log says.
import '../governance/next-stub.mjs'
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeRules } from '../../lib/reports/core/commission'
import { failureText } from '../../lib/reports/core/failures'
import { MAX_WIDGETS } from '../../lib/reports/core/widgets'

process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://127.0.0.1:9'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'service-role-test'
process.env.JWT_SECRET ||= 'reports-test-secret-0123456789abcdef'

let goals: typeof import('../../lib/reports/goals-server')
let boards: typeof import('../../lib/reports/dashboards')
before(async () => {
  goals = await import('../../lib/reports/goals-server')
  boards = await import('../../lib/reports/dashboards')
})

test('an empty commission value is refused, a typed 0 is not', () => {
  for (const rate of [null, '', '  ', undefined, false, []]) assert.equal(sanitizeRules('percent', { rate }).ok, false, JSON.stringify(rate))
  assert.equal(sanitizeRules('percent', { rate: 0 }).ok, true)
  assert.equal(sanitizeRules('percent', { rate: '7.5' }).ok, true)
  assert.equal(sanitizeRules('tiered', { tiers: [{ from: 0, rate: null }] }).ok, false)
  assert.equal(sanitizeRules('tiered', { tiers: [{ from: null, rate: 3 }] }).ok, false)
  assert.equal(sanitizeRules('product', { rate: 5, products: [] }).ok, false, 'a product plan names a product')
})

test('a revenue goal keeps its currency and is compared in the report currency', () => {
  const rate: Record<string, number> = { USD: 1, EGP: 50 }
  const to = (c: string) => (v: number, from?: string | null) => { const f = from || 'USD'; return f === c ? v : rate[f] && rate[c] ? (v / rate[f]) * rate[c] : null }
  const money = { currency: 'EGP', conv: to('EGP'), to }
  const g = (metric: string, target: number, currency: string | null) => goals.goalMoney({ metric, target, currency } as never, money as never)
  const usd = g('revenue', 100, 'USD')
  assert.deepEqual([usd.target, usd.currency, usd.no_rate], [5000, 'EGP', false])
  assert.equal(usd.conv(1, 'USD'), 50)
  assert.deepEqual([g('revenue', 100, 'EGP').target, g('revenue', 100, null).target, g('deals_won', 7, 'USD').target], [100, 100, 7])
  const gbp = g('revenue', 100, 'GBP') // no rate: its own currency, only deals in it
  assert.deepEqual([gbp.target, gbp.currency, gbp.no_rate, gbp.conv(20, 'GBP'), gbp.conv(20, 'EGP')], [100, 'GBP', true, 20, null])
})

const who = (personId: string, role: string, advanced = true) => ({ personId, role, access: { advanced } }) as never
const board = (o: object = {}) => ({ id: 'd', created_by: 'sara', visibility: 'private', default_roles: [], widgets: [], ...o }) as never

test('private dashboards of others: a manager may delete them, nothing else', () => {
  assert.equal(boards.canOnlyDelete(who('boss', 'owner'), board()), true)
  assert.equal(boards.canOnlyDelete(who('omar', 'agent'), board()), false)
  assert.equal(boards.canSee(who('boss', 'owner'), board()), false)
  assert.equal(boards.canEdit(who('boss', 'owner'), board()), false)
  assert.equal(boards.canOnlyDelete(who('boss', 'owner'), board({ visibility: 'team' })), false)
})

test('only its creator makes a shared dashboard private again', () => {
  const shared = board({ visibility: 'team' })
  assert.equal(boards.patchFrom(who('boss', 'owner'), { visibility: 'private' }, shared).error, 'not_creator')
  assert.equal(boards.patchFrom(who('sara', 'agent'), { visibility: 'private' }, shared).error, undefined)
  assert.equal(boards.patchFrom(who('boss', 'owner'), { visibility: 'team' }, shared).error, undefined)
})

test('saved widgets above the plan stay; new ones and more than the maximum are refused', async () => {
  const { METRIC_KEYS, allowedWidgets, sanitizeWidgets } = await import('../../lib/reports/core/widgets')
  const all = METRIC_KEYS.map((metric, i) => ({ id: `w${i}`, metric }))
  const adv = sanitizeWidgets(all).filter(w => !allowedWidgets([w], false).length)
  assert.ok(adv.length >= 2, 'there are advanced widgets')
  const [kept, fresh] = adv
  const cur = board({ widgets: [kept] })
  const save = (widgets: unknown[]) => boards.patchFrom(who('sara', 'agent', false), { widgets }, cur)
  assert.deepEqual((save([kept, fresh]).patch.widgets as { id: string }[]).map(w => w.id), [kept.id])
  assert.deepEqual(save([{ ...fresh, id: kept.id }]).patch.widgets, [], 'the id alone does not carry another metric')
  assert.equal(save(Array.from({ length: MAX_WIDGETS + 1 }, (_, i) => ({ ...kept, id: `n${i}` }))).error, 'too_many_widgets')
})

test('the log names each channel that did not get the summary, without a provider\'s words', () => {
  assert.equal(failureText({ in_app: { status: 'sent' }, push: { status: 'skipped', error: 'no_device' }, whatsapp: { status: 'failed', error: 'Error 131047: re-engagement' } }), 'push:no_device,whatsapp:failed')
  assert.equal(failureText({ in_app: { status: 'sent' } }), null)
})
