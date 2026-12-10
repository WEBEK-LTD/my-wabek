import { useMemo } from 'react'
import { qrSvgPath } from '@/lib/appointments/qr'
import { cn } from '@/components/ui'

/** Crisp inline SVG QR code (always dark on white so every scanner reads it, in both themes). */
export function QrCode({ value, size = 192, className, label }: { value: string; size?: number; className?: string; label?: string }) {
  const qr = useMemo(() => { try { return qrSvgPath(value) } catch { return null } }, [value])
  if (!qr) return null
  const m = 4
  return (
    <svg
      role="img" aria-label={label || value} width={size} height={size}
      viewBox={`${-m} ${-m} ${qr.size + m * 2} ${qr.size + m * 2}`} shapeRendering="crispEdges"
      className={cn('rounded-xl bg-white', className)}
    >
      <rect x={-m} y={-m} width={qr.size + m * 2} height={qr.size + m * 2} fill="#fff" />
      <path d={qr.d} fill="#04282C" />
    </svg>
  )
}

export default QrCode
