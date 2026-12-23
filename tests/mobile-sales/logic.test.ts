import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { journeySteps, isOpenNow, localDayTime, toRecordValues, toForm, displayValue, squeeze, maxOf, pctOf, paceTone } from '../../mobile/src/lib/sales/logic'

test('journey graph → ordered steps with branch labels', () => {
  const nodes = [
    { id: 'w', type: 'wait.duration', config: { amount: 2, unit: 'days' } },
    { id: 't', type: 'trigger.tag_added', config: { tag: 'vip' } },
    { id: 'c', type: 'cond.reply' },
    { id: 'm', type: 'act.wa_text', config: { text: 'Hi' } },
    { id: 'g', type: 'goal' },
    { id: 'orphan', type: 'exit' },
  ]
  const edges = [
    { source: 't', target: 'w', sourceHandle: 'next' },
    { source: 'w', target: 'c', sourceHandle: 'next' },
    { source: 'c', target: 'g', sourceHandle: 'yes' },
    { source: 'c', target: 'm', sourceHandle: 'no' },
    { source: 'm', target: 'c' }, // loop back: visited once only
    { source: 'x', target: 'm' }, // dangling: ignored
  ]
  const s = journeySteps(nodes, edges)
  assert.deepEqual(s.map(x => x.id), ['t', 'w', 'c', 'g', 'm', 'orphan'])
  assert.equal(s[0].branch, null)
  assert.equal(s[1].branch, null)
  assert.equal(s.find(x => x.id === 'g')!.branch, 'yes')
  assert.equal(s.find(x => x.id === 'm')!.branch, 'no')
  assert.deepEqual(journeySteps([], []), [])
})

test('open now from weekly hours in the branch time zone', () => {
  // 2026-12-14 is a Monday. 07:30 UTC = 10:30 in Riyadh (UTC+3).
  const at = new Date('2026-12-14T07:30:00Z')
  assert.deepEqual(localDayTime(at, 'Asia/Riyadh'), { day: 'mon', hm: '10:30' })
  assert.equal(isOpenNow({ mon: [{ open: '09:00', close: '13:00' }] }, 'Asia/Riyadh', at), true)
  assert.equal(isOpenNow({ mon: [{ open: '11:00', close: '13:00' }] }, 'Asia/Riyadh', at), false)
  assert.equal(isOpenNow({ tue: [{ open: '00:00', close: '23:59' }] }, 'Asia/Riyadh', at), false)
  assert.equal(isOpenNow({}, 'UTC', at), null)
  assert.equal(isOpenNow(null, 'UTC', at), null)
  // close time is exclusive
  assert.equal(isOpenNow({ mon: [{ open: '09:00', close: '10:30' }] }, 'Asia/Riyadh', at), false)
})

test('custom object form ⇄ values', () => {
  const fields = [
    { key: 'plate', label: 'Plate', type: 'text', required: true },
    { key: 'km', label: 'Km', type: 'number' },
    { key: 'due', label: 'Due', type: 'date' },
    { key: 'kind', label: 'Kind', type: 'select', options: ['car', 'van'] },
    { key: 'doc', label: 'Doc', type: 'file' },
    { key: 'price', label: 'Price', type: 'currency', currency: 'SAR' },
  ]
  const ok = toRecordValues(fields, { plate: ' ABC 123 ', km: '12,500', due: '2026-12-01', kind: 'van', doc: 'https://x.test/a.pdf', price: '99.5' })
  assert.deepEqual(ok.invalid, [])
  assert.deepEqual(ok.values, { plate: 'ABC 123', km: '12500', due: '2026-12-01', kind: 'van', doc: 'https://x.test/a.pdf', price: '99.5' })
  const arabic = toRecordValues(fields, { plate: 'أ ١٢', km: '١٢٬٥٠٠', due: '٢٠٢٦-١٢-٠١', kind: 'van', price: '٩٩٫٥' }) as { values: Record<string, unknown> }
  assert.deepEqual([arabic.values.plate, arabic.values.km, arabic.values.due, arabic.values.price], ['أ ١٢', '12500', '2026-12-01', '99.5'])
  const bad = toRecordValues(fields, { plate: '', km: 'many', due: '01/12/2026', kind: 'bus', doc: 'http://x', price: '' })
  assert.deepEqual(bad.invalid.sort(), ['doc', 'due', 'kind', 'km', 'plate'])
  assert.equal(bad.values.price, null)
  assert.deepEqual(toForm(fields, { plate: 'A', km: 3 }), { plate: 'A', km: '3', due: '', kind: '', doc: '', price: '' })
  assert.equal(displayValue(fields[5], '10'), '10 SAR')
  assert.equal(displayValue(fields[0], null), '')
})

