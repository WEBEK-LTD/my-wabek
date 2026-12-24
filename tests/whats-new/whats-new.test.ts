// "What's new": who sees the notice, and the email that carries the same news.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { RELEASE, shouldAnnounce } from '@/lib/whats-new/release'
import { releaseDraft } from '@/lib/whats-new/draft'
import { contentFromStored, contentToStored, parseContent, renderEmail } from '@/lib/email-broadcasts'
import { resolveEmailBrand } from '@/lib/email'
import messages from '@/locales/dashboard/whats-new'

test('shown once, and only to people who used WABEK before the release', () => {
  assert.equal(shouldAnnounce({ created_at: '2026-01-01T00:00:00Z', whats_new_seen: null }), true)
  assert.equal(shouldAnnounce({ created_at: '2026-01-01T00:00:00Z', whats_new_seen: 'older' }), true)
  assert.equal(shouldAnnounce({ created_at: '2026-01-01T00:00:00Z', whats_new_seen: RELEASE.id }), false)
  assert.equal(shouldAnnounce({ created_at: '2030-01-01T00:00:00Z', whats_new_seen: null }), false)
  assert.equal(shouldAnnounce(null), false)
})

test('every item has its texts in four languages and its picture', () => {
  for (const it of RELEASE.items) {
    assert.ok(fs.existsSync(`public/brand/whats-new/${it.key}.png`), it.key)
    for (const l of ['en', 'ar', 'fr', 'tr'] as const) for (const s of ['t', 'd'] as const) assert.ok(messages[l]?.[`${it.key}_${s}`], `${l} ${it.key}_${s}`)
  }
})

const draft = releaseDraft('WABEK', 'https://waabek.com/')
const input = { subject: draft.subject, body: draft.body, button: { url: draft.buttonUrl, label: draft.buttonLabel }, release: draft.release }
const mail = resolveEmailBrand(null)

test('the email keeps its design from the composer to the sender', () => {
  const p = parseContent(input)
  assert.ok('content' in p)
  const stored = contentToStored(p.content)
  const back = contentFromStored(stored.subject, stored.body)
  assert.equal(back.release, RELEASE.id)
  for (const l of ['en', 'ar', 'fr', 'tr'] as const) {
    const r = renderEmail(back, l, { name: '<b>Mona</b>', email: 'm@example.com', plan: 'Pro' }, { name: 'WABEK', color: '#12B5BE', mail }, 'https://waabek.com/stop?u=1&s=2')
    for (const it of RELEASE.items) { assert.ok(r.html.includes(`/brand/whats-new/${it.key}.png`)); assert.ok(r.text.includes(messages[l]![`${it.key}_t`]!)) }
    assert.ok(r.html.includes('href="https://waabek.com/stop?u=1&amp;s=2"') && r.text.includes('https://waabek.com/stop?u=1&s=2'), 'a way to stop')
    assert.ok(r.html.includes('href="https://waabek.com/dashboard"'))
    assert.ok(!r.html.includes('<b>Mona'), 'names are escaped')
    assert.ok(!/\{(brand|name)\}/.test(r.html + r.text + r.subject), 'no variable left')
    assert.equal(/<html[^>]*dir="rtl"/.test(r.html), l === 'ar')
  }
})

test('an ordinary broadcast stays as it was; an unknown release is ignored', () => {
  const p = parseContent({ ...input, release: '1999-01' })
  assert.ok('content' in p && !p.content.release)
  const r = renderEmail(p.content, 'en', { name: 'A', email: 'a@b.co', plan: 'Free' }, { name: 'WABEK', color: '#12B5BE', mail }, null)
  assert.ok(!r.html.includes('whats-new'))
})
