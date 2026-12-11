// Signature box: pointer strokes as normalised points (0…1). The server turns
// the points into SVG itself (lib/delivery/core.ts signatureSvg).
import React, { useRef, useState } from 'react'
import { cn } from '@/components/ui'

export type Strokes = [number, number][][]

export function SignaturePad({ value, onChange, label, className }: { value: Strokes; onChange: (s: Strokes) => void; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [drawing, setDrawing] = useState(false)
  const point = (e: React.PointerEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect()
    return [Math.round(((e.clientX - r.left) / r.width) * 1000) / 1000, Math.round(((e.clientY - r.top) / r.height) * 1000) / 1000]
  }
  const down = (e: React.PointerEvent) => {
    e.preventDefault()
    ;(e.target as Element).setPointerCapture?.(e.pointerId)
    setDrawing(true)
    onChange([...value, [point(e)]])
  }
  const move = (e: React.PointerEvent) => {
    if (!drawing || !value.length) return
    const p = point(e)
    const last = value[value.length - 1]
    const prev = last[last.length - 1]
    if (prev && Math.abs(prev[0] - p[0]) + Math.abs(prev[1] - p[1]) < 0.004) return
    onChange([...value.slice(0, -1), [...last, p]])
  }
  const up = () => setDrawing(false)
  const d = value.map(s => s.map((p, i) => `${i ? 'L' : 'M'}${(p[0] * 600).toFixed(1)} ${(p[1] * 240).toFixed(1)}`).join(' ') + (s.length === 1 ? ` l0.1 0` : '')).join(' ')
  return (
    <div ref={ref} dir="ltr" role="img" aria-label={label}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
      className={cn('relative aspect-[5/2] w-full touch-none select-none overflow-hidden rounded-xl border-2 border-dashed border-line bg-white', className)}>
      <svg viewBox="0 0 600 240" className="absolute inset-0 h-full w-full" aria-hidden="true">
        <line x1="40" y1="190" x2="560" y2="190" stroke="#CBD5D7" strokeWidth="2" />
        <path d={d} fill="none" stroke="#0B1F24" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  )
}

/** Server-rendered signature SVG as an image (never injected as HTML). */
export function SignatureImage({ svg, alt, className }: { svg: string; alt: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={alt} className={cn('w-full rounded-xl border border-line-soft bg-white', className)} />
}

/** Reads an image file as a data URL, downscaled to at most `max` px (JPEG). */
export function fileToDataUrl(file: File, max = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('read'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('image'))
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height))
        const c = document.createElement('canvas')
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
        resolve(c.toDataURL('image/jpeg', 0.82))
      }
      img.src = String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}