test('chart helpers', () => {
  assert.equal(maxOf([]), 1)
  assert.equal(maxOf([3, NaN, 7]), 7)
  assert.equal(pctOf(5, 10), 50)
  assert.equal(pctOf(20, 10), 100)
  assert.equal(pctOf(5, 0), 0)
  const pts = Array.from({ length: 30 }, (_, i) => ({ bucket: `d${i}`, value: 1 }))
  const sq = squeeze(pts, 12)
  assert.ok(sq.length <= 12)
  assert.equal(sq.reduce((s, p) => s + p.value, 0), 30)
  assert.equal(sq[0].bucket, 'd0')
  assert.equal(squeeze(pts.slice(0, 5)).length, 5)
  assert.equal(paceTone('ahead'), 'success')
  assert.equal(paceTone('behind'), 'warning')
  assert.equal(paceTone('missed'), 'danger')
})

test('every hub card has a plan feature; all but the personal brief have a team permission', () => {
  // Read as text: the hub file imports the app's '@/' modules, which only resolve inside mobile/.
  const hub = fs.readFileSync(path.join(process.cwd(), 'mobile/src/lib/areas/sales.ts'), 'utf8')
  const cards = hub.split(/\n\s*(?=\{ key: 's_|\{\n\s*key: 's_)/).filter(c => /key: 's_/.test(c))
  assert.ok(cards.length >= 10)
  const en = fs.readFileSync(path.join(process.cwd(), 'mobile/src/i18n/en.ts'), 'utf8')
  for (const c of cards) {
    const key = /key: '(s_\w+)'/.exec(c)![1]
    assert.match(c, /feature: /, `${key} has no feature`)
    if (key !== 's_brief') assert.match(c, /perm: '/, `${key} has no perm`)
    for (const m of c.matchAll(/(?:title|subtitle|label): '(\w+)'/g)) assert.match(en, new RegExp(`^  ${m[1]}:`, 'm'), `${m[1]} missing in en.ts`)
  }
})

test('track dictionary: same keys in English and Arabic, no Arabic in English', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'mobile/src/i18n/sales.ts'), 'utf8')
  const [enPart, arPart] = src.split('const ar:')
  const keys = (s: string) => [...s.matchAll(/^ {2}([a-z0-9_]+): '/gm)].map(m => m[1])
  const enKeys = keys(enPart), arKeys = keys(arPart.split('export type')[0])
  assert.ok(enKeys.length > 400)
  assert.deepEqual([...arKeys].sort(), [...enKeys].sort())
  assert.doesNotMatch(enPart, /[؀-ۿ]/)
  // every Arabic line keeps the placeholders of its English line
  const enMap = new Map([...enPart.matchAll(/^ {2}([a-z0-9_]+): '(.*)',$/gm)].map(m => [m[1], m[2]]))
  for (const m of arPart.matchAll(/^ {2}([a-z0-9_]+): '(.*)',$/gm)) {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(x => x[1]).sort().join(',')
    assert.equal(ph(m[2]), ph(enMap.get(m[1]) || ''), `placeholders differ for ${m[1]}`)
  }
})
