import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addMonths, expiryFromMonths, daysBetween, isIsoDate, warrantyState, warrantyReminderDue,
  maintenanceState, maintenanceReminderDue, nextDueAfterDone, fillReminder, todayIn,
} from '@/lib/crm-support/warranty-dates'

test('month arithmetic clamps to month end', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28')
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29')
  assert.equal(addMonths('2026-11-15', 3), '2027-02-15')
  assert.equal(expiryFromMonths('2026-01-15', 12), '2027-01-14')
  assert.equal(expiryFromMonths('2026-03-01', 1), '2026-03-31')
})

test('date validation and differences', () => {
  assert.equal(isIsoDate('2026-02-30'), false)
  assert.equal(isIsoDate('2026-12-10'), true)
  assert.equal(daysBetween('2026-12-10', '2027-01-09'), 30)
  assert.equal(daysBetween('2026-12-10', '2026-12-09'), -1)
})

test('warranty states', () => {
  assert.equal(warrantyState({ expires_on: '2027-06-01' }, '2026-12-10'), 'active')
  assert.equal(warrantyState({ expires_on: '2026-12-31' }, '2026-12-10'), 'expiring')
  assert.equal(warrantyState({ expires_on: '2026-12-10' }, '2026-12-10'), 'expiring')
  assert.equal(warrantyState({ expires_on: '2026-12-09' }, '2026-12-10'), 'expired')
  assert.equal(warrantyState({ expires_on: '2027-06-01', status: 'void' }, '2026-12-10'), 'void')
})

test('warranty reminder fires once inside the window', () => {
  const w = { expires_on: '2027-01-05', remind_days_before: 30 }
  assert.equal(warrantyReminderDue(w, '2026-12-01'), false)
  assert.equal(warrantyReminderDue(w, '2026-12-10'), true)
  assert.equal(warrantyReminderDue({ ...w, reminder_sent_at: '2026-12-09T08:00:00Z' }, '2026-12-10'), false)
  assert.equal(warrantyReminderDue({ ...w, remind_days_before: 0 }, '2027-01-04'), false)
  assert.equal(warrantyReminderDue(w, '2027-01-06'), false)
})

test('maintenance states and reminders', () => {
  const p = { next_due_on: '2026-12-15', remind_days_before: 7, is_active: true }
  assert.equal(maintenanceState(p, '2026-11-01'), 'scheduled')
  assert.equal(maintenanceState(p, '2026-12-10'), 'due_soon')
  assert.equal(maintenanceState(p, '2026-12-16'), 'overdue')
  assert.equal(maintenanceState({ ...p, ends_on: '2026-12-01' }, '2026-12-10'), 'ended')
  assert.equal(maintenanceState({ ...p, is_active: false }, '2026-12-10'), 'paused')
  assert.equal(maintenanceReminderDue(p, '2026-12-10'), true)
  assert.equal(maintenanceReminderDue({ ...p, reminder_sent_for: '2026-12-15' }, '2026-12-10'), false)
  assert.equal(maintenanceReminderDue(p, '2026-12-01'), false)
  assert.equal(nextDueAfterDone('2026-12-14', 6), '2027-06-14')
})

test('reminder placeholders and today in a zone', () => {
  assert.equal(fillReminder('Hi {{name}}, your {{ product }} warranty ends {{date}}.', { name: 'Sara', product: 'AC', date: '2027-01-05' }),
    'Hi Sara, your AC warranty ends 2027-01-05.')
  assert.equal(todayIn('Asia/Riyadh', new Date('2026-12-10T22:30:00Z')), '2026-12-11')
  assert.equal(todayIn('Bad/Zone', new Date('2026-12-10T22:30:00Z')), '2026-12-10')
})
