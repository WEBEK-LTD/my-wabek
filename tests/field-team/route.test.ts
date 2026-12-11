import test from 'node:test'
import assert from 'node:assert/strict'
import { chunkRoute, haversineKm, isValidPoint, mapsDirectionsUrl, nearestNeighbour, pathKm, planRoute, twoOpt, type Point } from '@/lib/field-team/core/route'

test('haversine: Riyadh → Jeddah ≈ 845 km', () => {
  const d = haversineKm({ lat: 24.7136, lng: 46.6753 }, { lat: 21.4858, lng: 39.1925 })
  assert.ok(d > 840 && d < 852, String(d))
  assert.equal(haversineKm({ lat: 1, lng: 1 }, { lat: 1, lng: 1 }), 0)
})

test('invalid points are rejected (null island, out of range)', () => {
  assert.equal(isValidPoint({ lat: 0, lng: 0 }), false)
  assert.equal(isValidPoint({ lat: 91, lng: 0 }), false)
  assert.equal(isValidPoint({ lat: '1' as unknown as number, lng: 2 }), false)
  assert.equal(isValidPoint({ lat: 25.2, lng: 55.3 }), true)
})

// Points on a line (lng 0.01 .. 0.05) given in a scrambled order.
const line: Point[] = [
  { id: 'c', lat: 10, lng: 10.03 }, { id: 'a', lat: 10, lng: 10.01 }, { id: 'e', lat: 10, lng: 10.05 },
  { id: 'b', lat: 10, lng: 10.02 }, { id: 'd', lat: 10, lng: 10.04 },
]

test('nearest neighbour walks a line from the start', () => {
  const order = nearestNeighbour({ lat: 10, lng: 10 }, line)
  assert.deepEqual(order.map(i => line[i].id), ['a', 'b', 'c', 'd', 'e'])
})

test('2-opt removes a crossing and never makes the path longer', () => {
  const pts: Point[] = [
    { id: '1', lat: 0.001, lng: 1 }, { id: '2', lat: 1, lng: 1 }, { id: '3', lat: 1, lng: 2 }, { id: '4', lat: 0.001, lng: 2 },
  ]
  const crossing = [0, 2, 1, 3] // 1 → 3 → 2 → 4 crosses itself
  const start = { lat: 0.001, lng: 0.5 }
  const before = pathKm(start, pts, crossing)
  const after = twoOpt(start, pts, crossing)
  assert.ok(pathKm(start, pts, after) < before)
  assert.deepEqual(after.map(i => pts[i].id), ['1', '2', '3', '4'])
})

test('2-opt keeps the first stop when there is no start point', () => {
  const order = twoOpt(null, line, [2, 0, 1, 3, 4])
  assert.equal(order[0], 2)
})

test('planRoute returns ids, total and legs; drops invalid points', () => {
  const r = planRoute({ lat: 10, lng: 10 }, [...line, { id: 'bad', lat: 0, lng: 0 }])
  assert.deepEqual(r.order, ['a', 'b', 'c', 'd', 'e'])
  assert.equal(r.legs.length, 5)
  assert.ok(Math.abs(r.km - r.legs.reduce((s, x) => s + x, 0)) < 0.05)
  assert.deepEqual(planRoute(null, []).order, [])
})

test('random cloud: NN + 2-opt is never worse than NN alone', () => {
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  for (let k = 0; k < 20; k++) {
    const pts: Point[] = Array.from({ length: 25 }, (_, i) => ({ id: String(i), lat: 24 + rnd() * 0.3, lng: 46 + rnd() * 0.3 }))
    const nn = nearestNeighbour(pts[0], pts)
    const opt = twoOpt(pts[0], pts, nn)
    assert.ok(pathKm(pts[0], pts, opt) <= pathKm(pts[0], pts, nn) + 1e-9)
    assert.equal(new Set(opt).size, pts.length)
  }
})

test('maps link carries origin, destination and waypoints; long routes are chunked', () => {
  const u = new URL(mapsDirectionsUrl({ lat: 1, lng: 2 }, [{ lat: 3, lng: 4 }, { lat: 5, lng: 6 }]))
  assert.equal(u.searchParams.get('origin'), '1.000000,2.000000')
  assert.equal(u.searchParams.get('destination'), '5.000000,6.000000')
  assert.equal(u.searchParams.get('waypoints'), '3.000000,4.000000')
  const chunks = chunkRoute(Array.from({ length: 23 }, (_, i) => i))
  assert.equal(chunks[0].length, 10)
  assert.equal(chunks[1][0], 9) // next leg starts at the previous destination
  assert.equal(chunks[chunks.length - 1].at(-1), 22)
})
