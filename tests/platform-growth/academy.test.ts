// Run: node --experimental-strip-types --no-warnings --import ./scripts/ts-test-loader.mjs --test tests/platform-growth/academy.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  pickText, cleanLangText, parseRichText, parseInline, safeLinkHref, videoEmbedUrl, cleanImageUrls,
  gradeQuiz, courseProgressPct, makeSerial, normalizeSerial, certificationState, slugify, cleanOptions, SERIAL_ALPHABET,
} from '@/lib/platform-growth/academy/core'

test('localized text falls back to English, then any language', () => {
  assert.equal(pickText({ en: 'Hello', ar: 'مرحبا' }, 'ar'), 'مرحبا')
  assert.equal(pickText({ en: 'Hello', ar: '' }, 'ar'), 'Hello')
  assert.equal(pickText({ en: 'Hello' }, 'tr'), 'Hello')
  assert.equal(pickText({ fr: 'Bonjour' }, 'tr'), 'Bonjour')
  assert.equal(pickText(null, 'en'), '')
  assert.deepEqual(cleanLangText({ en: '  a ', de: 'x', ar: '' }, 10), { en: 'a' })
})

test('rich text: headings, lists, paragraphs, bold, links', () => {
  const b = parseRichText('## Title\n\nFirst line\nsecond **bold** [Docs](https://waabek.com/docs)\n\n- one\n- two\n\n1. a\n2. b')
  assert.equal(b[0].type, 'h2')
  assert.equal(b[1].type, 'p')
  const p = b[1] as { type: 'p'; inline: { t: string; v?: string; href?: string }[] }
  assert.deepEqual(p.inline.map(i => i.t), ['text', 'br', 'text', 'bold', 'text', 'link'])
  assert.equal(p.inline[5].href, 'https://waabek.com/docs')
  assert.equal(b[2].type, 'ul'); assert.equal((b[2] as { items: unknown[] }).items.length, 2)
  assert.equal(b[3].type, 'ol')
})

test('rich text never produces HTML or unsafe links', () => {
  const b = parseRichText('<script>alert(1)</script> [x](javascript:alert(1)) [y](http://example.com) <img src=x onerror=alert(1)>')
  const inline = (b[0] as { inline: { t: string; v: string }[] }).inline
  assert.ok(inline.every(i => i.t === 'text'), 'no links/bold created')
  assert.ok(inline.map(i => i.v).join('').includes('<script>'), 'kept as literal text for React to escape')
  assert.equal(safeLinkHref('javascript:alert(1)'), null)
  assert.equal(safeLinkHref('https://user:pw@example.com'), null)
  assert.deepEqual(parseInline('a **b** c').map(i => i.t), ['text', 'bold', 'text'])
})

test('video embeds: YouTube, Vimeo, Loom only', () => {
  assert.equal(videoEmbedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
  assert.equal(videoEmbedUrl('https://youtu.be/dQw4w9WgXcQ?t=3'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
  assert.equal(videoEmbedUrl('https://youtube.com/shorts/dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
  assert.equal(videoEmbedUrl('https://vimeo.com/76979871'), 'https://player.vimeo.com/video/76979871')
  assert.equal(videoEmbedUrl('https://vimeo.com/76979871/abcdef1234'), 'https://player.vimeo.com/video/76979871?h=abcdef1234')
  assert.equal(videoEmbedUrl('https://www.loom.com/share/0123456789abcdef0123456789abcdef'), 'https://www.loom.com/embed/0123456789abcdef0123456789abcdef')
  assert.equal(videoEmbedUrl('https://evil.example/watch?v=dQw4w9WgXcQ'), null)
  assert.equal(videoEmbedUrl('https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ'), null)
  assert.equal(videoEmbedUrl('javascript:alert(1)'), null)
  assert.equal(videoEmbedUrl('https://www.youtube.com/watch?v=bad'), null)
  assert.deepEqual(cleanImageUrls(['https://a.example/x.png', 'http://b.example/y.png', 'https://a.example/x.png', 5]), ['https://a.example/x.png'])
})

test('quiz grading: exact set match, score and pass mark', () => {
  const qs = [
    { id: 'q1', correct: ['a'], optionIds: ['a', 'b', 'c'] },
    { id: 'q2', correct: ['a', 'b'], optionIds: ['a', 'b', 'c'] },
    { id: 'q3', correct: ['c'], optionIds: ['a', 'b', 'c'] },
    { id: 'q4', correct: ['a'], optionIds: ['a', 'b'] },
  ]
  const r = gradeQuiz(qs, { q1: ['a'], q2: ['a'], q3: ['c', 'a'], q4: ['a'] }, 75)
  assert.equal(r.correctCount, 2)
  assert.equal(r.scorePct, 50)
  assert.equal(r.passed, false)
  assert.equal(r.perQuestion.q2, false, 'partial multi-select is wrong')
  assert.equal(r.perQuestion.q3, false, 'extra option is wrong')
  const ok = gradeQuiz(qs, { q1: ['a'], q2: ['b', 'a'], q3: ['c'], q4: ['z'] }, 75)
  assert.equal(ok.scorePct, 75)
  assert.equal(ok.passed, true)
  assert.equal(gradeQuiz([], {}, 50).passed, false)
  assert.equal(courseProgressPct({ lessons: 4, completed: 2, hasQuiz: true, passed: false }), 40)
  assert.equal(courseProgressPct({ lessons: 4, completed: 4, hasQuiz: true, passed: true }), 100)
  assert.equal(courseProgressPct({ lessons: 2, completed: 1, hasQuiz: false, passed: false }), 50)
})

test('certificate serials', () => {
  const s = makeSerial(n => new Uint8Array(n).map((_, i) => i * 37))
  assert.match(s, /^WBK-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  for (const ch of s.replace(/WBK|-/g, '')) assert.ok(SERIAL_ALPHABET.includes(ch))
  assert.equal(normalizeSerial(' wbk-abcd-ef23 '), 'WBK-ABCD-EF23')
  assert.equal(normalizeSerial('WBK-ABCD-EF20'), null, 'ambiguous 0 is not in the alphabet')
  assert.equal(normalizeSerial('../etc'), null)
})

test('certification eligibility', () => {
  assert.equal(certificationState({ isApprovedReseller: true, certificationCourseIds: [], passedCourseIds: [] }).eligible, false, 'needs at least one course')
  assert.equal(certificationState({ isApprovedReseller: false, certificationCourseIds: ['a'], passedCourseIds: ['a'] }).eligible, false)
  const s = certificationState({ isApprovedReseller: true, certificationCourseIds: ['a', 'b'], passedCourseIds: ['a', 'x'] })
  assert.equal(s.eligible, false); assert.deepEqual(s.passed, ['a'])
  assert.equal(certificationState({ isApprovedReseller: true, certificationCourseIds: ['a', 'b'], passedCourseIds: ['b', 'a'] }).eligible, true)
})

test('slugs and options', () => {
  assert.equal(slugify('  Getting Started — WABEK! '), 'getting-started-wabek')
  const o = cleanOptions([{ id: 'a', text: { en: 'A' } }, { id: 'a', text: { en: 'dup' } }, { id: 'b<', text: { en: 'bad' } }, { id: 'c', text: {} }, { id: 'd', text: { ar: 'د' } }])
  assert.deepEqual(o.map(x => x.id), ['a', 'd'])
})
