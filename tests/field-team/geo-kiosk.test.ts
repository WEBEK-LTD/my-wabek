import test from 'node:test'
import assert from 'node:assert/strict'
import { addressFromFields, normalizeAddress, orderAddress, parseResponse, queryKey, requestUrl, sharedLocation } from '@/lib/field-team/core/geocode'
import { readPoint } from '@/lib/field-team/core/route'
import { isExitPin, isPairCode, kioskPhone, kioskSettingsProblem, pairCode, pruneQueue, retryDelay, sanitizeKioskSettings, sanitizeModes } from '@/lib/field-team/core/kiosk'

test('addresses are normalised and junk rejected', () => {
  assert.equal(normalizeAddress('  12  King Fahd Rd,\n Riyadh '), '12 King Fahd Rd, Riyadh')
  assert.equal(normalizeAddress('1234'), null)
  assert.equal(normalizeAddress('ab'), null)
  assert.equal(queryKey('King Fahd Rd, RIYADH', 'SA'), queryKey('king fahd rd riyadh', 'sa'))
})

test('provider URLs', () => {
  const n = new URL(requestUrl('nominatim', 'Riyadh', { country: 'SA', lang: 'ar' }))
  assert.equal(n.hostname, 'nominatim.openstreetmap.org')
  assert.equal(n.searchParams.get('countrycodes'), 'sa')
  assert.equal(n.searchParams.get('format'), 'json')
  const l = new URL(requestUrl('locationiq', 'Riyadh', { key: 'k1' }))
  assert.equal(l.searchParams.get('key'), 'k1')
  const o = new URL(requestUrl('opencage', 'Riyadh', { key: 'k2', country: 'AE' }))
  assert.equal(o.searchParams.get('countrycode'), 'ae')
})

test('provider responses', () => {
  assert.deepEqual(parseResponse('nominatim', [{ lat: '24.7', lon: '46.6', display_name: 'Riyadh' }]), { lat: 24.7, lng: 46.6, label: 'Riyadh' })
  assert.equal(parseResponse('nominatim', []), null)
  assert.equal(parseResponse('locationiq', { error: 'Unable to geocode' }), null)
  assert.deepEqual(parseResponse('opencage', { results: [{ geometry: { lat: 25.2, lng: 55.3 }, formatted: 'Dubai' }] }), { lat: 25.2, lng: 55.3, label: 'Dubai' })
  assert.equal(parseResponse('opencage', { results: [{ geometry: { lat: 'x' } }] }), null)
})

test('shared WhatsApp locations, order addresses and address fields', () => {
  assert.deepEqual(sharedLocation({ latitude: 24.71, longitude: 46.67, name: 'Shop', address: 'Olaya St' }), { lat: 24.71, lng: 46.67, address: 'Shop, Olaya St' })
  assert.equal(sharedLocation({ latitude: 0, longitude: 0 }), null)
  assert.deepEqual(orderAddress({ text: 'Villa 3, Street 5', city: 'Jeddah' }), { lat: null, lng: null, address: 'Villa 3, Street 5, Jeddah' })
  assert.deepEqual(orderAddress({ lat: 21.5, lng: 39.2 }), { lat: 21.5, lng: 39.2, address: null })
  assert.equal(orderAddress({ text: '12' }), null)
  assert.equal(addressFromFields({ address: 'Olaya Street, Riyadh' }, null), 'Olaya Street, Riyadh')
  assert.equal(addressFromFields({ addr: { street: 'Olaya Street', city: 'Riyadh' } }, 'addr'), 'Olaya Street, Riyadh')
  assert.equal(addressFromFields({ other: 'x' }, null), null)
})

test('kiosk settings and modes are sanitised', () => {
  const s = sanitizeKioskSettings({ brand_color: 'red', idle_seconds: 5, consent_text: ' ok ', logo_url: 'http://x.com/a.png', language: 'ar', junk: 1 })
  assert.equal(s.brand_color, '#12B5BE')
  assert.equal(s.idle_seconds, 15)
  assert.equal(s.consent_text, 'ok')
  assert.equal(s.logo_url, null)
  assert.equal(s.language, 'ar')
  assert.deepEqual(sanitizeModes(['catalog', 'x', 'checkin']), ['checkin', 'catalog'])
})

