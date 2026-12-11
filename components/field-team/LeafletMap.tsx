// OpenStreetMap-compatible map (Leaflet, loaded in the browser only). Tiles
// and attribution come from the API (NEXT_PUBLIC_MAP_TILE_URL, default the
// OSM tile server — fine for light use; set your own provider for heavy use).
import { useEffect, useRef } from 'react'
import Head from 'next/head'
import type * as LType from 'leaflet'

export interface MapPin { id: string; lat: number; lng: number; color: string; label: string; selected?: boolean; number?: number }

interface Props {
  pins: MapPin[]
  tiles: { url: string; attribution: string }
  route?: [number, number][]
  start?: { lat: number; lng: number } | null
  onPinClick?: (id: string) => void
  /** Change to re-fit the view to the pins. */
  fitKey?: string
  className?: string
  ariaLabel: string
  dir?: 'ltr' | 'rtl'
}

export default function LeafletMap({ pins, tiles, route, start, onPinClick, fitKey, className, ariaLabel, dir }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<LType.Map | null>(null)
  const layer = useRef<LType.LayerGroup | null>(null)
  const L = useRef<typeof LType | null>(null)
  const clickRef = useRef(onPinClick)
  clickRef.current = onPinClick

  useEffect(() => {
    let cancelled = false
    import('leaflet').then(mod => {
      if (cancelled || !el.current || map.current) return
      const Lf = (mod as unknown as { default?: typeof LType }).default || (mod as unknown as typeof LType)
      L.current = Lf
      const m = Lf.map(el.current, { zoomControl: true, attributionControl: true, worldCopyJump: true }).setView([24.7, 46.7], 5)
      Lf.tileLayer(tiles.url, { attribution: tiles.attribution, maxZoom: 19 }).addTo(m)
      layer.current = Lf.layerGroup().addTo(m)
      map.current = m
      draw(true)
    })
    return () => { cancelled = true; map.current?.remove(); map.current = null }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const draw = (fit: boolean) => {
    const Lf = L.current, m = map.current, g = layer.current
    if (!Lf || !m || !g) return
    g.clearLayers()
    if (route && route.length > 1) Lf.polyline(route, { color: '#12B5BE', weight: 4, opacity: 0.85, dashArray: '6 6' }).addTo(g)
    if (start) Lf.circleMarker([start.lat, start.lng], { radius: 8, color: '#04282C', weight: 3, fillColor: '#fff', fillOpacity: 1 }).addTo(g)
    for (const p of pins) {
      const marker = p.number !== undefined
        ? Lf.marker([p.lat, p.lng], {
          icon: Lf.divIcon({
            className: '', iconSize: [28, 28], iconAnchor: [14, 14],
            html: `<span style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${p.color};color:#04282C;font:700 12px/1 system-ui;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)">${p.number}</span>`,
          }),
          keyboard: true, title: p.label,
        })
        : Lf.circleMarker([p.lat, p.lng], { radius: p.selected ? 9 : 7, color: p.selected ? '#04282C' : '#fff', weight: p.selected ? 3 : 2, fillColor: p.color, fillOpacity: 0.95 })
      marker.bindTooltip(p.label.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] as string)), { direction: 'top', offset: [0, -6] })
      marker.on('click', () => clickRef.current?.(p.id))
      marker.addTo(g)
    }
    if (fit) {
      const pts: [number, number][] = pins.map(p => [p.lat, p.lng])
      if (start) pts.push([start.lat, start.lng])
      if (pts.length === 1) m.setView(pts[0], 14)
      else if (pts.length > 1) m.fitBounds(Lf.latLngBounds(pts), { padding: [32, 32], maxZoom: 15 })
    }
  }

  useEffect(() => { draw(false) }, [pins, route, start]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { draw(true) }, [fitKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const i = setTimeout(() => map.current?.invalidateSize(), 50); return () => clearTimeout(i) })

  return (
    <>
      <Head><link rel="stylesheet" href="/vendor/leaflet/leaflet.css" /></Head>
      {/* Map tiles keep their own (left-to-right) orientation in every language. */}
      <div ref={el} role="region" aria-label={ariaLabel} dir="ltr" data-page-dir={dir} className={className} style={{ zIndex: 0 }} />
    </>
  )
}
