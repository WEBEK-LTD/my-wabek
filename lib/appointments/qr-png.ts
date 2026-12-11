// QR code → PNG (server-side, no native deps): qrcode-generator gives the
// module matrix, node:zlib + a CRC32 table encode a 1-bit grayscale PNG.
// Used for event ticket images sent on WhatsApp.
import { deflateSync } from 'zlib'
import { qrMatrix } from './qr'

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

/** PNG bytes of a QR code: `scale` pixels per module, `margin` modules of quiet zone. */
export function qrPng(text: string, opts: { scale?: number; margin?: number } = {}): Buffer {
  const m = qrMatrix(text)
  const scale = Math.max(1, Math.min(20, opts.scale ?? 10))
  const margin = opts.margin ?? 4
  const size = (m.length + margin * 2) * scale
  const rowBytes = Math.ceil(size / 8)
  const raw = Buffer.alloc((rowBytes + 1) * size, 0)
  for (let y = 0; y < size; y++) {
    const off = y * (rowBytes + 1)
    raw[off] = 0 // filter: none
    const my = Math.floor(y / scale) - margin
    for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - margin
      const dark = my >= 0 && mx >= 0 && my < m.length && mx < m.length && m[my][mx]
      // 1-bit grayscale: 1 = white, 0 = black
      if (!dark) raw[off + 1 + (x >> 3)] |= 0x80 >> (x & 7)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 1; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ])
}
