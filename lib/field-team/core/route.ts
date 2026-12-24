// Visit route planning (roadmap #120) — pure, runs in the browser and in tests.
// Nearest-neighbour start, improved with 2-opt. Distances are great-circle
// (haversine) kilometres: good enough to order a day of visits in a city.

export interface Point { id: string; lat: number; lng: number }

const R_KM = 6371.0088
const rad = (d: number) => (d * Math.PI) / 180

/** Great-circle distance in kilometres. */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

export const isValidPoint = (p: { lat?: unknown; lng?: unknown } | null | undefined): p is { lat: number; lng: number } =>
  !!p && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng)
  && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0)

/** A coordinate as typed or sent: a number, or text with a decimal point or comma (also Arabic digits). */
function coordinate(v: unknown): number {
  if (typeof v === 'number') return v
  if (typeof v !== 'string') return NaN
  const s = v.replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15)).replace(/[\s\u200e\u200f]/g, '').replace(/[,٫]/, '.')
  return /^[+-]?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN
}

/** The point given by two typed or sent coordinates, or null when it is not one. */
export function readPoint(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const p = { lat: coordinate(lat), lng: coordinate(lng) }
  return isValidPoint(p) ? p : null
}

/** Length of an open path start → points[order[0]] → … (km). */
export function pathKm(start: { lat: number; lng: number } | null, pts: Point[], order: number[]): number {
  let total = 0
  let prev: { lat: number; lng: number } | null = start
  for (const i of order) {
    if (prev) total += haversineKm(prev, pts[i])
    prev = pts[i]
  }
  return total
}

/** Greedy order: always go to the closest unvisited stop. */
export function nearestNeighbour(start: { lat: number; lng: number } | null, pts: Point[]): number[] {
  const left = new Set(pts.map((_, i) => i))
  const order: number[] = []
  let cur: { lat: number; lng: number } | null = start
  if (!cur && pts.length) { order.push(0); left.delete(0); cur = pts[0] }
  while (left.size) {
    let best = -1
    let bestD = Infinity
    for (const i of left) {
      const d = haversineKm(cur!, pts[i])
      if (d < bestD - 1e-12 || (Math.abs(d - bestD) <= 1e-12 && i < best)) { bestD = d; best = i }
    }
    order.push(best)
    left.delete(best)
    cur = pts[best]
  }
  return order
}

/**
 * 2-opt on an open path with a fixed start (the rep's position or the first
 * stop when there is none): reverse any segment that makes the path shorter,
 * until nothing improves (or the pass limit is hit).
 */
export function twoOpt(start: { lat: number; lng: number } | null, pts: Point[], order: number[], maxPasses = 50): number[] {
  const route = order.slice()
  const n = route.length
  if (n < 3) return route
  const at = (k: number): { lat: number; lng: number } | null => (k < 0 ? start : pts[route[k]])
  const d = (a: { lat: number; lng: number } | null, b: { lat: number; lng: number } | null) => (a && b ? haversineKm(a, b) : 0)
  const fixedFirst = start ? 0 : 1 // without a start the first stop stays first
  for (let pass = 0; pass < maxPasses; pass++) {
    let improved = false
    for (let i = fixedFirst; i < n - 1; i++) {
      for (let k = i + 1; k < n; k++) {
        const a = at(i - 1), b = at(i), c = at(k), e = k + 1 < n ? at(k + 1) : null
        // Edges (a→b) and (c→e) become (a→c) and (b→e); an open end costs nothing.
        const before = d(a, b) + (e ? d(c, e) : 0)
        const after = d(a, c) + (e ? d(b, e) : 0)
        if (after < before - 1e-9) {
          route.splice(i, k - i + 1, ...route.slice(i, k + 1).reverse())
          improved = true
        }
      }
    }
    if (!improved) break
  }
  return route
}

export interface PlannedRoute { order: string[]; km: number; legs: number[] }

/** Ordered stops (ids) and distances for a day of visits. */
export function planRoute(start: { lat: number; lng: number } | null, stops: Point[]): PlannedRoute {
  const pts = stops.filter(isValidPoint)
  const s = isValidPoint(start) ? start : null
  const order = twoOpt(s, pts, nearestNeighbour(s, pts))
  const legs: number[] = []
  let prev: { lat: number; lng: number } | null = s
  for (const i of order) { legs.push(prev ? Math.round(haversineKm(prev, pts[i]) * 100) / 100 : 0); prev = pts[i] }
  return { order: order.map(i => pts[i].id), km: Math.round(pathKm(s, pts, order) * 100) / 100, legs }
}

/**
 * Google Maps directions link for the ordered stops (opens the native app on
 * phones). Google accepts at most 9 waypoints between origin and destination;
 * longer routes are split by the caller (chunkRoute).
 */
export function mapsDirectionsUrl(start: { lat: number; lng: number } | null, stops: { lat: number; lng: number }[]): string {
  const f = (p: { lat: number; lng: number }) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`
  const u = new URL('https://www.google.com/maps/dir/')
  u.searchParams.set('api', '1')
  if (start) u.searchParams.set('origin', f(start))
  if (stops.length) u.searchParams.set('destination', f(stops[stops.length - 1]))
  const mid = stops.slice(0, -1)
  if (mid.length) u.searchParams.set('waypoints', mid.map(f).join('|'))
  u.searchParams.set('travelmode', 'driving')
  return u.toString()
}

/** Split ordered stops into legs Google Maps can open (≤ 9 waypoints each). */
export function chunkRoute<T>(stops: T[], size = 10): T[][] {
  const out: T[][] = []
  for (let i = 0; i < stops.length; i += size - 1) {
    out.push(stops.slice(i, i + size))
    if (i + size >= stops.length) break
  }
  return out
}
