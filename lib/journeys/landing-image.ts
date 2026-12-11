// Landing page block images (crm/gaps #7) — PURE: payload parsing and the
// byte sniffing that decides the type (the declared type / file name never
// does). Raster formats only: SVG can carry script, so it is refused.

export const LANDING_IMAGE_MAX_BYTES = 2 * 1024 * 1024
export const LANDING_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

export function sniffLandingImage(buf: Uint8Array): { mime: (typeof LANDING_IMAGE_TYPES)[number]; ext: string } | null {
  const b = buf
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to))
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return { mime: 'image/png', ext: 'png' }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' }
  if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' }
  if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return { mime: 'image/gif', ext: 'gif' }
  return null
}

export type ImagePayload =
  | { ok: true; bytes: Buffer; mime: (typeof LANDING_IMAGE_TYPES)[number]; ext: string }
  | { ok: false; status: 400 | 413; code: 'invalid_image' | 'too_large' | 'unsupported_type'; error: string }

/** `{ image: "data:image/png;base64,…" | "<base64>" }` → validated bytes. */
export function parseImagePayload(body: unknown): ImagePayload {
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>).image : null
  if (typeof raw !== 'string' || !raw) return { ok: false, status: 400, code: 'invalid_image', error: 'image is required (a data URL or base64)' }
  const b64 = raw.replace(/^data:[^;,]*;base64,/, '').replace(/\s+/g, '')
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { ok: false, status: 400, code: 'invalid_image', error: 'Invalid image data' }
  // Size check before decoding: base64 is 4 chars per 3 bytes.
  if (Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0) > LANDING_IMAGE_MAX_BYTES) {
    return { ok: false, status: 413, code: 'too_large', error: 'Images must be 2 MB or smaller' }
  }
  const bytes = Buffer.from(b64, 'base64')
  if (!bytes.length) return { ok: false, status: 400, code: 'invalid_image', error: 'Invalid image data' }
  const kind = sniffLandingImage(bytes)
  if (!kind) return { ok: false, status: 400, code: 'unsupported_type', error: 'Only PNG, JPEG, WebP or GIF images are allowed' }
  return { ok: true, bytes, ...kind }
}
