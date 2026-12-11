// QR code module matrix / SVG path (isomorphic: browser and server).
import qrcode from 'qrcode-generator'

export function qrMatrix(text: string, ecc: 'L' | 'M' | 'Q' | 'H' = 'M'): boolean[][] {
  const qr = qrcode(0, ecc)
  qr.addData(text, 'Byte')
  qr.make()
  const n = qr.getModuleCount()
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)))
}

/** SVG path of a QR code (for pages that render it inline). */
export function qrSvgPath(text: string): { size: number; d: string } {
  const m = qrMatrix(text)
  let d = ''
  m.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x} ${y}h1v1h-1z` }))
  return { size: m.length, d }
}
