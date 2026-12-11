// A QR code drawn with react-native-svg (pure JS, works on iOS, Android and web).
import React, { useMemo } from 'react'
import Svg, { Path, Rect } from 'react-native-svg'
import qrcode from 'qrcode-generator'

/** SVG path ("M x y h1 v1 h-1 z" per dark module) and module count for `value`. */
export function qrPath(value: string): { d: string; count: number } {
  const qr = qrcode(0, 'M')
  qr.addData(value, 'Byte')
  qr.make()
  const count = qr.getModuleCount()
  let d = ''
  for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`
  return { d, count }
}

export function QrCode({ value, size = 200, color = '#021A1D', bg = '#FFFFFF', label }: { value: string; size?: number; color?: string; bg?: string; label?: string }) {
  const q = useMemo(() => qrPath(value), [value])
  const m = 2 // quiet zone, in modules
  const n = q.count + m * 2
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`} accessibilityLabel={label} accessible={!!label}>
      <Rect x={0} y={0} width={n} height={n} fill={bg} />
      <Path d={q.d} fill={color} transform={`translate(${m} ${m})`} />
    </Svg>
  )
}
