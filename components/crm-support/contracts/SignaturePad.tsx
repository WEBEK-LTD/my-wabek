// Draw-a-signature canvas (touch, pen and mouse via pointer events).
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react'

export interface SignaturePadHandle {
  clear: () => void
  /** PNG data URL, or null when nothing was drawn. */
  toPng: () => string | null
}

export const SignaturePad = forwardRef<SignaturePadHandle, { onChange?: (empty: boolean) => void; className?: string; ariaLabel?: string; /** A signature drawn before (PNG data URL). */ initial?: string | null }>(
  function SignaturePad({ onChange, className, ariaLabel, initial }, ref) {
    const canvas = useRef<HTMLCanvasElement | null>(null)
    const drawing = useRef(false)
    const strokes = useRef(0)
    const last = useRef<{ x: number; y: number } | null>(null)

    const setup = useCallback(() => {
      const c = canvas.current
      if (!c) return
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const rect = c.getBoundingClientRect()
      c.width = Math.round(rect.width * dpr)
      c.height = Math.round(rect.height * dpr)
      const ctx = c.getContext('2d')!
      ctx.scale(dpr, dpr)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 2.4
      ctx.strokeStyle = '#0b2a5b'
      strokes.current = 0
      onChange?.(true)
    }, [onChange])

    const before = useRef(initial)
    useEffect(() => {
      setup()
      if (before.current) {
        const img = new Image()
        img.onload = () => {
          const c = canvas.current
          if (!c || strokes.current) return
          const r = c.getBoundingClientRect()
          c.getContext('2d')!.drawImage(img, 0, 0, r.width, r.height)
          strokes.current = 1
          onChange?.(false)
        }
        img.src = before.current
        before.current = null
      }
      const onResize = () => { if (!strokes.current) setup() }
      window.addEventListener('resize', onResize)
      return () => window.removeEventListener('resize', onResize)
    }, [setup]) // eslint-disable-line react-hooks/exhaustive-deps

    useImperativeHandle(ref, () => ({
      clear: setup,
      toPng: () => (strokes.current && canvas.current ? canvas.current.toDataURL('image/png') : null),
    }), [setup])

    const pos = (e: React.PointerEvent) => {
      const r = canvas.current!.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const down = (e: React.PointerEvent) => {
      e.preventDefault()
      canvas.current?.setPointerCapture(e.pointerId)
      drawing.current = true
      last.current = pos(e)
      const ctx = canvas.current!.getContext('2d')!
      ctx.beginPath(); ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2); ctx.fillStyle = '#0b2a5b'; ctx.fill()
    }
    const move = (e: React.PointerEvent) => {
      if (!drawing.current || !last.current) return
      const p = pos(e)
      const ctx = canvas.current!.getContext('2d')!
      ctx.beginPath(); ctx.moveTo(last.current.x, last.current.y); ctx.lineTo(p.x, p.y); ctx.stroke()
      last.current = p
    }
    const up = () => {
      if (!drawing.current) return
      drawing.current = false
      last.current = null
      strokes.current++
      onChange?.(false)
    }

    return (
      <canvas ref={canvas} role="img" aria-label={ariaLabel} className={className}
        style={{ touchAction: 'none' }} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} />
    )
  },
)
