import test from 'node:test'
import assert from 'node:assert/strict'
import { rankArticles } from '@/lib/crm-support/kb-search'
import { directAnswerText, strongHit, termCoverage } from '@/lib/crm-support/kb-answer'
import { renderKbMarkdown } from '@/lib/crm-support/kb-markdown'

const docs = [
  { id: '1', title: 'Shipping times', body: 'Orders ship within 2 business days. Delivery takes 3-5 days.', tags: ['delivery'] },
  { id: '2', title: 'Refund policy', body: 'You can request a refund within 14 days of delivery.', tags: ['returns'] },
  { id: '3', title: 'سياسة الاسترجاع', body: 'يمكنك طلب استرجاع المبلغ خلال ١٤ يومًا من الاستلام.', tags: ['استرجاع'] },
  { id: '4', title: 'Payment methods', body: 'We accept cards and bank transfers.', tags: [] },
]
const strong = (q: string) => strongHit(q, rankArticles(docs, q, { limit: 3 }))?.doc.id ?? null

test('coverage counts the question terms an article contains', () => {
  assert.equal(termCoverage('refund delivery', docs[1]), 1)
  assert.equal(termCoverage('refund pizza', docs[1]), 0.5)
})

test('clear questions get a direct answer', () => {
  assert.equal(strong('how long does delivery take?'), '1')
  assert.equal(strong('do you accept cards'), '4')
  assert.equal(strong('كيف أطلب الاسترجاع؟'), '3')
})

test('vague or unrelated messages never get a direct answer', () => {
  assert.equal(strong('what time do you open'), null)
  assert.equal(strong('my order is broken and I am angry'), null)
  assert.equal(strong('hello'), null)
})

test('direct answer text: bold title, clipped body, link', () => {
  const hit = rankArticles(docs, 'refund', { limit: 1 })[0]
  assert.equal(directAnswerText(hit, 'https://x/help/a/refund'), '*Refund policy*\n\nYou can request a refund within 14 days of delivery.\n\n📄 https://x/help/a/refund')
  const long = { doc: { id: 'x', title: 'T', body: 'word '.repeat(400) }, score: 2, snippet: '' }
  assert.ok(directAnswerText(long, null, 50).endsWith(' …'))
})

test('markdown is rendered and sanitised', () => {
  const html = renderKbMarkdown('## Hi\n\n**bold** [ok](https://a.b) [bad](javascript:alert(1))\n\n<script>alert(1)</script><img src=x onerror=alert(1)>')
  assert.match(html, /<h2>Hi<\/h2>/)
  assert.match(html, /<strong>bold<\/strong>/)
  assert.match(html, /href="https:\/\/a.b"/)
  assert.doesNotMatch(html, /javascript:/)
  assert.doesNotMatch(html, /<script|onerror/)
})
