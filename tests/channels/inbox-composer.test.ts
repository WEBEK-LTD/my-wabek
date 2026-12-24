// What an agent is writing in the web inbox, and the number it goes out from:
//   node scripts/run-ts-tests.mjs tests/channels/inbox-composer.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { convKey, createDrafts, EMPTY_DRAFT, type DraftStore } from '../../components/inbox/drafts'
import { pickInbox, replySender, type InboxNumber } from '../../components/inbox/senders'

/** A browser tab: `load()` opens the page, again after a reload. */
function browserTab() {
  const saved = new Map<string, string>()
  const store: DraftStore = { read: k => saved.get(k) ?? null, write: (k, v) => { if (v === null) saved.delete(k); else saved.set(k, v) } }
  return { saved, load: () => createDrafts(() => {}, store) }
}

test('an internal note stays in its conversation; the next one opens empty, as a reply', () => {
  const tab = browserTab()
  for (const page of ['typed', 'reloaded']) {
    const drafts = tab.load()
    if (page === 'typed') drafts.patch('A', { mode: 'note', text: 'Asked for a discount twice' })
    assert.deepEqual([drafts.get('B').text, drafts.get('B').mode], ['', 'reply'], page)
    assert.deepEqual([drafts.get('A').text, drafts.get('A').mode], ['Asked for a discount twice', 'note'], page)
  }
  tab.load().patch('A', { text: '' })
  assert.equal(tab.saved.size, 0)
})

test('what finishes late changes only the conversation it was started in', () => {
  const drafts = browserTab().load()
  const file = {} as File
  drafts.patch('A', { attachment: { file, previewUrl: null, type: 'image', caption: '' }, uploading: file })
  drafts.patch('B', { text: 'Hello' })
  drafts.patch('A', { attachment: null, uploading: null, suggestion: 'We open at 9.' })
  assert.deepEqual(drafts.get('B'), { ...EMPTY_DRAFT, text: 'Hello' })
})

test('the first message starts the conversation: the draft and a send still running go on there', () => {
  const drafts = browserTab().load()
  const key = convKey({ id: null, contact_id: 'c1' })
  drafts.patch(key, { sending: true, text: 'One more thing' })
  drafts.move(key, 'conv1')
  assert.equal(drafts.same(key, 'conv1'), true)
  drafts.patch(key, { sending: false })
  assert.deepEqual(drafts.get('conv1'), { ...EMPTY_DRAFT, text: 'One more thing' })
  assert.equal(drafts.same(key, convKey({ id: null, contact_id: 'c2' })), false)
})

const sales: InboxNumber = { id: 'n1', name: 'Sales' }, support: InboxNumber = { id: 'n2', name: 'Support' }

test('a reply goes out from the number of the conversation, or from one the agent picked', () => {
  const from = (instance_id: string | null, numbers: InboxNumber[] | null, picked: string | null = null) => {
    const { id, state } = replySender({ instance_id }, numbers, picked)
    return [id, state]
  }
  assert.deepEqual(from('n1', [sales, support]), ['n1', 'own'])
  assert.deepEqual(from('n1', [support]), [null, 'offline'])
  assert.deepEqual(from(null, [sales, support]), [null, 'removed'])
  assert.deepEqual(from('n1', [support], 'n2'), ['n2', 'picked'])
  assert.deepEqual(from('n1', [sales, support], 'n2'), ['n1', 'own']) // connected again
  assert.deepEqual(from('n1', [], 'n2'), [null, 'offline']) // the picked one is gone too
  assert.deepEqual(from('n1', null), ['n1', 'own']) // list not loaded: the server decides
})

test('the list is only filtered by a number while the numbers to choose from are shown', () => {
  assert.equal(pickInbox([sales, support], true, 'n2'), 'n2')
  assert.equal(pickInbox([sales, support], true, null), null)
  assert.equal(pickInbox([support], true, 'n2'), null)
  assert.equal(pickInbox([sales, support], true, 'gone'), null)
  assert.equal(pickInbox([sales, support], false, 'gone'), 'n1') // members limited to some numbers have no "All"
  assert.equal(pickInbox([], false, 'n1'), null)
})
