import test from 'node:test'
import assert from 'node:assert/strict'
import { customerLang, customerText } from '@/lib/crm-support/customer-text'
import { publicTicket } from '@/lib/crm-support/ticket-api'

test('customer texts fill placeholders and honour overrides', () => {
  assert.equal(customerLang('ar'), 'ar')
  assert.equal(customerLang('es'), 'en')
  assert.match(customerText('ar', 'status_resolved', { number: 12, subject: 'X' }), /#12/)
  assert.equal(customerText('en', 'status_open', { number: 7, subject: 'Late order' }, 'Ticket {{number}}: {{subject}}'), 'Ticket 7: Late order')
  assert.equal(customerText('fr', 'survey_thanks', {}, '   '), 'Merci pour votre avis ! 🙏')
})

test('public ticket shape hides internal columns', () => {
  const t = publicTicket({ id: 'a', number: 3, subject: 's', status: 'open', priority: 'high', user_id: 'secret', created_by: 'x', sla_breached: true, escalation_level: 1, created_at: 'c', updated_at: 'u' })
  assert.equal('user_id' in t, false)
  assert.equal('created_by' in t, false)
  assert.equal(t.sla.breached, true)
})
