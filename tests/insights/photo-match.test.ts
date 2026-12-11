import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchProducts, normalizeText, parsePhotoJson, tokens, type PhotoAttributes } from '../../lib/insights/photo-match'

const attrs = (o: Partial<PhotoAttributes>): PhotoAttributes => ({
  is_product: true, description: '', category: null, colors: [], material: null, brand: null, text_seen: [], keywords: [], ...o,
})

const catalog = [
  { id: 'p1', name: 'Red leather handbag', category: 'Bags', description: 'Genuine leather shoulder bag', in_stock: true },
  { id: 'p2', name: 'Blue running shoes', category: 'Shoes', description: 'Lightweight sneakers', attributes: { color: 'blue', size: [40, 41] } },
  { id: 'p3', name: 'حقيبة يد جلد بنية', category: 'حقائب', description: 'حقيبة نسائية' },
  { id: 'p4', name: 'Red leather wallet', category: 'Accessories', is_active: false },
  { id: 'p5', name: 'Nike Air Zoom', sku: 'NZ-270', category: 'Shoes', in_stock: false },
]

test('normalizes Arabic and Latin text', () => {
  assert.equal(normalizeText('حَقِيبَةٌ'), 'حقيبه')
  assert.equal(normalizeText('أحمر  إبريق'), 'احمر ابريق')
  assert.deepEqual(tokens('The RED-Leather bag!'), ['red', 'leather', 'bag'])
  assert.deepEqual(tokens('الحقيبة'), ['حقيبه'])
})

test('ranks by weighted overlap and explains matches', () => {
  const m = matchProducts(attrs({ category: 'bag', colors: ['red'], material: 'leather', keywords: ['handbag', 'shoulder'] }), catalog)
  assert.equal(m[0].product_id, 'p1')
  assert.ok(m[0].reasons.includes('color'))
  assert.ok(m[0].reasons.includes('material'))
  assert.ok(!m.some(x => x.product_id === 'p4'), 'inactive products are skipped')
})

test('Arabic query matches Arabic catalog', () => {
  const m = matchProducts(attrs({ category: 'حقيبة', keywords: ['جلد', 'حقيبة يد'] }), catalog)
  assert.equal(m[0].product_id, 'p3')
})

test('printed text / sku is a strong signal; out of stock loses 20%', () => {
  const m = matchProducts(attrs({ text_seen: ['NZ-270'], category: 'shoes' }), catalog)
  assert.equal(m[0].product_id, 'p5')
  const inStock = matchProducts(attrs({ text_seen: ['NZ-270'], category: 'shoes' }), catalog.map(p => ({ ...p, in_stock: true })))
  assert.ok(inStock[0].score > m[0].score)
})

test('no terms → no matches; limit and min score', () => {
  assert.deepEqual(matchProducts(attrs({}), catalog), [])
  assert.equal(matchProducts(attrs({ keywords: ['shoes', 'bag', 'leather'] }), catalog, { limit: 1 }).length, 1)
  assert.equal(matchProducts(attrs({ keywords: ['zzz'] }), catalog, { minScore: 50 }).length, 0)
})

test('parses the vision JSON', () => {
  const p = parsePhotoJson('```json\n{"is_product": true, "description": "A red bag", "category": "bag", "colors": ["red", 5], "keywords": ["bag"]}\n```')
  assert.ok(p)
  assert.equal(p!.category, 'bag')
  assert.deepEqual(p!.colors, ['red'])
  assert.equal(parsePhotoJson('no json'), null)
  assert.equal(parsePhotoJson('{"is_product": false}')!.is_product, false)
})
