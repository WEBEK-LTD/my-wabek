import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSurveyReplyId, parseSurveyText, readSurveyText, surveyComment, surveyReplyId, surveyStats, npsBucket } from '@/lib/crm-support/survey'

test('reply ids round-trip', () => {
  const id = '0b7c2a8e-9f1d-4c3e-8a6b-123456789abc'
  assert.deepEqual(parseSurveyReplyId(surveyReplyId(id, 4)), { surveyId: id, score: 4 })
  assert.equal(parseSurveyReplyId('other:button'), null)
})

test('numbered replies: digits, Arabic-Indic digits, stars, x/10', () => {
  assert.equal(parseSurveyText('5', 'csat'), 5)
  assert.equal(parseSurveyText(' ٤ ', 'csat'), 4)
  assert.equal(parseSurveyText('⭐⭐⭐', 'csat'), 3)
  assert.equal(parseSurveyText('9/10 great service', 'nps'), 9)
  assert.equal(parseSurveyText('10', 'nps'), 10)
  assert.equal(parseSurveyText('0', 'nps'), 0)
})

test('non-answers and out-of-range values are ignored', () => {
  assert.equal(parseSurveyText('6', 'csat'), null)
  assert.equal(parseSurveyText('0', 'csat'), null)
  assert.equal(parseSurveyText('I ordered 3 items yesterday', 'csat'), null)
  assert.equal(parseSurveyText('11', 'nps'), null)
  assert.equal(parseSurveyText('2026 order', 'nps'), null)
  assert.equal(parseSurveyText('', 'csat'), null)
})

test('a message that only starts with a number is no answer', () => {
  for (const s of ['2 large pizzas please', '1.5 kg of rice', '2-3 days?', '3:30 works for me', '4 people', '٢ بيتزا كبيرة', '4/10 stars', '1st floor']) assert.equal(parseSurveyText(s, 'csat'), null, s)
  assert.equal(parseSurveyText('5 stars', 'csat'), 5)
  assert.equal(parseSurveyText('٤ نجوم', 'csat'), 4)
  assert.equal(parseSurveyText('⭐️⭐️⭐️⭐️', 'csat'), 4) // as phones write them
  assert.equal(parseSurveyText('5️⃣', 'csat'), 5)
  assert.equal(parseSurveyText('3، الخدمة بطيئة', 'csat'), 3)
  assert.equal(parseSurveyText('5 👍', 'csat'), 5)
  assert.deepEqual(readSurveyText('4', 'csat'), { score: 4, bare: true })
  assert.deepEqual(readSurveyText('4.', 'csat'), { score: 4, bare: true })
  assert.deepEqual(readSurveyText('4/5', 'csat'), { score: 4, bare: false })
  assert.deepEqual(readSurveyText('4 - good', 'csat'), { score: 4, bare: false })
})

test('comment after the score', () => {
  assert.equal(surveyComment('4 - quick and helpful'), 'quick and helpful')
  assert.equal(surveyComment('5'), null)
})

test('stats: CSAT % and NPS', () => {
  const s = surveyStats([
    { kind: 'csat', score: 5 }, { kind: 'csat', score: 4 }, { kind: 'csat', score: 2 }, { kind: 'csat', score: null }, { kind: 'nps', score: 10 },
  ], 'csat')
  assert.equal(s.responses, 3)
  assert.equal(s.csat, 66.7)
  assert.equal(s.average, 3.67) // the 0–10 answer is not in it
  const n = surveyStats([{ kind: 'nps', score: 10 }, { kind: 'nps', score: 9 }, { kind: 'nps', score: 7 }, { kind: 'nps', score: 3 }, { kind: 'csat', score: 1 }], 'nps')
  assert.equal(n.nps, 25)
  assert.equal(npsBucket(8), 'passive')
})
