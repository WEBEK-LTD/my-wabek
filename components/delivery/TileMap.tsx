// Lightweight map on OpenStreetMap tiles (no API key, no map library): fits
// the given points, draws numbered / labelled pins. Optional everywhere — the
// delivery screens work without it. Tile usage follows the OSM tile policy
// (attribution, normal browser caching, no bulk prefetch).
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/components/ui'

export interface MapPoint {
  id: string
  lat: number
  lng: number
  /** Short text in the pin (stop number). */
  label?: string
  tone?: 'brand' | 'success' | 'danger' | 'warning' | 'courier' | 'store' | 'neutral'
  title?: string
  onClick?: () => void
}

const TILE = 256
const TILE_URL = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`

const lngToX = (lng: number, z: number) => ((lng + 180) / 360) * TILE * 2 ** z
const latToY = (lat: number, z: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180)
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z
}

/** Highest zoom (≤ 16) at which all points fit in w×h with padding. */
export function fitZoom(points: { lat: number; lng: number }[], w: number, h: number, pad = 48): number {
  if (points.length <= 1) return 14
  for (let z = 16; z >= 2; z--) {
    const xs = points.map(p => lngToX(p.lng, z))
    const ys = points.map(p => latToY(p.lat, z))
    if (Math.max(...xs) - Math.min(...xs) <= w - pad * 2 && Math.max(...ys) - Math.min(...ys) <= h - pad * 2) return z
  }
  return 2
}

const TONE: Record<NonNullable<MapPoint['tone']>, string> = {
  brand: 'bg-brand-teal text-[#04282C]',
  success: 'bg-success text-surface',
  danger: 'bg-danger text-surface',
  warning: 'bg-warning text-surface',
  neutral: 'bg-surface-3 text-ink',
  courier: 'bg-[#04282C] text-white ring-2 ring-brand-teal',
  store: 'bg-violet text-surface',
}

export function TileMap({ points, className, height = 320, attribution = '© OpenStreetMap', ariaLabel }: {
  points: MapPoint[]; className?: string; height?: number; attribution?: string; ariaLabel?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const view = useMemo(() => {
    if (!w || !points.length) return null
    const z = fitZoom(points, w, height)
    const xs = points.map(p => lngToX(p.lng, z))
    const ys = points.map(p => latToY(p.lat, z))
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2
    const left = cx - w / 2
    const top = cy - height / 2
    const n = 2 ** z
    const tiles: { key: string; x: number; y: number; src: string }[] = []
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w) / TILE); tx++) {
      for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + height) / TILE); ty++) {
        if (ty < 0 || ty >= n) continue
        const wx = ((tx % n) + n) % n
        tiles.push({ key: `${z}/${tx}/${ty}`, x: tx * TILE - left, y: ty * TILE - top, src: TILE_URL(z, wx, ty) })
      }
    }
    const pins = points.map(p => ({ ...p, x: lngToX(p.lng, z) - left, y: latToY(p.lat, z) - top }))
    return { tiles, pins }
  }, [points, w, height])

  return (
    <div ref={ref} dir="ltr" role="img" aria-label={ariaLabel}
      className={cn('relative w-full overflow-hidden rounded-card border border-line-soft bg-surface-2', className)} style={{ height }}>
      {view?.tiles.map(t => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={t.key} src={t.src} alt="" width={TILE} height={TILE} draggable={false} loading="lazy"
          className="pointer-events-none absolute max-w-none select-none dark:brightness-[0.78] dark:contrast-[1.1] dark:hue-rotate-180 dark:invert"
          style={{ left: t.x, top: t.y }} />
      ))}
      {view?.pins.map(p => {
        const body = (
          <span className={cn('flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-bold shadow-card ring-2 ring-white dark:ring-surface', TONE[p.tone || 'brand'])}>
            {p.label || ''}
          </span>
        )
        return p.onClick ? (
          <button key={p.id} type="button" title={p.title} aria-label={p.title} onClick={p.onClick}
            className="absolute -translate-x-1/2 -translate-y-full pb-1 transition hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal" style={{ left: p.x, top: p.y }}>
            {body}
          </button>
        ) : (
          <span key={p.id} title={p.title} className="absolute -translate-x-1/2 -translate-y-full pb-1" style={{ left: p.x, top: p.y }}>{body}</span>
        )
      })}
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer"
        className="absolute bottom-1 right-1 rounded bg-white/85 px-1.5 py-0.5 text-[10px] text-[#33474B] hover:text-[#04282C]">
        {attribution}
      </a>
    </div>
  )
}
