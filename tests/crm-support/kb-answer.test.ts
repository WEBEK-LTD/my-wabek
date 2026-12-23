import test from 'node:test'
import assert from 'node:assert/strict'
import { kbPromptContext, rankArticles, relevantPart } from '@/lib/crm-support/kb-search'
import { contextHits, directAnswerText, strongHit, termCoverage } from '@/lib/crm-support/kb-answer'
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

// The size of the knowledge base must not decide whether a clear question is answered.
const delivery = { id: 'd', title: 'Delivery times', body: 'We deliver in 2 to 4 days inside Cairo and in 5 days elsewhere.', tags: [] }
const توصيل = { id: 'ar', title: 'مواعيد التوصيل', body: 'يستغرق التوصيل من يومين إلى أربعة أيام داخل القاهرة.', tags: [] }
const filler = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `f${i}`, title: `Topic ${i}`, body: `Notes about subject number ${i} and its settings.`, tags: [] }))
for (const n of [0, 2, 99]) {
  test(`a clear question is answered with ${n + 1} article(s)`, () => {
    const all = [delivery, ...filler(n)], ar = [توصيل, ...filler(n)]
    assert.equal(strongHit('What are your delivery times?', rankArticles(all, 'What are your delivery times?', { limit: 3 }))?.doc.id, 'd')
    assert.equal(strongHit('ما هي مواعيد التوصيل؟', rankArticles(ar, 'ما هي مواعيد التوصيل؟', { limit: 3 }))?.doc.id, 'ar')
    assert.deepEqual(contextHits(all, 'How long does delivery take?').map(h => h.doc.id), ['d'])
    assert.equal(strongHit('my order is broken', rankArticles(all, 'my order is broken', { limit: 3 })), null)
    assert.equal(contextHits(all, 'good morning').length, 0)
  })
}

test('of a long article the AI gets the part that answers', () => {
  const cities = ['Cairo', 'Giza', 'Alexandria', 'Tanta', 'Luxor', 'Aswan'].map(c => `### ${c}\n\nThe price to ${c} is ${c.length * 10} EGP and the parcel is there after ${c.length} days.`)
  const body = `# Our policy\n\n${'We pack every order with care and hand it to the courier in the morning. '.repeat(60)}\n\n${cities.join('\n\n')}\n\n${'Returned parcels go back to the shop. '.repeat(40)}`
  const part = relevantPart(body, 'What is the price to Aswan?')
  assert.match(part, /The price to Aswan is 50 EGP/)
  assert.ok(part.length <= 1520, String(part.length))
  assert.ok(part.startsWith('… ') && part.endsWith(' …'))
  assert.equal(relevantPart('Short text.', 'anything'), 'Short text.')
  assert.match(relevantPart(body, 'zebra'), /^Our policy\n\nWe pack/) // nothing matches: the beginning
  const hit = { doc: { id: 'x', title: 'Delivery', body }, score: 2, snippet: '' }
  assert.ok(kbPromptContext([hit], { query: 'price Aswan' }).includes('Aswan is 50 EGP'))
})