test('pair codes, PINs and phones', () => {
  const c = pairCode(() => 0)
  assert.equal(c, '100000')
  assert.ok(isPairCode('123 456'))
  assert.ok(!isPairCode('012345'))
  assert.ok(isExitPin('1234'))
  assert.ok(!isExitPin('12a4'))
  assert.equal(kioskPhone('+966 50 123 4567'), '966501234567')
  assert.equal(kioskPhone('0501234567', '966'), '966501234567')
  assert.equal(kioskPhone('٠٥٠١٢٣٤٥٦٧', '966'), '966501234567')
  assert.equal(kioskPhone('0501234567'), null)
  assert.equal(kioskPhone('123'), null)
  // A local number without its 0; a full number without "+"; another country.
  assert.equal(kioskPhone('501234567', '966'), '966501234567')
  assert.equal(kioskPhone('1001234567', '20'), '201001234567')
  assert.equal(kioskPhone('966501234567', '966'), '966501234567')
  assert.equal(kioskPhone('201001234567', '966'), '201001234567')
  assert.equal(kioskPhone('+971501234567', '966'), '971501234567')
  assert.equal(kioskPhone('11987654321', '55'), '5511987654321')
  assert.equal(kioskPhone('501234567'), '501234567')
})

test('offline queue pruning and back-off', () => {
  const now = Date.parse('2026-12-11T12:00:00Z')
  const q = pruneQueue([
    { client_id: 'aaaaaaaa1', mode: 'loyalty', created_at: '2026-12-11T11:00:00Z', payload: { phone: '1' }, tries: 1 },
    { client_id: 'aaaaaaaa1', mode: 'loyalty', created_at: '2026-12-11T11:00:00Z', payload: {}, tries: 0 },
    { client_id: 'bbbbbbbb2', mode: 'feedback', created_at: '2026-11-01T11:00:00Z', payload: {} },
    { client_id: 'short', mode: 'feedback', created_at: '2026-12-11T11:00:00Z' },
    { client_id: 'cccccccc3', mode: 'nope', created_at: '2026-12-11T11:00:00Z' },
    { client_id: 'dddddddd4', mode: 'catalog', created_at: '2026-12-11T11:30:00Z' },
  ], now)
  assert.deepEqual(q.map(x => x.client_id), ['aaaaaaaa1', 'dddddddd4'])
  assert.deepEqual(q[1].payload, {})
  assert.equal(retryDelay(0), 5000)
  assert.equal(retryDelay(3), 40000)
  assert.equal(retryDelay(50), 300000)
})

test('typed coordinates: decimal comma and Arabic digits are read, half a point is refused', () => {
  assert.deepEqual(readPoint('24,7136', ' 46.67 '), { lat: 24.7136, lng: 46.67 })
  assert.deepEqual(readPoint('٢٤٫٧', '٤٦٫٦'), { lat: 24.7, lng: 46.6 })
  for (const [a, b] of [['24.7', ''], [null, null], ['200', '10'], ['24.7136, 46.6', '1'], [undefined, 5], [0, 0]]) assert.equal(readPoint(a, b), null)
})

test('tablet settings that cannot be used are named', () => {
  assert.equal(kioskSettingsProblem({ brand_color: '#12B5BE', logo_url: '', idle_seconds: '60', country_code: '+966', signup_points: 0 }), null)
  assert.deepEqual(kioskSettingsProblem({ logo_url: 'http://x.com/a.png' }), { field: 'logo_url', code: 'invalid_logo' })
  assert.equal(kioskSettingsProblem({ brand_color: '#12B' })?.field, 'brand_color')
  assert.equal(kioskSettingsProblem({ idle_seconds: 5 })?.code, 'invalid_idle')
})
