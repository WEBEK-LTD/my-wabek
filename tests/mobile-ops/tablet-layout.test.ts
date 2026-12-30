import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { paneFor, railFor, widths } from '../../mobile/src/lib/panes'

describe('tablet layout', () => {
  it('tells a tablet by its short side', () => {
    assert.deepEqual(widths(390, 844), { tablet: false, rail: false, split: false })
    assert.deepEqual(widths(932, 430), { tablet: false, rail: false, split: false }, 'a phone in landscape is a phone')
    assert.deepEqual(widths(834, 1194), { tablet: true, rail: true, split: false })
    assert.deepEqual(widths(1194, 834), { tablet: true, rail: true, split: true })
    assert.deepEqual(widths(1024, 768), { tablet: true, rail: true, split: true }, 'the smallest iPad')
    assert.deepEqual(widths(600, 960), { tablet: true, rail: false, split: false })
  })
  it('keeps the list a chat or a customer was opened from', () => {
    assert.equal(paneFor('/chat/1', null), 'inbox')
    assert.equal(paneFor('/chat/1', 'contacts'), 'contacts')
    assert.equal(paneFor('/contact/9', 'tickets'), 'tickets')
    assert.equal(paneFor('/contact/9', null), null, 'opened from a screen without a list')
    assert.equal(paneFor('/tickets/5', 'inbox'), 'tickets')
    assert.equal(paneFor('/home', 'inbox'), null)
    assert.equal(paneFor('/orders', null), 'orders')
    assert.equal(paneFor('/support-desk/csat', null), null, 'a longer name is another screen')
  })
  it('marks the place in the rail', () => {
    assert.equal(railFor('/chat/1', 'inbox'), 'inbox')
    assert.equal(railFor('/chat/1', 'contacts'), 'contacts')
    assert.equal(railFor('/tickets/1', 'tickets'), 'crm')
    assert.equal(railFor('/deals', null), 'crm')
    assert.equal(railFor('/settings/profile', null), 'account')
    assert.equal(railFor('/support', 'support'), 'account')
  })
})
