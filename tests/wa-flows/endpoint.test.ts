import { test } from 'node:test'
import assert from 'node:assert/strict'
import { endpointReply, dateFromPicker, type EndpointDeps } from '../../lib/wa-flows/endpoint'
import { parseSlotId } from '../../lib/wa-flows/mapping'
import { FLOW_TEXTS } from '../../lib/wa-flows/texts'

const deps = (slots: { start: string; staff_id: string; label: string }[]): EndpointDeps => ({
  lang: 'en',
  initialData: async () => ({ services: [{ id: 'svc-1', title: 'Haircut', description: '45 min' }], min_date: '2026-12-11', max_date: '2026-12-31', unavailable_dates: ['2026-12-13'] }),
  slots: async () => slots,
  summary: async () => 'Haircut · Tue 15 Dec',
})

test('ping, INIT and error notifications', async () => {
  assert.deepEqual(await endpointReply({ action: 'ping', version: '3.0' }, deps([])), { data: { status: 'active' } })
  const init = await endpointReply({ action: 'INIT', flow_token: 't' }, deps([]))
  assert.equal(init.screen, 'SERVICE')
  assert.equal((init.data.services as unknown[]).length, 1)
  assert.deepEqual(await endpointReply({ action: 'data_exchange', data: { error: 'INVALID_SCREEN', error_message: 'x' } }, deps([])), { data: { acknowledged: true } })
})

test('data_exchange → TIME screen with live slots', async () => {
  const r = await endpointReply({ action: 'data_exchange', screen: 'SERVICE', data: { service: 'svc-1', date: '2026-12-15' } },
    deps([{ start: '2026-12-15T09:00:00.000Z', staff_id: '0f0e0d0c-0b0a-4909-8807-060504030201', label: '09:00' }]))
  assert.equal(r.screen, 'TIME')
  assert.equal(r.data.service_id, 'svc-1')
  assert.equal(r.data.summary, 'Haircut · Tue 15 Dec')
  const slots = r.data.slots as { id: string; title: string }[]
  assert.equal(slots[0].title, '09:00')
  assert.equal(parseSlotId(slots[0].id)?.startsAt, '2026-12-15T09:00:00.000Z')
})

test('no slots / bad input → same screen with error_message', async () => {
  const none = await endpointReply({ action: 'data_exchange', data: { service: 'svc-1', date: '2026-12-15' } }, deps([]))
  assert.equal(none.screen, 'SERVICE')
  assert.equal(none.data.error_message, FLOW_TEXTS.en.b_no_slots)
  const bad = await endpointReply({ action: 'data_exchange', data: { service: 'other', date: '2026-12-15' } }, deps([]))
  assert.equal(bad.data.error_message, FLOW_TEXTS.en.b_bad_request)
  const past = await endpointReply({ action: 'data_exchange', data: { service: 'svc-1', date: '2026-12-01' } }, deps([]))
  assert.equal(past.data.error_message, FLOW_TEXTS.en.b_bad_request)
})

test('date picker values', () => {
  assert.equal(dateFromPicker('2026-12-15', 'UTC'), '2026-12-15')
  assert.equal(dateFromPicker(String(Date.UTC(2026, 11, 15, 22, 0)), 'Asia/Riyadh'), '2026-12-16')
  assert.equal(dateFromPicker('tomorrow', 'UTC'), null)
})
