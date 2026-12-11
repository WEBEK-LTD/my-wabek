import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { getState, loadFromDisk, snapshotVersion, subscribe, sync } from './store'

/** The offline store, re-rendering on every change; syncs every 30 s and when the app comes back. */
export function useFieldStore() {
  loadFromDisk()
  useSyncExternalStore(subscribe, snapshotVersion, snapshotVersion)
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const run = () => { void sync().then(ok => setOnline(ok)) }
    run()
    const i = setInterval(run, 30_000)
    const sub = AppState.addEventListener('change', s => { if (s === 'active') run() })
    return () => { clearInterval(i); sub.remove() }
  }, [])
  return { ...getState(), online, setOnline }
}

export const localDate = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 86400_000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Google Maps directions for ordered stops (≤ 9 waypoints). */
export function routeUrl(stops: { lat: number; lng: number }[]): string | null {
  if (!stops.length) return null
  const f = (p: { lat: number; lng: number }) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`
  const s = stops.slice(0, 10)
  const dest = f(s[s.length - 1])
  const way = s.slice(0, -1).map(f).join('|')
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}${way ? `&waypoints=${encodeURIComponent(way)}` : ''}&travelmode=driving`
}
