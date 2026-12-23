// What people read from a knowledge-base article: markup goes, content stays.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rankArticles, readableText } from '../../lib/crm-support/kb-search'

test('hours, phone numbers, addresses and lists stay as written', () => {
  assert.equal(readableText('Open 9:00-17:00, call 050-123-4567, me_us@a-b.com, https://my-shop.com/a_b'), 'Open 9:00-17:00, call 050-123-4567, me_us@a-b.com, https://my-shop.com/a_b')
  assert.equal(readableText('## Hours\r\n\r\n> **Sun–Thu**: _9-5_\n\n- 1 * 2 * 3 `code`\n- [Shop](https://a-b.com/x_y "t")\n* [help](#top)\n\n---\n\n\n[me@a.com](mailto:me@a.com)'),
    'Hours\n\nSun–Thu: 9-5\n\n• 1 * 2 * 3 code\n• Shop (https://a-b.com/x_y)\n• help\n\nme@a.com')
  assert.equal(readableText('| Size | Price |\n|---|---:|\n| M | 100 |'), 'Size | Price\nM | 100')
  assert.equal(readableText('<p>Price &lt; 100 &amp; <b>free</b></p>under 5 < 6 > 4\n1. one\n2. two'), 'Price < 100 & free\nunder 5 < 6 > 4\n1. one\n2. two')
  assert.equal(readableText('**خصم 10%** على _كل_ الطلبات'), 'خصم 10% على كل الطلبات')
})

test('search still finds words inside links and dashes', () => {
  assert.equal(rankArticles([{ id: '1', title: 'x', body: 'See [warranty](https://a.b) and same-day delivery' }], 'warranty delivery')[0]?.doc.id, '1')
})
