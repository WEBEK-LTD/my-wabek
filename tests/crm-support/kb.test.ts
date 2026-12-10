import test from 'node:test'
import assert from 'node:assert/strict'
import { citedArticles, kbPromptContext, normalizeText, rankArticles, renderCitations, slugify, tokenize } from '@/lib/crm-support/kb-search'

const docs = [
  { id: '1', title: 'Shipping times', body: 'Orders ship within 2 business days. Delivery takes 3-5 days.', tags: ['delivery'], language: 'en' },
  { id: '2', title: 'Refund policy', body: 'You can request a refund within 14 days of delivery.', tags: ['returns'], language: 'en' },
  { id: '3', title: 'سياسة الاسترجاع', body: 'يمكنك طلب استرجاع المبلغ خلال ١٤ يومًا من الاستلام.', tags: ['استرجاع'], language: 'ar' },
  { id: '4', title: 'Payment methods', body: 'We accept cards and bank transfers.', tags: [], language: 'en' },
]

test('normalisation unifies Arabic variants and strips accents', () => {
  assert.equal(normalizeText('إسترجاع'), 'استرجاع')
  assert.equal(normalizeText('Café'), 'cafe')
  assert.deepEqual(tokenize('How do I get the refund?'), ['get', 'refund'])
  assert.deepEqual(tokenize('الاسترجاع'), ['استرجاع'])
})

test('ranking finds the right article in English and Arabic', () => {
  assert.equal(rankArticles(docs, 'how long does delivery take?')[0].doc.id, '1')
  assert.equal(rankArticles(docs, 'I want a refund')[0].doc.id, '2')
  assert.equal(rankArticles(docs, 'كيف أطلب الاسترجاع؟')[0].doc.id, '3')
  assert.equal(rankArticles(docs, 'refunds')[0].doc.id, '2') // prefix match
  assert.deepEqual(rankArticles(docs, 'hello'), [])
})

test('minScore drops weak matches', () => {
  assert.equal(rankArticles(docs, 'bank', { minScore: 100 }).length, 0)
})

test('prompt context numbers articles; citations are resolved', () => {
  const hits = rankArticles(docs, 'refund policy', { limit: 2 })
  const ctx = kbPromptContext(hits)
  assert.match(ctx, /\[KB1\] Refund policy/)
  const answer = 'You have 14 days to ask for a refund [KB1].'
  assert.deepEqual(citedArticles(answer, hits).map(d => d.id), ['2'])
  const out = renderCitations(answer, hits, d => `https://x/help/a/${d.id}`)
  assert.equal(out, 'You have 14 days to ask for a refund.\n\n📄 Refund policy\nhttps://x/help/a/2')
})

test('slugify keeps Arabic and falls back', () => {
  assert.equal(slugify('Refund Policy 2026!'), 'refund-policy-2026')
  assert.equal(slugify('سياسة الاسترجاع'), 'سياسه-الاسترجاع')
  assert.equal(slugify('!!!', 'x1'), 'x1')
})
